import unittest

from backend import app, midi_in, render, repertoire


class RepertoireGuideTests(unittest.TestCase):
    def test_score_windows(self):
        for key, bpm, meter, bars, intro, last in [
            ("beethoven-7-ii", 76, 2, 26, 4, 55),
            ("beethoven-egmont-coda", 152, 4, 28, 0, 108),
        ]:
            with self.subTest(key):
                item = repertoire.ITEMS[key]
                midi = midi_in.parse(repertoire.asset_path(item))
                origin, n, d = [v for v in midi.timesigs if v[0] <= item.start_tick][-1]
                self.assertEqual((n, d), (meter, 4))
                length = midi.division * meter
                self.assertEqual((item.start_tick - origin) % length, 0)
                end = item.start_tick + bars * length
                tempo, beats = midi_in.uniform_grid(midi, item.start_tick, end)
                self.assertAlmostEqual(tempo, bpm, places=3)
                self.assertEqual(beats, meter)
                starts = [v.tick - item.start_tick for v in midi.notes if item.start_tick <= v.tick < end]
                self.assertEqual(min(starts), 0)
                self.assertEqual(max(starts) // midi.division + intro, last)
                guide = repertoire.score_guide(key, repertoire.piece_id(item))
                self.assertEqual((guide["bpm"], guide["time_signature"]), (bpm, f"{meter}/4"))
                self.assertEqual((guide["count_in_beats"], guide["last_beat"]), (intro, last))
                self.assertAlmostEqual(guide["duration"], ((bars + 1) * meter + intro) * 60 / bpm, delta=.0002)

    def test_legacy_tracks_and_edits(self):
        item = repertoire.ITEMS["beethoven-7-ii"]
        take = {"take_id": "original", "task_type_used": "repertoire", "audio_file": "track.wav",
                "params": {"repertoire_id": item.id}}
        p = {"project_id": "example", "bpm": 76, "time_signature": "2/4", "total_duration": 45.7895,
             "repertoire": {"id": item.id, "piece_id": repertoire.piece_id(item)},
             "instruments": [{"id": "viola", "current_take_id": "original", "takes": [take]}]}
        out = app._serialize_project(p)
        self.assertEqual(out["score_guide"]["last_beat"], 55)
        self.assertAlmostEqual(out["instruments"][0]["takes"][0]["silence_before"], 240 / 76)
        self.assertNotIn("silence_before", take)
        self.assertNotIn("score_guide", p)
        for change in (dict(bpm=88), dict(total_duration=16), dict(time_signature="4/4"),
                       dict(meter_changes=[{"at": 15, "time_signature": "4/4"}]),
                       dict(repertoire={"id": item.id, "piece_id": "another-cut"})):
            self.assertIsNone(repertoire.project_guide({**p, **change}))
        take["task_type_used"] = "score"
        self.assertIsNone(repertoire.project_guide(p))

    def test_score_tail_never_wraps_to_count_in(self):
        self.assertEqual(render._wrap_and_trim([0, 1, .1], 2, {"created_by": "midi_in"}), [0, 1])
        self.assertEqual(render._wrap_and_trim([0, 1, .1], 2, {}), [.1, 1])
