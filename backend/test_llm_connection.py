"""Exercise the saved-model check without using a real key or a network service."""
import asyncio
from collections import deque
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import httpx

from backend import app, llm


class ConnectionTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        tmp = self.enterContext(tempfile.TemporaryDirectory())
        self.path = Path(tmp) / "settings.json"
        self.enterContext(patch.object(llm, "LLM_CONFIG_PATH", self.path))
        self.enterContext(patch.object(llm, "_calls", deque()))
        self.enterContext(patch.object(llm, "_last_probe", None))
        self.client = await self.enterAsyncContext(httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app.app), base_url="http://127.0.0.1",
        ))
        self.requests = []
        original = httpx.AsyncClient

        async def reply(request):
            self.requests.append(request)
            return self.response

        self.enterContext(patch.object(llm.httpx, "AsyncClient",
            side_effect=lambda **kwargs: original(transport=httpx.MockTransport(reply), **kwargs)))
        llm.save_config(base_url="https://truemaas.com/v1", model="sample", api_key="dummy-secret")

    async def test_stale_chat_cannot_forward_history_to_a_changed_model(self):
        revision = llm.config_revision()
        llm.save_config(model="another-model")
        response = await self.client.post("/api/agent/chat", headers={"X-CueArc-Config": revision},
                                          json={"messages": [{"role": "user", "content": "四拍怎么打？"}]})
        self.assertEqual(response.status_code, 409)
        self.assertFalse(self.requests)

    async def test_truemaas_uses_real_protocol_and_does_not_return_model_text(self):
        self.response = httpx.Response(200, headers={"Content-Type": "text/event-stream"}, content=(
            b'data: {"type":"response.output_text.delta","delta":"dummy-secret"}\r\n\r\n'
            b'data: {"type":"response.completed","response":{"status":"completed"}}\n\n'
        ))
        saved = self.path.read_bytes()
        status = (await self.client.get("/api/llm/config")).json()
        self.assertIsNone(status["last_test"])
        self.assertFalse(self.requests)
        result = await self.client.post("/api/llm/test", headers={"X-CueArc-Config": status["revision"]})
        self.assertTrue(result.json()["ok"])
        self.assertGreaterEqual(result.json()["latency_ms"], 0)
        self.assertNotIn("dummy-secret", result.text)
        self.assertEqual(self.path.read_bytes(), saved)
        self.assertEqual(llm.public_status()["last_test"], result.json())
        self.assertEqual(len(self.requests), 1)
        req = self.requests[0]
        self.assertEqual(str(req.url), llm.TRUEMAAS_RESPONSES_URL)
        self.assertEqual(req.headers["authorization"], "Bearer dummy-secret")
        body = json.loads(req.content)
        self.assertEqual(body["model"], "sample")
        self.assertFalse(body["store"])
        self.assertEqual(len(body["input"]), 1)
        self.assertEqual(body["input"][0]["role"], "user")
        self.assertLessEqual(body["max_output_tokens"], 128)

    async def test_chat_completions_and_empty_or_invalid_replies(self):
        llm.save_config(base_url="http://127.0.0.1:8080/v1", api_key="dummy-secret")
        for body, ok in [
            ({"choices": [{"message": {"content": "ok"}}]}, True),
            ({"choices": [{"message": {"content": "   "}}]}, False),
            ({"choices": []}, False), ({"error": "dummy-secret"}, False),
        ]:
            self.response = httpx.Response(200, json=body)
            result = (await self.client.post("/api/llm/test")).json()
            self.assertEqual(result["ok"], ok)
            self.assertNotIn("dummy-secret", str(result))
        self.assertEqual(len(self.requests), 4)
        self.assertEqual(self.requests[0].url.path, "/v1/chat/completions")

    async def test_http_errors_are_actionable_and_keep_the_key(self):
        for status in (401, 403, 404, 429, 503):
            self.response = httpx.Response(status, json={"error": {"message": "dummy-secret"}})
            result = await self.client.post("/api/llm/test")
            self.assertFalse(result.json()["ok"])
            self.assertIn(str(status), result.json()["message"])
            self.assertNotIn("dummy-secret", result.text)
            self.assertEqual(llm.load_config()["api_key"], "dummy-secret")
        self.assertEqual(len(self.requests), 5)

    async def test_timeout_and_incomplete_stream_are_not_success(self):
        self.response = httpx.Response(200, headers={"Content-Type": "text/event-stream"},
            content=b'data: {"type":"response.output_text.delta","delta":"OK"}\n\n')
        result = await self.client.post("/api/llm/test")
        self.assertFalse(result.json()["ok"])
        with patch.object(llm, "_request_text", side_effect=httpx.ReadTimeout("dummy-secret")):
            result = await self.client.post("/api/llm/test")
            self.assertIn("超时", result.json()["message"])
            self.assertNotIn("dummy-secret", result.text)

    async def test_invalid_or_stale_config_is_never_sent(self):
        revision = llm.config_revision()
        llm.save_config(model="new")
        stale = await self.client.post("/api/llm/test", headers={"X-CueArc-Config": revision})
        self.assertEqual(stale.status_code, 409)
        denied = await self.client.post("/api/llm/test", headers={"Origin": "https://external.test"})
        self.assertEqual(denied.status_code, 403)
        with patch.object(llm, "RATE_PER_MINUTE", 0):
            self.assertEqual((await self.client.post("/api/llm/test")).status_code, 400)
        llm.save_config(api_key=None)
        self.assertEqual((await self.client.post("/api/llm/test")).status_code, 400)
        llm.save_config(base_url="https://unlisted.test/v1", api_key="dummy-secret")
        self.assertEqual((await self.client.post("/api/llm/test")).status_code, 400)
        self.assertFalse(self.requests)

    async def test_duplicate_tests_and_changed_config_during_check(self):
        entered = asyncio.Event()
        release = asyncio.Event()

        async def delayed_reply(*args, **kwargs):
            entered.set()
            await release.wait()
            return "OK"

        with patch.object(llm, "_request_text", side_effect=delayed_reply) as check:
            first = asyncio.create_task(self.client.post("/api/llm/test"))
            await asyncio.wait_for(entered.wait(), timeout=2)
            self.assertTrue((await self.client.get("/api/llm/config")).json()["testing"])
            second = await self.client.post("/api/llm/test")
            self.assertEqual(second.status_code, 409)
            llm.save_config(model="second")
            release.set()
            self.assertEqual((await first).status_code, 409)
            check.assert_called_once()
            self.assertFalse((await self.client.get("/api/llm/config")).json()["testing"])
        self.assertIsNone(llm.public_status()["last_test"])
