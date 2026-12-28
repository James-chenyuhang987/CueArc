"""通过真实项目文件与 API 验证总时长、段落、音轨和谱面的联动。"""
import io
import json
import tempfile
import unittest
import wave
from pathlib import Path
from unittest.mock import AsyncMock, patch

import httpx
import soundfile as sf

from backend import app, composer, configuration, generator, midi_in, project, project_gen, score, score_gen, tme_backend


def wav(seconds, rate=8000):
    stream = io.BytesIO()
    with wave.open(stream, "wb") as f:
        f.setparams((1, 2, rate, 0, "NONE", ""))
        f.writeframes(b"\x20\x00" * round(seconds * rate))
    return stream.getvalue()


class DurationFlow(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.enterContext(patch.object(project, "PROJECTS_DIR", Path(tmp.name)))
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=app.app),
                                        base_url="http://127.0.0.1")
        self.addAsyncCleanup(self.client.aclose)

    async def request(self, method, path, data=None):
        response = await self.client.request(method, "/api/projects" + path, json=data)
        response.raise_for_status()
        return response.json()

    async def create(self, total=16):
        p = await self.request("POST", "", {"style_description": "", "total_duration": total})
        return "/" + p["project_id"]

    def assert_aligned(self, p, total):
        self.assertEqual(p["segment_duration"], total)
        self.assertEqual(p["total_duration"], total)
        self.assertEqual(p["duration_mode"], project.duration_mode_for(total))
        fm = p["formation"]
        self.assertEqual(fm["global"]["total_duration"], total)
        self.assertAlmostEqual(sum(s["duration"] for s in fm["sections"]), total)
        self.assertTrue(all(s["duration"] > 0 for s in fm["sections"]))
        self.assertTrue(all(len(i["participation"]) == len(fm["sections"]) for i in fm["instruments"]))

    async def test_batch_only_fills_missing_local_score_parts(self):
        p = project.create_project("", generation_mode="score")
        part = project.add_instrument(p, "violin")
        path = f"/{p['project_id']}/instruments/{part['id']}/generate"
        data = {"fill_missing_score": True}
        with patch.object(composer, "get_composer", return_value=composer.AlgorithmicComposer()), \
                patch.object(app.renderlib, "get_renderer") as renderer:
            renderer.return_value.name = "builtin"
            renderer.return_value.render_part.return_value = wav(16)
            first = await self.request("POST", path, data)
            duplicate = await self.client.post("/api/projects" + path, json=data)
            self.assertEqual(duplicate.status_code, 409)
            renderer.return_value.render_part.assert_called_once()
            # 手动重做仍可以追加版本。
            second = await self.request("POST", path, {})
            latest = project.load_project(p["project_id"])["instruments"][0]
            self.assertEqual([t["take_id"] for t in latest["takes"]], [first["take_id"], second["take_id"]])

    async def test_batch_cannot_start_a_model_when_configuration_changes(self):
        for mode in ("score", "multitrack"):
            p = project.create_project("", generation_mode=mode)
            part = project.add_instrument(p, "cello")
            path = f"/api/projects/{p['project_id']}/instruments/{part['id']}/generate"
            with patch.object(composer, "get_composer", return_value=composer.LLMComposer()), \
                    patch.object(composer.LLMComposer, "blueprint", new_callable=AsyncMock) as blueprint, \
                    patch.object(app, "get_backend") as backend:
                response = await self.client.post(path, json={"fill_missing_score": True})
                self.assertEqual(response.status_code, 409)
                blueprint.assert_not_called()
                backend.assert_not_called()

    async def test_batch_does_not_replace_another_windows_recording(self):
        p = project.create_project("", generation_mode="score")
        part = project.add_instrument(p, "violin")
        path = f"/api/projects/{p['project_id']}/instruments/{part['id']}/generate"

        def finish_other_take(*_):
            other = project.load_project(p["project_id"])
            project.add_take(other, part["id"], wav(16), "score", {"seed": 42})
            return wav(16)

        with patch.object(composer, "get_composer", return_value=composer.AlgorithmicComposer()), \
                patch.object(app.renderlib, "get_renderer") as renderer:
            renderer.return_value.render_part.side_effect = finish_other_take
            response = await self.client.post(path, json={"fill_missing_score": True})
            self.assertEqual(response.status_code, 409)
            latest = project.load_project(p["project_id"])["instruments"][0]
            self.assertEqual(len(latest["takes"]), 1)
            self.assertEqual(latest["takes"][0]["params"]["seed"], 42)
            self.assertEqual(latest["current_take_id"], latest["takes"][0]["take_id"])

    async def test_every_template_and_duration_survive_apply_and_reopen(self):
        for total in (16, 48, 120, 180, 37.5):
            path = await self.create(total)
            for template in configuration.FORMATION_TEMPLATES:
                with self.subTest(seconds=total, template=template):
                    await self.request("POST", path + "/formation/template?template_id=" + template)
                    result = await self.request("POST", path + "/formation/apply")
                    self.assert_aligned(result["project"], total)
                    reopened = await self.request("GET", path)
                    self.assert_aligned(reopened, total)
                    self.assertEqual([i["id"] for i in reopened["formation"]["instruments"]],
                                     reopened["generation_order"])
                    self.assertFalse(project.migrate_project(reopened))

    async def test_explicit_seconds_take_priority_over_mode_including_legacy_requests(self):
        p = await self.request("POST", "", {"style_description": "", "duration_mode": "medium"})
        self.assertEqual(p["total_duration"], 48)
        path = "/" + p["project_id"]
        await self.request("POST", path + "/formation/template?template_id=chamber")
        self.assert_aligned(await self.request("PATCH", path, {"duration_mode": "long"}), 120)
        modified = await self.request("PATCH", path, {
            "total_duration": 180, "segment_duration": 16, "duration_mode": "short"})
        self.assert_aligned(modified, 180)
        self.assert_aligned(await self.request("PATCH", path, {"duration_mode": "long"}), 180)

    def test_legacy_repaint_duration_is_recovered_from_the_wav_header(self):
        p = project.create_project("", segment_duration=48)
        inst = project.add_instrument(p, "cello")
        old = project.add_take(p, inst["id"], wav(16), "repaint", {})
        del old["params"]["duration"]
        self.assertTrue(project.migrate_project(p))
        self.assertIsNone(inst["current_take_id"])
        self.assertEqual(old["params"]["duration"], 16)
        project.set_duration(p, 16)
        self.assertEqual(inst["current_take_id"], old["take_id"])

    async def test_manual_boundaries_and_advanced_settings_survive_round_trip(self):
        path = await self.create()
        fm = await self.request("POST", path + "/formation/template?template_id=chamber")
        ids = [s["id"] for s in fm["sections"]]
        for section, length in zip(fm["sections"], (4, 5.25, 3.25, 3.5)):
            section["duration"] = length
        fm["sections"][1].update(intensity=0.86, shape="rise", is_climax=True)
        await self.request("PUT", path + "/formation", fm)
        await self.request("POST", path + "/formation/apply")
        await self.request("PATCH", path, {"bpm": 97, "tempo_locked": True, "time_signature": "3/4",
                                           "style_description": "弦乐"})
        for total, key in [(180, "segment_duration"), (48, "total_duration"), (120, "total_duration"),
                           (16, "segment_duration")]:
            p = await self.request("PATCH", path, {key: total, "duration_mode": "short"})
            self.assert_aligned(p, total)
            parts = p["formation"]["sections"]
            self.assertEqual([s["id"] for s in parts], ids)
            self.assertAlmostEqual(parts[0]["duration"], total / 4)
            self.assertAlmostEqual(parts[1]["duration"], 5.25 * total / 16)
            self.assertEqual(parts[1]["intensity"], .86)
            self.assertTrue(parts[1]["is_climax"])
            self.assertEqual(parts[1]["shape"], "rise")
            self.assertEqual(p["formation"]["instruments"][0]["participation"],
                             fm["instruments"][0]["participation"])
            result = await self.request("POST", path + "/formation/apply")
            self.assertEqual(result["created"], 0)
            self.assert_aligned(result["project"], total)
            for field in ("bpm", "tempo_locked", "time_signature", "style_description"):
                self.assertEqual(result["project"][field], p[field])

    async def test_old_project_with_conflicting_times_repairs_once(self):
        path = await self.create(16)
        await self.request("POST", path + "/formation/template?template_id=chamber")
        target = project.project_dir(path[1:]) / "project.json"
        p = json.loads(target.read_text())
        p.update(total_duration=180, segment_duration=48, duration_mode="short")
        target.write_text(json.dumps(p))
        repaired = await self.request("GET", path)
        self.assert_aligned(repaired, 180)
        self.assertEqual([s["duration"] for s in repaired["formation"]["sections"]], [36, 63, 45, 36])
        self.assertFalse(project.migrate_project(json.loads(target.read_text())))
        del repaired["total_duration"]
        repaired["segment_duration"] = 37.5
        self.assertTrue(project.migrate_project(repaired))
        self.assert_aligned(repaired, 37.5)

    async def test_fractional_template_duration_scales_without_rounding_its_ratios(self):
        path = await self.create(37.5)
        await self.request("POST", path + "/formation/template?template_id=chamber")
        for seconds in (16, 48, 120, 37.5, 180):
            p = await self.request("PATCH", path, {"total_duration": seconds})
            self.assert_aligned(p, seconds)
            for section, ratio in zip(p["formation"]["sections"], (.2, .35, .25, .2)):
                self.assertAlmostEqual(section["duration"], seconds * ratio)

    async def test_legacy_applied_instruments_and_manual_settings_resume_without_reapplying(self):
        path = await self.create()
        await self.request("POST", path + "/formation/template?template_id=chamber")
        await self.request("POST", path + "/formation/apply")
        p = project.load_project(path[1:])
        fm = p["formation"]
        fm.update(created_by="manual", dirty=True)
        for i, part in enumerate(fm["instruments"]):
            part["id"] = f"old-{i}"
        p.update(total_duration=180, bpm=99, time_signature="3/4", style_description="弦乐")
        project.save_project(p)
        p = await self.request("GET", path)
        self.assert_aligned(p, 180)
        self.assertFalse(p["formation"]["dirty"])
        self.assertEqual([i["id"] for i in p["formation"]["instruments"]], p["generation_order"])
        self.assertFalse(project.migrate_project(p))
        result = (await self.request("POST", path + "/formation/apply"))["project"]
        self.assertEqual((result["bpm"], result["time_signature"], result["style_description"]), (99, "3/4", "弦乐"))
        await self.request("PUT", path + "/formation", result["formation"])
        self.assertTrue((await self.request("GET", path))["formation"]["dirty"])

    async def test_ai_length_and_local_edit_respect_project_and_manual_boundaries(self):
        path = await self.create(120)
        raw = configuration.apply_template("chamber", {"segment_duration": 16})
        with patch.object(configuration.llmlib, "chat_json", AsyncMock(return_value=raw)) as ai:
            fm = await self.request("POST", path + "/formation/generate", {"template_id": "chamber"})
            self.assertIn("120 秒", ai.await_args.args[1])
            self.assert_aligned(await self.request("GET", path), 120)
            raw["sections"][1].update(duration=12, intensity=0.9)
            refined = await self.request("POST", path + "/formation/refine", {
                "scope": "section:" + fm["sections"][1]["id"], "instruction": "增强主题"})
        self.assertEqual([s["duration"] for s in refined["sections"]],
                         [s["duration"] for s in fm["sections"]])
        self.assertEqual(refined["sections"][1]["intensity"], 0.9)
        self.assert_aligned(await self.request("GET", path), 120)

    async def test_late_ai_result_cannot_write_back_the_old_length(self):
        path = await self.create()
        await self.request("POST", path + "/formation/template?template_id=chamber")

        async def delayed(p, _):
            await self.request("PATCH", path, {"total_duration": 180})
            return configuration.apply_template("march", p)

        with patch.object(configuration, "generate_formation", delayed):
            response = await self.client.post("/api/projects" + path + "/formation/generate", json={})
        self.assertEqual(response.status_code, 409)
        p = await self.request("GET", path)
        self.assert_aligned(p, 180)
        self.assertEqual(p["formation"]["source_template_id"], "chamber")

    async def test_tempo_lock_stays_in_effect_when_replacing_a_template(self):
        path = await self.create(48)
        await self.request("PATCH", path, {"bpm": 103, "tempo_locked": True})
        fm = await self.request("POST", path + "/formation/template?template_id=waltz")
        self.assertEqual(fm["global"]["bpm"], 103)
        await self.request("PATCH", path, {"total_duration": 180})
        result = await self.request("POST", path + "/formation/apply")
        self.assertEqual(result["project"]["bpm"], 103)
        self.assert_aligned(result["project"], 180)

    async def test_direct_score_settings_survive_resize_reapply_and_final_section_repaint(self):
        p = project.create_project("", generation_mode="score")
        pid = p["project_id"]
        await app.apply_formation_template(pid, "chamber")
        await app.apply_formation_to_project(pid)
        p = project.load_project(pid)
        project.update_settings(p, total_duration=180, bpm=97, tempo_locked=True, time_signature="6/8")
        rules = composer.AlgorithmicComposer()
        renderer = app.renderlib.PySynthRenderer()
        inst = p["instruments"][0]
        with patch.object(renderer, "render_part", return_value=wav(180)):
            await score_gen.generate_instrument_score(p, inst["id"], rules, renderer)
            for seconds in (48, 180):
                project.update_settings(project.load_project(pid), total_duration=seconds)
                await app.apply_formation_to_project(pid)
            p = project.load_project(pid)
            self.assertEqual(p["time_signature"], "6/8")
            self.assertEqual(p["formation"]["global"]["time_signature"], "6/8")
            self.assertFalse(score_gen.blueprint_is_stale(p))
            take = await score_gen.repaint_instrument_score(
                p, inst["id"], rules, renderer, prompt="轻柔", start_time=144, end_time=180)
            self.assertEqual(take["params"]["repainted_bars"], [78, 97])
            self.assertEqual(take["params"]["time_signature"], "6/8")
            project.update_settings(p, time_signature="4/4")
            with self.assertRaisesRegex(ValueError, "恢复原设置"):
                await score_gen.repaint_instrument_score(
                    p, inst["id"], rules, renderer, prompt="轻柔", start_time=144, end_time=180)
            self.assertEqual(p["score_blueprint"]["time_signature"], "6/8")

    async def test_takes_never_mix_across_lengths_and_restore_when_switched_back(self):
        p = project.create_project("")
        a = project.add_instrument(p, "violin")
        b = project.add_instrument(p, "cello")
        original = project.add_take(p, a["id"], wav(16), "text2music", {})
        old_file = project.current_take_path(p, a["id"])
        project.update_settings(p, total_duration=48)
        self.assertIsNone(a["current_take_id"])
        self.assertEqual(project.other_instruments_with_takes(p, b["id"]), [])
        model = AsyncMock()
        model.text2music.return_value = wav(48)
        long_take = await project_gen.generate_instrument(p, b["id"], model)
        self.assertEqual(model.text2music.await_args.kwargs["duration"], 48)
        model.lego.assert_not_awaited()
        p = project.load_project(p["project_id"])
        project.update_settings(p, total_duration=16)
        self.assertEqual(project.get_instrument(p, a["id"])["current_take_id"], original["take_id"])
        self.assertEqual(old_file.read_bytes(), wav(16))
        project.update_settings(p, total_duration=48)
        self.assertEqual(project.get_instrument(p, b["id"])["current_take_id"], long_take["take_id"])

    async def test_generation_completed_after_resize_is_preserved_but_inactive(self):
        p = project.create_project("")
        inst = project.add_instrument(p, "violin")
        project.update_settings(project.load_project(p["project_id"]), total_duration=120)
        project.add_take(p, inst["id"], wav(16), "text2music", {})
        stored = project.load_project(p["project_id"])
        self.assertEqual(stored["total_duration"], 120)
        self.assertIsNone(stored["instruments"][0]["current_take_id"])
        self.assertEqual(len(stored["instruments"][0]["takes"]), 1)

    async def test_score_keeps_exact_seconds_and_bpm_even_in_partial_bars(self):
        p = project.create_project("", bpm=97, generation_mode="score")
        inst = project.add_instrument(p, "violin")
        rules = composer.AlgorithmicComposer()
        for meter in ("3/4", "4/4", "6/8"):
            for total in (16, 48, 120, 180, 16.25):
                with self.subTest(meter=meter, duration=total):
                    project.update_settings(p, total_duration=total, time_signature=meter)
                    bp = await score_gen.ensure_blueprint(p, rules)
                    self.assertEqual(bp["exact_duration"], total)
                    self.assertEqual(bp["bpm"], 97)
                    self.assertEqual(project.total_duration(project.load_project(p["project_id"])), total)
                    self.assertFalse(score_gen.blueprint_is_stale(p))
                    bpb = bp["beats_per_bar"]
                    end = score.duration_beats(bp)
                    self.assertLess((bp["bars"] - 1) * bpb, end)
                    self.assertLessEqual(end, bp["bars"] * bpb)
                    notes = [[bp["bars"], beat, 9, 70, 80] for beat in range(1, bpb + 1)]
                    part = score.validate_and_repair_part({"notes": notes}, instrument=inst, blueprint=bp)
                    self.assertLessEqual(score.part_end_beats(part, bpb), end + 1e-8)

    async def test_very_short_score_keeps_each_section_and_uses_note_time_for_dynamics(self):
        p = project.create_project("", bpm=40, segment_duration=4, generation_mode="score")
        p["formation"] = configuration.apply_template("chamber", p)
        p["formation"]["sections"][1].update(intensity=.8, shape="rise")
        bp = await composer.AlgorithmicComposer().blueprint(p)
        self.assertEqual(bp["bars"], 1)
        self.assertEqual(len(bp["chords"]), 1)
        self.assertEqual([s["end_time"] for s in bp["sections"]], [.8, 2.2, 3.2, 4])
        inst = {"participation": [0, 1, 0, .8]}
        # 40 BPM 时每拍 1.5 秒，全部段落都在第一小节内。
        notes = [[1, beat, .25, 65, 80] for beat in (1, 1.75, 2.25, 2.75, 3.25)]
        played = composer._note_dynamics(notes, bp, inst)
        self.assertEqual([n[1] for n in played], [1.75, 2.25, 3.25])
        self.assertLess(played[0][4], played[1][4])
        self.assertLess(played[2][4], played[1][4])

    async def test_sub_bar_edits_invalidate_score_and_keep_exact_boundaries(self):
        p = project.create_project("", bpm=120, segment_duration=48, generation_mode="score")
        fm = configuration.apply_template("chamber", p)
        project.update_settings(p, formation=fm)
        rules = composer.AlgorithmicComposer()
        original = await score_gen.ensure_blueprint(p, rules)
        fm["sections"][0]["duration"] += .2
        fm["sections"][1]["duration"] -= .2
        project.update_settings(p, formation=fm)
        self.assertTrue(score_gen.blueprint_is_stale(p))
        changed = await score_gen.ensure_blueprint(p, rules)
        self.assertEqual(original["sections"][0]["end_bar"], changed["sections"][0]["end_bar"])
        self.assertEqual(changed["sections"][0]["end_time"], 9.8)
        self.assertEqual(changed["sections"][1]["start_time"], 9.8)
        self.assertEqual(changed["sections"][-1]["end_time"], 48)
        fm["sections"][1]["shape"] = "fall"
        project.update_settings(p, formation=fm)
        self.assertTrue(score_gen.blueprint_is_stale(p))

    async def test_wav_and_midi_end_at_target_and_restore_their_blueprint(self):
        p = project.create_project("", bpm=97, generation_mode="score", time_signature="6/8")
        instrument = project.add_instrument(p, "violin")
        rules = composer.AlgorithmicComposer()
        renderer = app.renderlib.PySynthRenderer()
        await score_gen.generate_instrument_score(p, instrument["id"], rules, renderer, seed=1)
        with wave.open(str(project.current_take_path(p, instrument["id"])), "rb") as f:
            self.assertEqual(f.getnframes(), f.getframerate() * 16)
        midi = score_gen.project_midi(p)
        path = project.project_dir(p["project_id"]) / "part.mid"
        path.write_bytes(midi)
        parsed = midi_in.parse(path)
        last = max(n.tick + n.dur for n in parsed.notes)
        self.assertGreater(last, parsed.division * 15 * 97 / 60)
        self.assertLessEqual(last, round(parsed.division * 16 * 97 / 60))
        project.update_settings(p, total_duration=48)
        self.assertIsNone(score_gen.project_score(p)["blueprint"])
        await score_gen.ensure_blueprint(p, rules)
        project.update_settings(p, total_duration=16)
        self.assertEqual(score_gen.project_midi(p), midi)

    def test_model_may_have_a_frame_rounding_error_but_not_a_missing_section(self):
        for actual in (15.95, 16, 16.2):
            output = generator._project_wav(wav(actual), 16)
            with wave.open(io.BytesIO(output), "rb") as f:
                self.assertEqual(f.getnframes(), f.getframerate() * 16)
        with self.assertRaisesRegex(ValueError, "未达到"):
            generator._project_wav(wav(16), 48)

    def test_cloud_track_respects_fractional_duration_or_fails_without_replacing_a_take(self):
        with patch.object(tme_backend.shutil, "which", return_value=None):
            source = wav(48)
            output = tme_backend._transcode(source, 37.5)
            self.assertEqual(sf.info(io.BytesIO(output)).frames, 37.5 * 8000)
            with self.assertRaisesRegex(ValueError, "天琴.*未达到"):
                tme_backend._transcode(source, 120)
            with self.assertRaises(tme_backend.TMEError):
                tme_backend._transcode(b"not audio", 16)
            if "MP3" in sf.available_formats():
                data = io.BytesIO()
                samples, rate = sf.read(io.BytesIO(source))
                sf.write(data, samples, rate, format="MP3")
                result = tme_backend._transcode(data.getvalue(), 37.5)
                with wave.open(io.BytesIO(result), "rb") as f:
                    self.assertEqual(f.getnframes(), round(37.5 * f.getframerate()))

    def test_extreme_section_weights_leave_space_for_the_outro(self):
        sections = [{"duration": 179.7}, {"duration": .1}, {"duration": .1}, {"duration": .1}]
        project.normalize_durations(sections, 16)
        self.assertAlmostEqual(sum(s["duration"] for s in sections), 16)
        self.assertTrue(all(s["duration"] >= .1 - 1e-8 for s in sections))
