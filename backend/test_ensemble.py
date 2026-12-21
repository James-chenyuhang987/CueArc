"""合拍版验证。实测渲染的 WAV、版本切换与模型请求，测试不连接外网或真实设备。"""
from __future__ import annotations

import asyncio
import io
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import AsyncMock, patch

import httpx
import numpy as np
import soundfile as sf

from backend import app, config, ensemble, generator, meter, project, project_gen, score
from backend.generation_backend import LocalACEStepBackend, backend_capabilities

RATE = 16000


def tone(duration=8, pitch=67, *, hole=False, channels=1):
    t = np.arange(round(duration * RATE)) / RATE
    signal = np.sin(2 * np.pi * 440 * 2 ** ((pitch - 69) / 12) * t) * .17
    if hole:
        signal[(t > 3.2) & (t < 5.2)] = 0
    buf = io.BytesIO()
    sf.write(buf, np.repeat(signal[:, None], channels, axis=1), RATE, format="WAV")
    return buf.getvalue()


def rms(x):
    return np.sqrt(np.mean(x * x))


class ScheduleTests(unittest.TestCase):
    def test_48_seconds_irregular_boundaries_and_preparation(self):
        p = {"bpm": 76, "total_duration": 48, "time_signature": "4/4",
             "meter_changes": [{"at": 24, "time_signature": "3/4"}, {"at": 36, "time_signature": "4/4"}]}
        grid = ensemble.pulse_plan(p, {})
        self.assertEqual(len(grid), 60)
        self.assertEqual([v.count for v in grid], [4] * 30 + [3] * 15 + [4] * 15)
        for i, t in [(0, 0), (30, 24), (45, 36)]:
            self.assertAlmostEqual(grid[i].at, t)
            self.assertEqual(grid[i].index, 0)
        for i, row in enumerate(grid):
            self.assertAlmostEqual(row.at + row.length, grid[i + 1].at if i + 1 < len(grid) else 48)
        self.assertGreater(grid[29].length, 60 / 76)
        self.assertGreater(grid[44].length, 60 / 76)

    def test_grouped_signatures_at_fractional_project_times(self):
        for ts, expected in [("3/8", [3]), ("2/2", [1, 1]), ("6/8", [3, 3]),
                             ("9/8", [3, 3, 3]), ("12/8", [3] * 4), ("5/8", [2, 3]),
                             ("7/8", [2, 2, 3]), ("5/4", [3, 2]), ("1/4", [1])]:
            plan = {"time_signature": "4/4", "meter_changes": [{"at": 1.2345, "time_signature": ts}]}
            beats = [b for b in meter.pulses(plan, 16, 91) if b[3] >= 1.23]
            unit = 240 / (int(ts.split("/")[1]) * 91)
            for i in range(len(expected)):
                self.assertAlmostEqual(beats[i][3], 1.2345 + unit * sum(expected[:i]))
                self.assertAlmostEqual(beats[i][4], unit * expected[i])

    def test_prompt_describes_partial_shapes_and_specific_accents(self):
        p = {"key": "G major", "bpm": 76, "time_signature": "4/4", "total_duration": 12,
             "formation": {"sections": [
                 {"duration": 8, "intensity": .8, "shape": "arch", "is_climax": True},
                 {"duration": 4, "intensity": .2, "shape": "flat"}]}}
        inst = {"library_key": "violin", "participation": [.75, 0.]}
        front = project_gen._build_prompt(p, inst, [], start=0, stop=4)
        back = project_gen._build_prompt(p, inst, [], start=4, stop=12, time_signature="3/4")
        self.assertIn("strong weak secondary weak every 3.158s", front)
        self.assertIn("60% to 80% (climax), presence 75%", front)
        self.assertIn("strong weak weak every 2.368s", back)
        self.assertIn("80% to 60% (climax)", back)
        self.assertIn("4.00-8.00s rest", back)

    def test_melody_depends_on_audio_and_respects_voice_range(self):
        p = {"time_signature": "4/4", "bpm": 120, "key": "G major", "total_duration": 8}
        inst = {"library_key": "violin", "role": "melody"}
        grid = ensemble.pulse_plan(p, inst)
        def line(pitch):
            raw, rate = sf.read(io.BytesIO(tone(pitch=pitch)))
            return [n.pitch for n in ensemble.arrange(p, inst, raw, rate, grid)]
        g = line(67)
        d = line(74)
        self.assertEqual([g[0], d[0]], [67, 74])
        self.assertNotEqual(g, d)
        lo, hi = score.instrument_range("violin")
        self.assertTrue(all(lo <= note <= hi for note in g + d))


class EnsembleTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.object(project, "PROJECTS_DIR", folder))
        self.p = project.create_project("合拍测试", bpm=120, key="G major", segment_duration=8,
                                        meter_changes=[{"at": 4, "time_signature": "3/4"}])
        self.pid = self.p["project_id"]
        self.a, self.b = [project.add_instrument(self.p, key)["id"] for key in ("violin", "clarinet")]
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=app.app), base_url="http://127.0.0.1")
        self.addAsyncCleanup(self.client.aclose)
        self.url = f"/api/projects/{self.pid}/ensemble"

    def seed(self):
        x = project.add_take(self.p, self.a, tone(hole=True), "text2music", {})
        y = project.add_take(self.p, self.b, tone(pitch=62, channels=2), "lego", {})
        self.ids = [x["take_id"], y["take_id"]]

    async def switch(self, enabled=True, status=200):
        r = await self.client.post(self.url, json={"enabled": enabled, "take_ids": self.ids})
        self.assertEqual(r.status_code, status, r.text)
        return r.json()

    async def test_sections_without_orchestration_keep_existing_parts_and_meter_changes(self):
        self.p["instruments"][0]["participation"] = [0]
        project.save_project(self.p)
        self.seed()
        url = f"/api/projects/{self.pid}"
        response = await self.client.patch(url, json={"formation": {"sections": [
            {"duration": 3, "shape": "rise"}, {"duration": 5, "is_climax": True}]}})
        response.raise_for_status()
        plan = response.json()["formation"]
        self.assertEqual(plan["global"]["meter_changes"], self.p["meter_changes"])
        self.assertEqual([i["id"] for i in plan["instruments"]], [self.a, self.b])
        self.assertEqual(plan["instruments"][0]["participation"], [0, 1])
        self.assertTrue(all(s["id"] and s["label"] for s in plan["sections"]))
        await self.switch()
        clean = await project_gen.set_noise_reduction(self.pid, self.b, self.ids[1], True)
        original = project.current_take_path(clean, self.b)
        applied = (await self.client.post(url + "/formation/apply")).raise_for_status().json()["project"]
        self.assertEqual(applied["meter_changes"], self.p["meter_changes"])
        self.assertEqual([i["current_take_id"] for i in applied["instruments"]], self.ids)
        self.assertEqual(project.current_take_path(applied, self.b), original)
        self.assertTrue(original.name.endswith(".ensemble.clean.wav"))
        self.assertFalse(project.migrate_project(project.load_project(self.pid)))
        resized = await self.client.patch(url, json={"total_duration": 16, "formation": {"sections": plan["sections"]}})
        resized = resized.raise_for_status().json()
        self.assertEqual(resized["meter_changes"][0]["at"], 8)
        self.assertEqual(resized["formation"]["global"]["meter_changes"], resized["meter_changes"])

    async def test_generated_wav_shared_time_energy_and_real_beat_hierarchy(self):
        self.p["formation"] = {"sections": [
            {"duration": 1.6, "intensity": .3, "shape": "flat"},
            {"duration": 3.5, "intensity": .7, "shape": "arch", "is_climax": True},
            {"duration": 2.9, "intensity": .25, "shape": "dip"}]}
        project.save_project(self.p)
        self.seed()
        current = await self.switch()
        curves = []
        for inst, take in project.model_tracks(current):
            path = project.current_take_path(current, inst["id"])
            self.assertTrue(take["url"].endswith(path.name))
            x, rate = sf.read(path, always_2d=True)
            self.assertEqual(rate, RATE)
            self.assertEqual(x.shape, (RATE * 8, 1 if inst["id"] == self.a else 2))
            self.assertLess(np.max(abs(x)), .93)
            beats = x[:, 0].reshape(-1, rate // 2)
            levels = [rms(b) for b in beats]
            curves.append(levels)
            self.assertGreater(levels[8], .03)  # 4 秒换拍处，模型有两秒空洞
            for i in (0, 4):
                self.assertGreater(levels[i], levels[i + 2])
                self.assertGreater(levels[i + 2], max(levels[i + 1], levels[i + 3]))
            for i in (8, 11):
                self.assertGreater(levels[i], max(levels[i + 1], levels[i + 2]))
            self.assertTrue(all(rms(b[:rate // 10]) > .008 for b in beats))
        self.assertEqual(np.argmax(curves[0]), np.argmax(curves[1]))
        self.assertGreater(np.corrcoef(curves)[0, 1], .99)

    async def test_audio_cache_noise_export_and_missing_file_recovery(self):
        self.seed()
        raw = [project.current_take_path(self.p, i) for i in (self.a, self.b)]
        original = [p.read_bytes() for p in raw]
        with patch.object(ensemble, "render", wraps=ensemble.render) as render:
            first, second = await asyncio.gather(self.switch(), self.switch())
            self.assertEqual(render.call_count, 2)
            self.assertEqual(first, second)
            a = project.current_take_path(first, self.a)
            b = project.current_take_path(first, self.b)
            clean = await project_gen.set_noise_reduction(self.pid, self.a, self.ids[0], True)
            self.assertEqual(project.current_take_path(clean, self.a), a.with_suffix(".clean.wav"))
            export = await self.client.get(f"/api/projects/{self.pid}/export")
            with zipfile.ZipFile(io.BytesIO(export.content)) as zipped:
                names = [Path(n).name for n in zipped.namelist()]
                for path in [*raw, a, b, a.with_suffix(".clean.wav")]:
                    self.assertIn(path.name, names)
            off = await self.switch(False)
            self.assertEqual(project.current_take_path(off, self.a), raw[0].with_suffix(".clean.wav"))
            self.assertEqual(project.current_take_path(off, self.b), raw[1])
            await self.switch()
            self.assertEqual(render.call_count, 2)
            b.unlink()
            recovered = project.load_project(self.pid)
            self.assertFalse(any(t.get("ensemble_file") for _, t in project.model_tracks(recovered)))
            await self.switch()
            self.assertEqual(render.call_count, 3)
        self.assertEqual([p.read_bytes() for p in raw], original)

    async def test_rests_and_stale_formation_do_not_mix_old_and_new_parts(self):
        self.p["formation"] = {"sections": [{"duration": 2, "intensity": .5} for _ in range(4)]}
        self.p["instruments"][0]["participation"] = [1, 0, 1, 1]
        project.save_project(self.p)
        self.seed()
        old = await self.switch()
        path = project.current_take_path(old, self.a)
        x, rate = sf.read(path)
        self.assertFalse(x[2 * rate:4 * rate].any())
        self.assertTrue(x[4 * rate:5 * rate].any())
        p = project.load_project(self.pid)
        p["formation"]["sections"][2]["intensity"] = .8
        project.save_project(p)
        fresh = project.load_project(self.pid)
        self.assertFalse(any(t.get("ensemble_file") for _, t in project.model_tracks(fresh)))
        self.assertNotEqual(project.current_take_path(await self.switch(), self.a), path)
        self.ids = self.ids[:1]
        await self.switch(False, 409)

    async def test_silent_part_is_allowed_only_when_marked_as_a_rest(self):
        self.p["formation"] = {"sections": [{"duration": 4, "intensity": .6} for _ in range(2)]}
        self.p["instruments"][1]["participation"] = [0, 0]
        project.save_project(self.p)
        self.seed()
        silent = project.current_take_path(self.p, self.b)
        sf.write(silent, np.zeros((8 * RATE, 2)), RATE)
        current = await self.switch()
        self.assertTrue(all(t.get("ensemble_file") for _, t in project.model_tracks(current)))
        sound, _ = sf.read(project.current_take_path(current, self.a))
        rest, _ = sf.read(project.current_take_path(current, self.b))
        self.assertTrue(sound.any())
        self.assertEqual(rest.shape, (8 * RATE, 2))
        self.assertFalse(rest.any())
        p = project.load_project(self.pid)
        p["instruments"][1]["participation"] = [0, 1]
        project.save_project(p)
        await self.switch(status=409)
        self.assertFalse(any(t.get("ensemble_file") for _, t in project.model_tracks(project.load_project(self.pid))))

    async def test_new_part_keeps_the_existing_clean_ensemble_audible_until_publication(self):
        model = LocalACEStepBackend("http://127.0.0.1:1")
        self.addAsyncCleanup(model.close)
        model.supports_lego = AsyncMock(return_value=False)
        model.text2music = AsyncMock(return_value=tone(duration=10))
        first = await project_gen.generate_instrument(self.p, self.a, model)
        clean = await project_gen.set_noise_reduction(self.pid, self.a, first["take_id"], True)
        selected = project.current_take_path(clean, self.a)
        self.assertTrue(selected.name.endswith(".ensemble.clean.wav"))
        seen = []
        render = ensemble.render
        def check_published(*args):
            p = project.load_project(self.pid)
            seen.append((project.current_take_path(p, self.a), project.current_take_path(p, self.b)))
            render(*args)
        with patch.object(ensemble, "render", side_effect=check_published):
            second = await project_gen.generate_instrument(clean, self.b, model)
        self.assertEqual(seen, [(selected, None)])
        after = project.load_project(self.pid)
        self.assertEqual(project.current_take_path(after, self.a), selected)
        self.assertEqual(project.current_take_path(after, self.b).name, second["ensemble_file"])
        self.ids = [first["take_id"], second["take_id"]]
        await self.switch(False)
        fresh = await project_gen.generate_instrument(after, self.b, model)
        self.assertFalse(fresh.get("ensemble_file"))
        self.assertFalse(project.load_project(self.pid)["ensemble_enabled"])

    async def test_failure_and_concurrent_change_cannot_publish_a_partial_set(self):
        self.seed()
        with patch.object(config, "find_soundfont", return_value=None):
            await self.switch(status=409)
        render = ensemble.render
        def change(*args):
            render(*args)
            p = project.load_project(self.pid)
            project.get_instrument(p, self.a)["participation"] = [.3]
            project.save_project(p)
        with patch.object(ensemble, "render", side_effect=change):
            await self.switch(status=409)
        self.assertFalse(any(t.get("ensemble_file") for _, t in project.model_tracks(project.load_project(self.pid))))
        self.assertFalse(list(project.project_dir(self.pid).rglob("*.ensemble.wav")))
        with self.assertRaisesRegex(ValueError, "乐音"):
            ensemble.arrange(self.p, self.p["instruments"][0], np.zeros(RATE * 8),
                             RATE, ensemble.pulse_plan(self.p, self.p["instruments"][0]))

    async def test_turbo_auto_alignment_and_repaint_keeps_unchanged_audio(self):
        model = LocalACEStepBackend("http://127.0.0.1:1")
        self.addAsyncCleanup(model.close)
        model._gen.service_status = AsyncMock(return_value={"loaded_model": "acestep-v15-turbo"})
        model.text2music = AsyncMock(return_value=tone(duration=10))
        model.lego = AsyncMock(side_effect=AssertionError("Turbo 不支持分轨叠加"))
        self.assertFalse(backend_capabilities("local", "acestep-v15-sft")["lego"])
        self.assertTrue(backend_capabilities("local", "acestep-v15-base")["lego"])
        result = [await project_gen.generate_instrument(self.p, i, model) for i in (self.a, self.b)]
        self.assertTrue(all(t.get("ensemble_file") for t in result))
        self.assertEqual([c.kwargs["time_signature"] for c in model.text2music.await_args_list], ["4/4", "3/4"] * 2)
        before = project.load_project(self.pid)
        original = project.current_take_path(before, self.a)
        model.repaint = AsyncMock(return_value=tone(pitch=74))
        changed = await project_gen.repaint_instrument(before, self.a, model, "稍明亮", 2., 5.)
        self.assertTrue(changed.get("ensemble_file"))
        self.assertTrue(model.repaint.await_args.kwargs["src_audio_path"].endswith(result[0]["audio_file"]))
        current = project.load_project(self.pid)
        src, _ = sf.read(original)
        updated, _ = sf.read(project.current_take_path(current, self.a))
        np.testing.assert_array_equal(src[:2 * RATE], updated[:2 * RATE])
        np.testing.assert_array_equal(src[5 * RATE:], updated[5 * RATE:])
        self.assertFalse(np.array_equal(src, updated))
        self.assertEqual(project.current_take_path(current, self.b), project.current_take_path(before, self.b))

    async def test_ace_supported_meter_fields(self):
        client = generator.ACEStepGenerator("http://127.0.0.1:1")
        self.addAsyncCleanup(client.close)
        client._post = AsyncMock(return_value={"data": {"task_id": "ok"}})
        for ts, tag in [("3/4", "3"), ("4/4", "4"), ("6/8", "6"), ("3/8", None), ("7/8", None)]:
            await client.submit("text2music", prompt=ts, time_signature=ts)
            payload = client._post.await_args.kwargs["json"]
            self.assertEqual(payload.get("time_signature"), tag)
            self.assertIn(ts, payload["prompt"])
