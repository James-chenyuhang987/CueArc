import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

import httpx

from backend import composer, project, render, score_gen


class ScoreEditTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.enterContext(patch.object(project, "PROJECTS_DIR", Path(tmp.name)))
        self.project = project.create_project("室内乐", bpm=120, segment_duration=6, generation_mode="score")
        self.instrument = project.add_instrument(self.project, "violin")
        self.rules = composer.AlgorithmicComposer()
        self.renderer = render.PySynthRenderer()

    async def test_changed_sections_invalidate_the_blueprint(self):
        await score_gen.ensure_blueprint(self.project, self.rules)
        self.project["formation"] = {"sections": [{"id": "a", "duration": 6, "intensity": 0}]}
        project.save_project(self.project)
        changed = await score_gen.ensure_blueprint(self.project, self.rules)
        self.assertEqual(changed["sections"][0]["intensity"], 0)
        self.assertEqual(changed["revision"], 2)
        self.assertFalse(score_gen.blueprint_is_stale(self.project))

    async def test_local_repaint_changes_only_requested_bars(self):
        args = (self.project, self.instrument["id"], self.rules, self.renderer)
        take = await score_gen.generate_instrument_score(*args, seed=3)
        original = score_gen.load_part(self.project["project_id"], take)["notes"]
        edited = await score_gen.repaint_instrument_score(*args, prompt="轻柔短音", start_time=2, end_time=4)
        notes = score_gen.load_part(self.project["project_id"], edited)["notes"]
        self.assertEqual([n for n in original if n[0] != 2], [n for n in notes if n[0] != 2])
        old, new = ([n for n in data if n[0] == 2] for data in (original, notes))
        self.assertTrue(new)
        self.assertEqual([n[3] for n in old], [n[3] for n in new])
        self.assertLess(sum(n[2] for n in new), sum(n[2] for n in old))
        self.assertLess(sum(n[4] for n in new), sum(n[4] for n in old))
        with self.assertRaisesRegex(ValueError, "规则作曲支持"):
            await score_gen.repaint_instrument_score(*args, prompt="改用复调", start_time=2, end_time=4)
        self.assertEqual(self.instrument["current_take_id"], edited["take_id"])

    async def test_models_receive_the_edit_context(self):
        bp = await self.rules.blueprint(self.project)
        edit = composer.ScoreEdit("加入附点节奏", 2, 2, [[2, 1, 1, 62, 80]])
        args = dict(project=self.project, instrument=self.instrument, blueprint=bp,
                    existing_parts=[], seed=5, repaint=edit)
        reply = {"notes": [[2, 1, 1.5, 62, 80]]}
        chat = AsyncMock(return_value=json.dumps(reply))
        with patch.object(composer.llmlib, "chat_text", chat):
            await composer.LLMComposer().compose_part(**args)
        message = chat.await_args.args[0][-1]["content"]
        self.assertIn(edit.prompt, message)
        self.assertIn(json.dumps(edit.original_notes), message)

        def mock_remote(request):
            payload = json.loads(request.content)
            self.assertEqual(payload["instrument"]["active_bars"], [2])
            self.assertEqual(payload["repaint"]["prompt"], edit.prompt)
            self.assertEqual(payload["repaint"]["original_notes"], edit.original_notes)
            return httpx.Response(200, json=reply)

        client = httpx.AsyncClient(transport=httpx.MockTransport(mock_remote))
        with patch.object(composer.httpx, "AsyncClient", return_value=client):
            self.assertEqual(await composer.RemoteSymbolicComposer("http://remote.test").compose_part(**args), reply)
