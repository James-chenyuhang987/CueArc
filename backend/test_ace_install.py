"""Exercise the installer with temporary files and local HTTP responses only."""
import asyncio
import hashlib
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import AsyncMock, Mock, patch

import httpx

from backend import ace_install as ai, app
from backend.local_acestep import LocalACEStep


class InstallerTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.home = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.dict(os.environ, {
            "CUEARC_ACESTEP_DIR": str(self.home / "old"), "CUEARC_ACESTEP_AUTOSTART": "1",
        }))
        self.enterContext(patch.object(ai, "target_platform", return_value="mac"))
        self.manager = LocalACEStep("http://localhost:8001", "local")
        self.installer = self.manager.installer
        self.enterContext(patch.object(ai.shutil, "disk_usage", return_value=Mock(free=100_000_000_000)))
        self.addAsyncCleanup(self.manager.stop)

    async def download(self, handler):
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            await ai._download(client, "https://test.invalid/model", self.home / "weights",
                               6, hashlib.sha256(b"abcdef").hexdigest())

    async def test_resume_sha_and_skip_verified_file(self):
        part = self.home / "weights.part"
        part.write_bytes(b"abc")

        def resume(req):
            self.assertEqual(req.headers["range"], "bytes=3-")
            return httpx.Response(206, headers={"Content-Range": "bytes 3-5/6"}, content=b"def")

        await self.download(resume)
        self.assertEqual((self.home / "weights").read_bytes(), b"abcdef")
        self.assertFalse(part.exists())
        await self.download(lambda req: self.fail("缓存命中时不应该联网"))

    async def test_wrong_range_not_appended_and_full_response_restarts(self):
        part = self.home / "weights.part"
        part.write_bytes(b"abc")
        with self.assertRaisesRegex(ai.InstallError, "续传"):
            await self.download(lambda req: httpx.Response(
                206, headers={"Content-Range": "bytes 2-5/6"}, content=b"cdef"))
        self.assertEqual(part.read_bytes(), b"abc")
        await self.download(lambda req: httpx.Response(200, content=b"abcdef"))
        self.assertEqual((self.home / "weights").read_bytes(), b"abcdef")

    async def test_corruption_never_published(self):
        with self.assertRaisesRegex(ai.InstallError, "校验"):
            await self.download(lambda req: httpx.Response(200, content=b"broken"))
        self.assertFalse((self.home / "weights").exists())
        self.assertFalse((self.home / "weights.part").exists())

    async def test_network_error_retains_partial_file(self):
        part = self.home / "weights.part"
        part.write_bytes(b"abc")
        with patch.object(asyncio, "sleep", new_callable=AsyncMock):
            with self.assertRaisesRegex(ai.InstallError, "连接"):
                await self.download(lambda req: httpx.Response(503))
        self.assertEqual(part.read_bytes(), b"abc")

    async def test_progress_persists_and_missing_file_invalidates_install(self):
        root = self.installer.root
        for file in [ai.interpreter(root), root / ".venv/bin/acestep-api", root / "acestep/api_server.py"]:
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_bytes(b"exe")
            file.chmod(0o700)
        weights = root / "checkpoints/weights"
        weights.parent.mkdir()
        with patch.object(ai, "WEIGHTS", {"weights": (6, "")}), patch.object(ai, "TOTAL", 6):
            weights.with_suffix(".part").write_bytes(b"abc")
            self.assertEqual(ai.ModelInstaller(self.manager.root).status()["downloaded"], 3)
            weights.write_bytes(b"abcdef")
            self.assertFalse(self.manager.install_info()["installed"])
            (root / ai.MARKER).write_text(ai.REVISION)
            self.assertTrue(self.manager.install_info()["installed"])
            weights.write_bytes(b"bad")
            self.assertFalse(self.manager.install_info()["installed"])

    async def test_api_requires_local_explicit_approval_and_pauses_one_job(self):
        started = asyncio.Event()

        async def wait_for_pause(client):
            started.set()
            await asyncio.Event().wait()

        with (patch.object(app, "local_acestep", self.manager),
              patch.object(self.installer, "_install", side_effect=wait_for_pause) as run):
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app.app),
                                         base_url="http://127.0.0.1") as client:
                path = "/api/acestep/install"
                self.assertFalse((await client.get(path)).json()["installed"])
                self.assertFalse(self.installer.folder.exists())
                yes = {"confirmed": True}
                for body, code in [({}, 400), ({"confirmed": "false"}, 422),
                                   ({**yes, "url": "http://invalid.test"}, 422)]:
                    self.assertEqual((await client.post(path, json=body)).status_code, code)
                for suffix in ("", "/pause"):
                    denied = await client.post(path + suffix, headers={"origin": "https://other.test"}, json=yes)
                    self.assertEqual(denied.status_code, 403)
                with patch.object(ai.shutil, "disk_usage", return_value=Mock(free=10)):
                    self.assertEqual((await client.post(path, json=yes)).status_code, 409)
                self.assertFalse(self.installer.folder.exists())
                for _ in range(2):
                    self.assertTrue((await client.post(path, json=yes)).json()["running"])
                await asyncio.wait_for(started.wait(), 3)
                run.assert_awaited_once()
                paused = (await client.post(path + "/pause")).json()
                self.assertEqual(paused["phase"], "paused")
                self.assertFalse(paused["running"])
                self.assertTrue(paused["partial"])

    async def test_existing_install_or_nonstandard_service_never_downloads(self):
        with (patch.object(app, "local_acestep", self.manager),
              patch.object(self.installer, "start") as start,
              patch.object(self.manager, "_installation", return_value="idle")):
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app.app),
                                         base_url="http://127.0.0.1") as client:
                path = "/api/acestep/install"
                self.assertTrue((await client.post(path, json={"confirmed": True})).json()["installed"])
                self.manager.enabled = False
                self.assertEqual((await client.post(path, json={"confirmed": True})).status_code, 409)
                start.assert_not_called()
