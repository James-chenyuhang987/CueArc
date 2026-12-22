import hashlib
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch, AsyncMock, Mock

import httpx

from backend import ace_install as ai, device_profile as dp, config
from backend.local_acestep import LocalACEStep


class ProfileTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.dict(os.environ, {"CUEARC_ACESTEP_INIT_LLM":"auto", "ACESTEP_USE_LM":"1"}))

    def test_hardware_thresholds(self):
        for platform, ram, vram, result in [
            ("mac", 8, 0, "standard"), ("mac", 16, 0, "turbo"), ("mac", 24, 0, "1.7B"),
            ("mac", 36, 0, "4B"), (None, 96, 0, "standard"), ("windows", 64, 0, "standard"),
            ("windows", 32, 8, "turbo"), ("linux", 32, 16, "1.7B"), ("windows", 64, 32, "4B"),
            ("linux", 8, 32, "standard"), ("windows", 32, 24, "4B"), ("windows", 16, 24, "1.7B")]:
            self.assertEqual(dp.classify(platform, ram*dp.GIB, "test", vram*dp.GIB)["profile"], result)

    def test_offline_fallback_and_user_override(self):
        for filename in ("model.safetensors","tokenizer.json","config.json"):
            (self.root/dp.LM17).mkdir(exist_ok=True)
            (self.root/dp.LM17/filename).write_bytes(b"data")
        self.assertEqual(dp.preferred_lm("4B", self.root, True), dp.LM4)
        self.assertEqual(dp.preferred_lm("4B", self.root, False), dp.LM17)
        self.assertIsNone(dp.preferred_lm("turbo", self.root, True))
        with patch.dict(os.environ, {"CUEARC_ACESTEP_INIT_LLM": "false"}):
            self.assertIsNone(dp.preferred_lm("4B", self.root, True))
            self.assertEqual(dp.classify("mac", 64 * dp.GIB)["profile"], "turbo")
        (self.root / dp.LM17 / "model.safetensors").write_bytes(b"")
        self.assertIsNone(dp.preferred_lm("4B", self.root, False))

    def test_disabled_preference_survives_other_settings(self):
        with patch.object(config, "SCORE_PREFS_PATH", self.root/"prefs.json"):
            config.SCORE_PREFS_PATH.write_text("null")
            self.assertEqual(config.load_score_prefs(), {})
            config.save_score_prefs(auto_quality=False)
            config.save_score_prefs(renderer="builtin")
            self.assertFalse(config.load_score_prefs()["auto_quality"])

    async def test_device_measurement_cached_and_refreshable(self):
        manager = LocalACEStep("http://localhost:8001","local")
        with patch.object(dp, "inspect_device", return_value={"profile":"turbo"}) as inspect:
            await manager.detect()
            await manager.detect()
            inspect.assert_called_once()
            await manager.detect(True)
            self.assertEqual(inspect.call_count,2)

    async def test_enhancement_is_atomic_and_resumes(self):
        root = self.root / "ace"
        stage = root / "checkpoints/.cuearc-4b-partial"
        stage.mkdir(parents=True)
        model = ai.ModelInstaller(root)
        expected = {"shard": (4, hashlib.sha256(b"unit").hexdigest())}
        with patch.object(ai, "LM4_WEIGHTS", expected):
            async with httpx.AsyncClient(transport=httpx.MockTransport(lambda r: httpx.Response(200, content=b"oops"))) as client:
                with self.assertRaises(ai.InstallError):
                    await model._boost(client,root)
            self.assertFalse(ai.has_boost(root))
            (stage/"shard.part").write_bytes(b"un")
            def resume(req):
                self.assertEqual(req.headers["range"],"bytes=2-")
                return httpx.Response(206, headers={"Content-Range":"bytes 2-3/4"}, content=b"it")
            async with httpx.AsyncClient(transport=httpx.MockTransport(resume)) as client:
                await model._boost(client,root)
            self.assertTrue(ai.has_boost(root))
            self.assertFalse(stage.exists())

    async def test_combined_install_checks_disk_and_installs_core_before_4b(self):
        model = ai.ModelInstaller(self.root/"ace")
        model.platform = "mac"
        with patch.object(ai.shutil, "disk_usage", return_value=Mock(free=16_000_000_000)):
            with self.assertRaisesRegex(ai.InstallError, "空间"):
                model.start(include_boost=True)
        order=[]
        with (patch.object(ai.shutil, "disk_usage", return_value=Mock(free=100_000_000_000)),
              patch.object(model, "_install", AsyncMock(side_effect=lambda *_: order.append("core"))),
              patch.object(model, "_boost", AsyncMock(side_effect=lambda *_: order.append("boost")))):
            model.start(include_boost=True)
            await model.task
        self.assertEqual(order, ["core","boost"])
        self.assertEqual(model.phase,"done")
