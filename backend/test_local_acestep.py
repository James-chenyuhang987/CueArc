"""验证准备本机 ACE-Step 时不连外网、不重复加载、不误停外部服务。"""
import asyncio
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import AsyncMock, Mock, patch

import httpx

from backend import app, local_acestep as ace


class LocalACEStepTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        tmp = self.enterContext(tempfile.TemporaryDirectory())
        self.root = Path(tmp) / "ACE Step"
        self.enterContext(patch.dict(os.environ, {
            "CUEARC_ACESTEP_DIR": str(self.root), "CUEARC_ACESTEP_AUTOSTART": "1",
        }))
        self.enterContext(patch.object(ace, "_port_busy", return_value=False))
        self.manager = self.make_manager()
        self.addAsyncCleanup(self.manager.stop)
        self.spawn = self.enterContext(patch.object(self.manager, "_spawn", new_callable=AsyncMock))
        self.binary = self.root / ".venv/bin/acestep-api"
        self.binary.parent.mkdir(parents=True)
        self.binary.write_text("#!/bin/sh\nexit 1\n")
        self.binary.chmod(0o700)
        for name in ace.REQUIRED_FILES:
            file = self.root / "checkpoints" / name
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_bytes(b"test")

    def make_manager(self, url="http://localhost:8001", backend="local"):
        with patch.object(ace.sys, "platform", "darwin"), patch.object(ace.ace_install.platform, "machine", return_value="arm64"):
            manager = ace.LocalACEStep(url, backend)
        manager.log = self.root / "logs/acestep.log"
        return manager

    async def test_auto_start_is_limited_to_known_mac_installation_and_endpoint(self):
        for url, backend in [
            ("http://localhost:8001", "tme"), ("http://localhost:8001", "cloud"),
            ("http://localhost:8080", "local"), ("http://192.168.1.2:8001", "local"),
            ("http://localhost:8001/other", "local"), ("https://localhost:8001", "local"),
        ]:
            self.assertFalse(self.make_manager(url, backend).enabled)
        with patch.dict(os.environ, {"CUEARC_ACESTEP_AUTOSTART": "0"}):
            self.assertFalse(self.make_manager().enabled)
        self.assertTrue(self.make_manager("http://127.0.0.1:8001/").enabled)
        self.binary.unlink()
        self.assertEqual(await self.manager.state({}, start=True), "incomplete")
        self.manager.root = self.root / "absent"
        self.assertEqual(await self.manager.state({}, start=True), "manual")
        self.spawn.assert_not_awaited()

    async def test_empty_checkpoint_and_foreign_listener_block_auto_start(self):
        with patch.object(ace, "_port_busy", return_value=True):
            self.assertEqual(await self.manager.state({}, start=True), "busy")
        (self.root / "checkpoints/acestep-v15-base/model.safetensors").write_bytes(b"")
        self.assertEqual(await self.manager.state({}, start=True), "incomplete")
        self.spawn.assert_not_awaited()

    async def test_existing_service_is_reused_without_owning_it(self):
        self.assertEqual(await self.manager.state({"models_initialized": False}, start=True), "uninitialized")
        self.assertEqual(await self.manager.state({"models_initialized": True}, start=True), "ready")
        self.assertIsNone(self.manager._process)
        self.spawn.assert_not_awaited()

    async def test_concurrent_requests_and_timeout_require_explicit_retry(self):
        self.assertEqual(await self.manager.state({}), "idle")
        self.spawn.assert_not_awaited()
        states = await asyncio.gather(*(self.manager.state({}, start=True) for _ in range(5)))
        self.assertEqual(states, ["starting"] * 5)
        self.spawn.assert_awaited_once()
        with patch.object(ace, "START_TIMEOUT", 0):
            self.assertEqual(await self.manager.state({}), "timeout")
            self.spawn.assert_awaited_once()
            self.assertEqual(await self.manager.state({}, start=True), "starting")
        self.assertEqual(self.spawn.await_count, 2)

    async def test_failed_child_is_not_relaunched_by_polling(self):
        self.manager._process = Mock(returncode=1)
        self.assertEqual(await self.manager.state({}), "failed")
        self.assertEqual(await self.manager.state({}), "failed")
        self.spawn.assert_not_awaited()
        self.assertEqual(await self.manager.state({}, start=True), "starting")
        self.spawn.assert_awaited_once()

    async def test_health_is_read_only_and_prepare_is_desktop_only(self):
        with (patch.object(app, "local_acestep", self.manager),
              patch.object(app, "GENERATION_BACKEND", "local"),
              patch.object(app.ACEStepGenerator, "service_status", return_value={})):
            transport = httpx.ASGITransport(app=app.app)
            async with httpx.AsyncClient(transport=transport, base_url="http://127.0.0.1") as client:
                status = (await client.get("/api/health")).json()
                self.assertEqual(status["acestep_state"], "idle")
                self.assertFalse(status["generation_backend_ready"])
                self.assertEqual((await client.get("/api/acestep/start")).status_code, 405)
                denied = await client.post("/api/acestep/start", headers={"Origin": "https://foreign.test"})
                self.assertEqual(denied.status_code, 403)
                self.spawn.assert_not_awaited()
                response = await client.post("/api/acestep/start")
                self.assertEqual(response.json()["acestep_state"], "starting")
                self.assertFalse(response.json()["generation_backend_ready"])
                self.spawn.assert_awaited_once()

    @unittest.skipUnless(os.name == "posix", "macOS uses POSIX subprocesses and advisory locks")
    async def test_only_launcher_owning_the_child_can_stop_it(self):
        script = self.root / "dummy.command"
        script.write_text("exec /bin/sleep 60\n")
        owner, other = self.make_manager(), self.make_manager()
        self.addAsyncCleanup(owner.stop)
        self.addAsyncCleanup(other.stop)
        with patch.object(ace, "SCRIPT", script):
            self.assertEqual(await owner.state({}, start=True), "starting")
            child = owner._process
            self.assertEqual(await other.state({}, start=True), "starting")
            self.assertIsNone(other._process)
            await other.stop()
            self.assertIsNone(child.returncode)
            self.assertEqual(owner.log.stat().st_mode & 0o777, 0o600)
            self.assertEqual(await owner.state({"models_initialized": True}), "ready")
            self.assertEqual(await owner.state({}, start=True), "unreachable")
            self.assertIsNone(child.returncode)
            await owner.stop()
            self.assertIsNotNone(child.returncode)

    async def test_turbo_install_needs_no_base_files(self):
        old = self.root / "checkpoints/acestep-v15-base"
        old.rename(old.with_name("acestep-v15-turbo"))
        with patch.dict(os.environ, {"CUEARC_ACESTEP_MODEL": "auto"}):
            self.assertTrue(self.manager.install_info()["installed"])
            self.assertEqual(self.manager.install_info()["model"], "acestep-v15-turbo")
            self.assertEqual(await self.manager.state({}), "idle")
            self.spawn.assert_not_awaited()
