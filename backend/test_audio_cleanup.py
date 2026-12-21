"""器乐降噪、原音恢复与网页麦克风策略。"""
import asyncio
import io
from pathlib import Path
import tempfile
import unittest
from unittest.mock import AsyncMock, patch
import zipfile

import httpx
import numpy as np
import soundfile as sf

from backend import app, audio_utils, project, project_gen, sharing


class DenoiseTests(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.source = root / "original.wav"
        self.target = root / "reduced.wav"

    def apply(self, x, rate, key):
        sf.write(self.source, x, rate)
        original = self.source.read_bytes()
        audio_utils.reduce_stem_noise(self.source, self.target, key)
        self.assertEqual(self.source.read_bytes(), original)
        y, sr = sf.read(self.target)
        self.assertEqual(sr, rate)
        self.assertEqual(y.shape, x.shape)
        self.assertTrue(np.all(np.isfinite(y)))
        self.assertLess(float(np.max(np.abs(y))), 1)
        return y

    def test_filter_is_instrument_specific_and_preserves_stereo(self):
        rate = 48000
        t = np.arange(rate) / rate
        x = sum(.19 * np.sin(2 * np.pi * hz * t) for hz in (98, 196, 440, 12000))
        stereo = np.stack([x, -.5 * x], axis=1)
        violin = self.apply(stereo, rate, "violin")
        np.testing.assert_allclose(violin[:, 0], -2 * violin[:, 1], atol=.00015)

        def relative(y, hz):
            return abs(np.fft.rfft(y)[hz] / np.fft.rfft(x)[hz])

        self.assertLess(relative(violin[:, 0], 98), .05)
        self.assertGreater(relative(violin[:, 0], 196), .8)
        self.assertGreater(relative(violin[:, 0], 440), .86)
        self.assertLess(relative(violin[:, 0], 12000), .42)
        self.assertGreater(relative(self.apply(x, rate, "cello"), 98), .86)
        self.assertGreater(relative(self.apply(x, rate, "percussion"), 12000), .85)

    def test_non_integer_length_matches_whole_track_even_at_block_edges(self):
        for rate in (8000, 44100, 48000):
            with self.subTest(rate=rate):
                hop = (1 << round(np.log2(.092 * rate))) // 4
                n = 2 * 64 * hop + hop - 1
                x = .4 * np.sin(2 * np.pi * 540 * np.arange(n) / rate)
                y = self.apply(x, rate, "violin")
                # 不够整窗时，显式补零应与内部填充逐样本一致。
                padded = self.apply(np.pad(x, (0, 2 * hop)), rate, "violin")
                fade = round(rate * .0005)
                np.testing.assert_array_equal(y[:-fade], padded[:n - fade])
                self.assertEqual((y[0], y[-1]), (0, 0))
                self.assertLess(float(np.max(np.abs(np.diff(y)))), 1.1 * np.max(np.abs(np.diff(x))))
                self.assertFalse(self.apply(np.zeros(51), rate, "cello").any())

    def test_loop_has_no_new_discontinuity_at_the_wrap(self):
        for rate in (44100, 48000):
            x = .35 * np.sin(2 * np.pi * 440 * np.arange(rate) / rate)
            y = self.apply(x, rate, "violin")
            self.assertEqual((y[0], y[-1]), (0, 0))
            loop = np.r_[y[-128:], y[:128]]
            self.assertLess(np.max(np.abs(np.diff(loop))), .025)
            self.assertGreater(np.sqrt(np.mean(loop ** 2)), .18)

    def test_pulse_positions_and_silent_passages(self):
        x = np.zeros(144000)
        x[[22050, 65536, 131072]] = .76
        y = self.apply(x, 48000, "violin")
        # 频带变窄会让单个脉冲稍微展宽，落拍时刻以局部峰值的位置为准。
        magnitude = np.abs(y)
        peaks = (magnitude > .1) & (magnitude > np.roll(magnitude, -1)) & (magnitude > np.roll(magnitude, 1))
        np.testing.assert_array_equal(np.flatnonzero(peaks), np.flatnonzero(x))
        for i in np.flatnonzero(x):
            self.assertLess(magnitude[i + 480:i + 4800].max(), .001)
        self.assertFalse(y[30000:57000].any())


class TakeReductionTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.dir = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.object(project, "PROJECTS_DIR", self.dir))
        self.p = project.create_project("", segment_duration=4)
        self.pid = self.p["project_id"]
        self.iid = project.add_instrument(self.p, "violin")["id"]
        audio = io.BytesIO()
        samples = np.sin(2 * np.pi * np.arange(32000) * 100 / 8000) * .25
        sf.write(audio, samples, 8000, format="WAV")
        self.wav = audio.getvalue()
        self.take = project.add_take(self.p, self.iid, self.wav, "text2music", {})
        self.url = f"/api/projects/{self.pid}/instruments/{self.iid}/noise-reduction"
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=app.app),
                                        base_url="http://127.0.0.1")
        self.addAsyncCleanup(self.client.aclose)

    async def switch(self, enabled, *, status=200):
        r = await self.client.post(self.url, json={"take_id": self.take["take_id"], "enabled": enabled})
        self.assertEqual(r.status_code, status, r.text)
        if status == 200:
            return r.json()["instruments"][0]["takes"][0]

    async def test_switch_reuses_local_copy_preserves_timing_and_export(self):
        original = project.current_take_path(self.p, self.iid)
        with patch.object(project_gen, "reduce_stem_noise", wraps=audio_utils.reduce_stem_noise) as clean:
            first, second = await asyncio.gather(self.switch(True), self.switch(True))
            self.assertEqual(first, second)
            self.assertTrue(first["url"].endswith(".clean.wav"))
            self.assertEqual(first["params"], self.take["params"])
            current = project.load_project(self.pid)
            path = project.current_take_path(current, self.iid)
            self.assertTrue(first["url"].endswith(path.name))
            self.assertEqual(sf.info(path).frames, sf.info(original).frames)
            self.assertNotEqual(path.read_bytes(), self.wav)
            export = await self.client.get(f"/api/projects/{self.pid}/export")
            with zipfile.ZipFile(io.BytesIO(export.content)) as archive:
                audio = {Path(name).name: archive.read(name) for name in archive.namelist() if name.endswith(".wav")}
                self.assertEqual(audio, {original.name: self.wav, path.name: path.read_bytes()})
            off = await self.switch(False)
            self.assertTrue(off["url"].endswith(original.name))
            self.assertEqual(project.current_take_path(project.load_project(self.pid), self.iid), original)
            export = await self.client.get(f"/api/projects/{self.pid}/export")
            with zipfile.ZipFile(io.BytesIO(export.content)) as archive:
                self.assertFalse(any(name.endswith(".clean.wav") for name in archive.namelist()))
            await self.switch(True)
            clean.assert_called_once()
        self.assertEqual(original.read_bytes(), self.wav)
        self.assertEqual(len(project.load_project(self.pid)["instruments"][0]["takes"]), 1)

    async def test_missing_copy_falls_back_to_original_and_can_be_rebuilt(self):
        original = project.current_take_path(self.p, self.iid)
        await self.switch(True)
        sidecar = project.current_take_path(project.load_project(self.pid), self.iid)
        self.assertNotEqual(sidecar, original)
        sidecar.unlink()
        loaded = project.load_project(self.pid)
        self.assertFalse(loaded["instruments"][0]["takes"][0]["noise_reduced"])
        self.assertEqual(project.current_take_path(loaded, self.iid), original)
        await self.switch(True)
        self.assertTrue(sidecar.is_file())
        self.assertEqual(original.read_bytes(), self.wav)

    async def test_reference_and_repaint_follow_selection_and_keep_original(self):
        await self.switch(True)
        current = project.load_project(self.pid)
        clean = project.current_take_path(current, self.iid)
        cello = project.add_instrument(current, "cello")
        backend = AsyncMock()
        backend.lego.return_value = self.wav
        backend.repaint.return_value = self.wav
        await project_gen.generate_instrument(current, cello["id"], backend)
        mix = Path(backend.lego.await_args.kwargs["src_audio_path"])
        expected = audio_utils.mix_wav_files([clean], self.dir / "expected.wav")
        self.assertEqual(mix.read_bytes(), expected.read_bytes())
        await project_gen.repaint_instrument(current, self.iid, backend, "轻柔", 1, 2)
        self.assertEqual(Path(backend.repaint.await_args.kwargs["src_audio_path"]), clean)
        self.assertIn("solo violin", backend.repaint.await_args.kwargs["prompt"])
        previous, latest = project.load_project(self.pid)["instruments"][0]["takes"]
        self.assertTrue(previous["noise_reduced"])
        self.assertFalse(latest.get("noise_reduced"))
        self.assertEqual(project.current_take_path(self.p, self.iid).read_bytes(), self.wav)
        await self.switch(False, status=409)

    async def test_demo_and_score_are_excluded(self):
        for kind in ("demo", "score"):
            self.take = project.add_take(self.p, self.iid, self.wav, kind, {})
            await self.switch(True, status=409)
        self.assertFalse(list(self.dir.rglob("*.clean.wav")))

    async def test_failure_and_stale_requests_do_not_change_the_current_take(self):
        original = project.current_take_path(self.p, self.iid)
        with patch.object(project_gen, "reduce_stem_noise", side_effect=ValueError("bad audio")):
            await self.switch(True, status=409)
        self.assertEqual(list(original.parent.iterdir()), [original])
        self.assertEqual(project.current_take_path(project.load_project(self.pid), self.iid), original)

        def switch_version(source, destination, key):
            audio_utils.reduce_stem_noise(source, destination, key)
            project.add_take(self.p, self.iid, self.wav, "lego", {})

        with patch.object(project_gen, "reduce_stem_noise", side_effect=switch_version):
            await self.switch(True, status=409)
        selected = project.load_project(self.pid)["instruments"][0]
        self.assertEqual(selected["current_take_id"], selected["takes"][-1]["take_id"])
        self.assertFalse(list(original.parent.glob("*.clean.wav")))

    async def test_denoise_while_another_instrument_is_generating(self):
        started, release = asyncio.Event(), asyncio.Event()

        async def generate(**kwargs):
            started.set()
            await release.wait()
            return self.wav

        cello = project.add_instrument(self.p, "cello")
        backend = AsyncMock()
        backend.lego.side_effect = generate
        task = asyncio.create_task(project_gen.generate_instrument(self.p, cello["id"], backend))
        try:
            await asyncio.wait_for(started.wait(), 2)
            await asyncio.wait_for(self.switch(True), 2)
        finally:
            release.set()
            await task
        fresh = project.load_project(self.pid)
        self.assertTrue(project.current_take_path(fresh, self.iid).name.endswith(".clean.wav"))
        self.assertTrue(project.current_take_path(fresh, cello["id"]).is_file())

    async def test_desktop_and_remote_disallow_microphone(self):
        (self.dir / "index.html").write_text("<html></html>")
        (self.dir / "assets").mkdir()
        with patch.object(app, "FRONTEND_DIST_DIR", self.dir):
            page = await self.client.get("/")
        mobile = sharing.mobile_app(self.dir, app.mobile_socket)
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=mobile),
                                     base_url="https://127.0.0.1") as client:
            remote = await client.get("/remote")
        for response in (page, remote):
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.headers["permissions-policy"], "microphone=()")
