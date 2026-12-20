"""变拍的项目、配器、写谱和实际音轨时间轴回归。"""
import io
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

import numpy as np
import soundfile as sf

from backend import app, audio_utils, composer, configuration, meter, midi_in, project, project_gen, render, score, score_gen
from backend.generation_backend import LocalACEStepBackend


def change(at=10, ts="3/4"):
    return {"at": at, "time_signature": ts}


def clip(seconds, value=.2, rate=8000):
    data = io.BytesIO()
    sf.write(data, np.full((round(seconds * rate), 2), value), rate, format="WAV")
    return data.getvalue()


class MeterTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        tmp = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.object(project, "PROJECTS_DIR", Path(tmp)))
        self.p = project.create_project("弦乐", bpm=120, segment_duration=48, meter_changes=[change()])
        self.pid = self.p["project_id"]

    def test_normalize_and_merge(self):
        sequence = [change(0), change(10, "4/4"), change(21, "3/4"), change(10, "3/3"),
                    change(22, "13/7"), change(48, "6/8"), change(23, "6/8"), {}, None]
        self.assertEqual(meter.changes(sequence, "4/4", 48), [change(), change(23, "6/8")])
        for i in range(1, 17):
            self.assertEqual(sum(meter.groups(i, 8)), i)
            self.assertIn(len(meter.groups(i, 8)), range(1, 5))

    async def test_template_edit_scale_apply_restore(self):
        fm = await app.apply_formation_template(self.pid, "chamber")
        original = [s["duration"] for s in fm["sections"]]
        self.assertEqual(fm["global"]["meter_changes"], [change()])
        fm["global"]["meter_changes"].append(change(13.25, "6/8"))
        await app.save_formation(self.pid, fm)
        p = (await app.apply_formation_to_project(self.pid))["project"]
        self.assertEqual([s["duration"] for s in p["formation"]["sections"]], original)
        self.assertEqual(p["meter_changes"], [change(), change(13.25, "6/8")])
        for total in (16, 120, 180, 48):
            p = await app.update_project_endpoint(self.pid, app.UpdateProjectRequest(total_duration=total))
            self.assertAlmostEqual(p["meter_changes"][0]["at"], total * 10 / 48, places=6)
            self.assertEqual(p["meter_changes"], p["formation"]["global"]["meter_changes"])
        p = await app.update_project_endpoint(self.pid, app.UpdateProjectRequest(meter_changes=[]))
        self.assertEqual(p["formation"]["global"]["meter_changes"], [])
        self.assertFalse(project.migrate_project(project.load_project(self.pid)))

    def test_unlabelled_legacy_audio_keeps_original_tempo_across_edits(self):
        p = project.create_project("测试", bpm=90, time_signature="2/4", segment_duration=4)
        inst = project.add_instrument(p, "cello")
        take = project.add_take(p, inst["id"], clip(4), "repertoire", {})
        self.assertEqual(take["params"]["time_signature"], "2/4")
        take["params"] = {"duration": 4}
        project.update_settings(p, bpm=125, time_signature="3/4")
        self.assertFalse(meter.matches(p, take["params"]))
        self.assertEqual(project.other_instruments_with_takes(p, exclude_instrument_id="violin"), [])
        project.update_settings(p, bpm=90, time_signature="2/4")
        self.assertTrue(meter.matches(p, take["params"]))

    async def test_ai_section_meter_and_scoped_edit(self):
        fm = configuration.apply_template("chamber", self.p)
        del fm["global"]["meter_changes"]
        fm["sections"][1]["time_signature"] = "6/8"
        result = configuration.validate_and_repair(fm, self.p)
        self.assertEqual(result["global"]["meter_changes"], [change(9.6, "6/8")])
        with patch.object(configuration.llmlib, "chat_json", return_value=configuration.apply_template("march", self.p)):
            new = await configuration.refine_formation(
                self.p, result, "轻柔", "section:" + result["sections"][0]["id"])
        self.assertEqual(new["global"]["meter_changes"], result["global"]["meter_changes"])

    async def test_user_meter_survives_template_before_apply_and_ai_default(self):
        p = project.create_project("测试", segment_duration=48)
        pid = p["project_id"]
        self.assertEqual(configuration.apply_template("waltz", p)["global"]["time_signature"], "3/4")
        await app.update_project_endpoint(pid, app.UpdateProjectRequest(time_signature="6/8"))
        fm = await app.apply_formation_template(pid, "chamber")
        self.assertEqual(fm["global"]["time_signature"], "6/8")
        plan = [change(4.5, "5/8"), change(13, "7/8")]
        fm["global"]["meter_changes"] = plan
        await app.save_formation(pid, fm)
        replaced = await app.apply_formation_template(pid, "waltz")
        self.assertEqual(replaced["global"]["meter_changes"], plan)
        with patch.object(configuration.llmlib, "chat_json", return_value=configuration.apply_template("march", p)):
            ai = await configuration.generate_formation(project.load_project(pid), {})
        self.assertEqual(ai["global"]["meter_changes"], plan)
        self.assertEqual(ai["global"]["time_signature"], "6/8")
        fm = (await app.apply_formation_to_project(pid))["project"]["formation"]
        fm["global"].update(time_signature="4/4", meter_changes=[])
        await app.save_formation(pid, fm)
        fixed = await app.apply_formation_template(pid, "march")
        self.assertEqual(fixed["global"]["meter_changes"], [])
        self.assertEqual(fixed["global"]["time_signature"], "4/4")

    async def test_ai_refine_uses_unsent_meter_draft_if_reply_omits_it(self):
        draft = configuration.apply_template("chamber", self.p)
        draft["global"].update(time_signature="5/4", meter_changes=[change(17.5, "6/8")], meter_edited=True)
        reply = configuration.apply_template("march", self.p)
        for key in ("time_signature", "meter_changes", "meter_edited"):
            del reply["global"][key]
        with patch.object(configuration.llmlib, "chat_json", return_value=reply):
            edited = await configuration.refine_formation(self.p, draft, "增强小提琴")
        self.assertEqual(edited["global"]["time_signature"], "5/4")
        self.assertEqual(edited["global"]["meter_changes"], [change(17.5, "6/8")])
        self.assertTrue(edited["global"]["meter_edited"])
        reply["global"].update(time_signature="3/4", meter_changes=[])
        with patch.object(configuration.llmlib, "chat_json", return_value=reply):
            fixed = await configuration.refine_formation(self.p, draft, "改成全曲三拍")
        self.assertEqual(fixed["global"]["time_signature"], "3/4")
        self.assertEqual(fixed["global"]["meter_changes"], [])

    async def test_score_48_seconds_midi_and_repaint_at_boundary(self):
        inst = project.add_instrument(self.p, "violin", role="melody")
        rules = composer.AlgorithmicComposer()
        renderer = render.PySynthRenderer()
        with patch.object(renderer, "render_part", return_value=clip(48)):
            take = await score_gen.generate_instrument_score(self.p, inst["id"], rules, renderer, seed=7)
            self.assertEqual(take["params"]["meter_changes"], [change()])
            bp = self.p["score_blueprint"]
            self.assertEqual(bp["bars"], 31)
            self.assertEqual(bp["bar_grid"][5]["start_q"], 20)
            self.assertEqual(bp["bar_grid"][5]["beats_per_bar"], 3)
            self.assertEqual(bp["bar_grid"][-1]["end_q"], 96)
            path = project.project_dir(self.pid) / "test.mid"
            path.write_bytes(score_gen.project_midi(self.p))
            parsed = midi_in.parse(path)
            self.assertEqual(parsed.timesigs, ((0, 4, 4), (20 * parsed.division, 3, 4)))
            self.assertTrue(any(n.tick == 20 * parsed.division for n in parsed.notes))
            for start, end, bars in [(9.9, 10, [5, 5]), (10, 11.5, [6, 6]), (9.9, 12, [5, 7])]:
                edited = await score_gen.repaint_instrument_score(
                    self.p, inst["id"], rules, renderer, prompt="轻柔", start_time=start, end_time=end)
                self.assertEqual(edited["params"]["repainted_bars"], bars)
            project.update_settings(self.p, meter_changes=[change(10.15)])
            self.assertTrue(score_gen.blueprint_is_stale(self.p))
            self.assertEqual(score_gen.current_parts(self.p), [])
            with self.assertRaisesRegex(ValueError, "恢复原设置"):
                await score_gen.repaint_instrument_score(
                    self.p, inst["id"], rules, renderer, prompt="轻柔", start_time=0, end_time=10)

    async def test_partial_bar_different_units_and_accents(self):
        project.update_settings(self.p, bpm=120, meter_changes=[change(1.25, "6/8"), change(2.75, "5/8")])
        inst = project.add_instrument(self.p, "violin", role="melody")
        rules = composer.AlgorithmicComposer()
        bp = await rules.blueprint(self.p)
        raw = {"notes": [[1, 1, 8, 72, 80], [1, 4, 1, 71, 80], [2, 4, 3, 71, 70],
                         [3, 1, 2, 69, 75], [3, 6, 1, 70, 70]]}
        part = score.validate_and_repair_part(raw, instrument=inst, blueprint=bp)
        events = score.part_note_events(part, 120, 4, 4, bp["bar_grid"])
        self.assertEqual([(e["start"], e["dur"]) for e in events], [(0, 1.25), (2, .75), (2.75, .5)])
        music = await rules.compose_part(project=self.p, instrument=inst, blueprint=bp, existing_parts=[], seed=2)
        self.assertEqual([n[1] for n in music["notes"] if n[0] == 2], [1, 4])
        self.assertEqual([n[1] for n in music["notes"] if n[0] == 3], [1, 3])
        audio = render.PySynthRenderer().render_part(part, bp)
        info = sf.info(io.BytesIO(audio))
        self.assertEqual(info.frames, info.samplerate * 48)

    async def test_changing_meters_then_restoring_selects_matching_blueprints_and_audio(self):
        inst = project.add_instrument(self.p, "violin", role="melody")
        rules, renderer = composer.AlgorithmicComposer(), render.PySynthRenderer()
        schedules = [[change()], [change(1.25, "6/8"), change(2.75, "5/8")], []]
        versions = []
        with patch.object(renderer, "render_part", return_value=clip(48)):
            for i, sequence in enumerate(schedules):
                p = project.update_settings(project.load_project(self.pid), meter_changes=sequence)
                take = await score_gen.generate_instrument_score(p, inst["id"], rules, renderer, seed=i)
                versions.append((take["take_id"], score_gen.project_midi(p)))
        path = project.project_dir(self.pid) / "mixed.mid"
        path.write_bytes(versions[1][1])
        result = midi_in.parse(path)
        self.assertEqual(result.timesigs, ((0, 4, 4), (result.division * 2.5, 6, 8),
                                           (result.division * 5.5, 5, 8)))
        for index in (1, 0, 2, 0):
            project.update_settings(project.load_project(self.pid), meter_changes=schedules[index])
            restored = project.load_project(self.pid)
            self.assertFalse(score_gen.blueprint_is_stale(restored))
            self.assertEqual(restored["instruments"][0]["current_take_id"], versions[index][0])
            self.assertEqual(score_gen.project_midi(restored), versions[index][1])
            self.assertEqual(len(score_gen.project_score(restored)["parts"]), 1)

    async def test_local_ace_padding_uses_only_its_own_meter_and_repaint_keeps_it(self):
        a, b = (project.add_instrument(self.p, name)["id"] for name in ("violin", "cello"))
        settings = [change(1.125, "6/8"), change(10.25, "5/4")]
        project.update_settings(self.p, meter_changes=settings)
        model = AsyncMock(spec=LocalACEStepBackend)
        model.continuous_duration.side_effect = LocalACEStepBackend.continuous_duration
        model.text2music.side_effect = [clip(10, .1), clip(13.125, .25), clip(41.75, .4)]
        await project_gen.generate_instrument(self.p, a, model)
        expected = [(10, "4/4"), (13.125, "6/8"), (41.75, "5/4")]
        self.assertEqual([(c.kwargs["duration"], c.kwargs["time_signature"])
                          for c in model.text2music.await_args_list], expected)
        seen = []

        async def lego(**kwargs):
            y, sr = sf.read(kwargs["src_audio_path"])
            self.assertEqual(len(y), round(kwargs["duration"] * sr))
            self.assertAlmostEqual(float(y[800]), float(y[-800]), places=4)
            seen.append((kwargs["duration"], kwargs["time_signature"]))
            return clip(kwargs["duration"])

        model.lego.side_effect = lego
        await project_gen.generate_instrument(self.p, b, model)
        self.assertEqual(seen, expected)
        p = project.load_project(self.pid)
        self.assertEqual(sf.info(project.current_take_path(p, b)).frames, 48 * 8000)
        model.repaint.return_value = clip(48)
        edited = await project_gen.repaint_instrument(p, b, model, "落在第一拍", 9.5, 11)
        self.assertEqual(edited["params"]["meter_changes"], settings)
        self.assertIn("10.25-48s 5/4", model.repaint.await_args.kwargs["prompt"])

    def test_fractional_splices_do_not_accumulate_rounding_error(self):
        points = [.50121, 1.00182, 1.54325, 2.32178, 3.20007, 4.17044, 6.123]
        pieces = [(end, clip(end - start)) for start, end in zip([0, *points], points)]
        joined = audio_utils.join_meter_spans(pieces)
        samples, sr = sf.read(io.BytesIO(joined))
        self.assertEqual(len(samples), round(points[-1] * sr))
        for boundary in points[:-1]:
            self.assertLess(abs(samples[round(boundary * sr), 0]), .001)
        with self.assertRaisesRegex(ValueError, "格式或长度"):
            audio_utils.join_meter_spans([(1, clip(.7)), (2, clip(1))])

    async def test_audio_model_spans_reference_isolation_recovery(self):
        fm = configuration.apply_template("chamber", self.p)
        project.update_settings(self.p, formation=fm)
        a, b = (project.add_instrument(self.p, name)["id"] for name in ("violin", "cello"))
        model = AsyncMock()
        model.text2music.side_effect = [clip(10, .1), clip(38, .3)]
        take = await project_gen.generate_instrument(self.p, a, model)
        calls = [call.kwargs for call in model.text2music.await_args_list]
        self.assertEqual([(c["duration"], c["time_signature"]) for c in calls], [(10, "4/4"), (38, "3/4")])
        self.assertIn("0.00-16.40s", calls[1]["prompt"])
        self.assertNotIn("48.00s", calls[1]["prompt"])
        self.assertEqual(take["params"]["meter_changes"], [change()])
        p = project.load_project(self.pid)
        data, rate = sf.read(project.current_take_path(p, a))
        self.assertEqual(data.shape, (rate * 48, 2))
        self.assertLess(abs(data[rate * 10, 1]), .001)
        self.assertAlmostEqual(data[rate * 10 + 100, 1], .3, places=4)
        references = []

        async def lego(**kwargs):
            ref, sr = sf.read(kwargs["src_audio_path"])
            references.append((len(ref) / sr, float(ref[sr])))
            return clip(kwargs["duration"])
        model.lego.side_effect = lego
        await project_gen.generate_instrument(self.p, b, model)
        self.assertEqual([r[0] for r in references], [10, 38])
        self.assertAlmostEqual(references[0][1] * 3, references[1][1], places=3)
        project.update_settings(project.load_project(self.pid), meter_changes=[])
        model.text2music.side_effect = [clip(48)]
        fixed = await project_gen.generate_instrument(self.p, a, model)
        self.assertEqual(fixed["params"]["referenced_instruments"], [])
        p = project.update_settings(project.load_project(self.pid), meter_changes=[change()])
        self.assertEqual(project.get_instrument(p, a)["current_take_id"], take["take_id"])
        model.lego.side_effect = [clip(10), RuntimeError("生成中断")]
        with self.assertRaisesRegex(RuntimeError, "生成中断"):
            await project_gen.generate_instrument(self.p, a, model)
        inst = project.get_instrument(project.load_project(self.pid), a)
        self.assertEqual(len(inst["takes"]), 2)
        self.assertEqual(inst["current_take_id"], take["take_id"])
