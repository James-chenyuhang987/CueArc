"""订阅接入离线测试。只用临时配置和模拟客户端，不使用个人账号。"""
import asyncio
from collections import deque
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

import httpx

from backend import app, composer, llm, subscriptions


class SubscriptionTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        directory = self.enterContext(tempfile.TemporaryDirectory())
        self.path = Path(directory) / "llm.json"
        self.enterContext(patch.object(llm, "LLM_CONFIG_PATH", self.path))
        self.enterContext(patch.object(llm, "_calls", deque()))
        self.enterContext(patch.object(llm, "_last_probe", None))
        self.enterContext(patch.object(subscriptions, "_signed_out", set()))
        self.enterContext(patch.object(subscriptions, "executable", side_effect=lambda p: p))
        self.run_cli = self.enterContext(patch.object(subscriptions, "_run", side_effect=self.respond))
        self.client = await self.enterAsyncContext(httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app.app), base_url="http://127.0.0.1"))
        self.model_calls = []
        self.answers = deque()
        self.auth = True

    async def respond(self, exe, args, *, timeout, data=b""):
        if args == ["login"]:
            self.auth = True
            return 0, b"", b"private-login-url"
        if args[0] == "login":
            self.assertEqual(args[1], "status" if exe == "chatgpt" else "--status")
            if not self.auth:
                return 1, b"", b"Not logged in"
            return 0, b"", b"Logged in using ChatGPT\nprivate-email"
        self.model_calls.append((exe, args, data.decode()))
        answer = self.answers.popleft()
        if exe == "chatgpt":
            return 0, answer.encode(), b"private-diagnostic"
        return 0, (b'{"event":"init"}\n' + json.dumps({
            "event": "result", "result": {"status": "SUCCESS", "response": answer},
        }).encode() + b"\n"), b"private-diagnostic"

    async def save(self, provider, **fields):
        return await self.client.post("/api/llm/config", json={"provider": provider, **fields})

    async def test_legacy_api_round_trip_and_independent_models(self):
        self.path.write_text(json.dumps({"api_key": "old-secret", "base_url": "https://api.openai.com/v1",
                                         "model": "api-model"}))
        self.assertEqual(llm.public_status()["provider"], "api")
        self.answers.extend(["OK", "OK"])
        first = await self.save("chatgpt", subscription_model="gpt-example")
        self.assertTrue(first.json()["last_test"]["ok"])
        self.assertNotIn("old-secret", first.text)
        second = await self.save("gemini", subscription_model="gemini-example")
        self.assertEqual(second.json()["subscription_models"],
                         {"chatgpt": "gpt-example", "gemini": "gemini-example"})
        self.assertEqual(len(self.model_calls), 2)
        self.assertNotIn("old-secret", str(self.model_calls))
        self.assertNotIn("api-model", str(self.model_calls))
        self.assertNotIn("private", str(second.json()))
        self.assertTrue(composer.composer_status()["llm_ready"])
        self.assertFalse((await self.save("builtin")).json()["ready"])
        with self.assertRaises(llm.LLMError):
            await llm.chat_text([])
        self.assertTrue((await self.save("api")).json()["ready"])
        self.assertEqual(llm.load_config()["api_key"], "old-secret")
        self.assertEqual(llm.load_config()["model"], "api-model")

    async def test_chat_uses_only_stdin_and_never_sends_old_configuration_history(self):
        self.answers.extend(["OK", "下拍"])
        saved = (await self.save("chatgpt")).json()
        self.assertTrue(saved["ready"])
        self.assertFalse(saved["has_key"])
        self.assertIn("Reply only with OK.", self.model_calls[0][2])
        self.assertNotIn("CueArc 使用指南", self.model_calls[0][2])
        args = {"json": {"messages": [{"role": "user", "content": "第一拍？"}]},
                "headers": {"X-CueArc-Config": saved["revision"]}}
        result = await self.client.post("/api/agent/chat", **args)
        self.assertEqual(result.json(), {"reply": "下拍"})
        _, command, data = self.model_calls[1]
        self.assertNotIn("第一拍", str(command))
        self.assertIn("第一拍", data)
        self.assertIn("--ephemeral", command)
        self.assertIn("--ignore-user-config", command)
        self.assertIn("read-only", command)
        self.assertIn('forced_login_method="chatgpt"', command)
        self.assertEqual(command[-1], "-")
        await self.save("builtin")
        self.assertEqual((await self.client.post("/api/agent/chat", **args)).status_code, 409)
        self.assertEqual(len(self.model_calls), 2)

    async def test_gemini_stream_and_json_repair(self):
        self.answers.extend(["OK", "[]", '```json\n{"parts": []}\n```'])
        self.assertTrue((await self.save("gemini")).json()["ready"])
        self.assertEqual(await llm.chat_json("谱面", "写一段"), {"parts": []})
        _, args, data = self.model_calls[-1]
        self.assertIn("gemini-helium-high", args)
        self.assertNotIn("写一段", str(args))
        event = json.loads(data)
        self.assertEqual(event["event"], "user")
        self.assertIn("写一段", event["message"]["content"])
        self.assertIn("JSON 对象", event["message"]["content"])
        self.assertIn("command(*)", json.loads(args[args.index("--settings") + 1])["permissions"]["deny"])
        self.assertEqual(len(llm._calls), 3)

    async def test_login_status_only_and_browser_flow(self):
        self.auth = False
        for provider in subscriptions.CLIENTS:
            self.auth = False
            url = f"/api/llm/subscriptions/{provider}"
            self.assertFalse((await self.client.get(url)).json()["signed_in"])
            denied = await self.client.post(url + "/login", headers={"Origin": "https://other.test"})
            self.assertEqual(denied.status_code, 403)
            self.assertFalse(self.auth)
            signed = await self.client.post(url + "/login")
            self.assertTrue(signed.json()["signed_in"])
            self.assertNotIn("private", signed.text)
        self.assertFalse(self.path.exists())
        self.assertFalse(self.model_calls)

    async def test_failed_probe_has_no_side_effects_or_fallback(self):
        llm.save_config(api_key="old-secret", base_url="https://api.openai.com/v1", model="api-model")
        previous = self.path.read_bytes()
        self.answers.append("private-unexpected-answer")
        result = await self.save("gemini")
        self.assertEqual(result.status_code, 400)
        self.assertNotIn("private", result.text)
        self.auth = False
        self.assertEqual((await self.save("chatgpt")).status_code, 400)
        self.assertEqual(len(self.model_calls), 1)
        self.assertEqual(previous, self.path.read_bytes())
        self.assertIsNone(llm.public_status()["last_test"])

    async def test_api_key_login_missing_client_and_quota_errors(self):
        with patch.object(subscriptions, "_run", return_value=(0, b"", b"API key configured - private")):
            result = await self.save("chatgpt")
            self.assertIn("API 密钥", result.text)
            self.assertNotIn("private", result.text)
        with patch.object(subscriptions, "executable", return_value=None):
            self.assertIn("未找到", (await self.save("gemini")).text)
        with patch.object(subscriptions, "_run", side_effect=[
            (0, b"", b"Logged in using ChatGPT"), (1, b"", b"quota exceeded: private"),
        ]):
            result = await self.save("chatgpt")
            self.assertIn("额度", result.text)
            self.assertNotIn("private", result.text)
        self.assertFalse(self.path.exists())

    async def test_block_unknown_providers_models_stale_saves_and_rate_limits(self):
        self.assertEqual((await self.save("shell")).status_code, 422)
        for model in ("--help", "gemini-api://example", "gpt-1 --flag", "gpt-1\nfoo"):
            self.assertEqual((await self.save("gemini", subscription_model=model)).status_code, 400)
        stale = await self.client.post("/api/llm/config", json={"provider": "chatgpt"},
                                       headers={"X-CueArc-Config": "stale"})
        self.assertEqual(stale.status_code, 409)
        with patch.object(llm, "RATE_PER_MINUTE", 0):
            self.assertEqual((await self.save("chatgpt")).status_code, 400)
        self.run_cli.assert_not_called()

    async def test_concurrent_test_cannot_overwrite_another_window(self):
        entered, resume = asyncio.Event(), asyncio.Event()

        async def delayed(*args, **kwargs):
            entered.set()
            await resume.wait()
            return "OK"

        with patch.object(subscriptions, "complete", side_effect=delayed):
            pending = asyncio.create_task(self.save("gemini"))
            await asyncio.wait_for(entered.wait(), 2)
            self.assertEqual((await self.save("gemini")).status_code, 409)
            await self.save("builtin")
            resume.set()
            self.assertEqual((await pending).status_code, 400)
            self.assertEqual(llm.public_status()["provider"], "builtin")

    async def test_logout_does_not_fall_back_to_saved_api_key(self):
        llm.save_config(api_key="old-secret", base_url="https://api.openai.com/v1", model="api-model")
        self.answers.append("OK")
        await self.save("gemini")
        self.auth = False
        self.assertFalse((await self.client.get("/api/llm/config")).json()["ready"])
        self.assertFalse(composer.composer_status()["llm_ready"])
        with self.assertRaisesRegex(llm.LLMError, "登录"):
            await llm.chat_text([])
        self.assertEqual(len(self.model_calls), 1)


class ProcessTests(unittest.IsolatedAsyncioTestCase):
    async def test_subprocess_uses_empty_workspace_and_filtered_environment(self):
        script = ("import os,sys;assert not os.listdir();"
                  "assert not {'OPENAI_API_KEY','GEMINI_API_KEY','CODEX_API_KEY'}.intersection(os.environ);"
                  "sys.stdout.buffer.write(sys.stdin.buffer.read())")
        with patch.dict(os.environ, OPENAI_API_KEY="private", GEMINI_API_KEY="private", CODEX_API_KEY="private"):
            result = await subscriptions._run(sys.executable, ["-c", script], timeout=5, data=b"message")
        self.assertEqual(result, (0, b"message", b""))

    async def test_timeout_and_excess_output_are_stopped(self):
        with self.assertRaisesRegex(subscriptions.SubscriptionError, "超时"):
            await subscriptions._run(sys.executable, ["-c", "import time;time.sleep(12)"], timeout=0.1)
        with patch.object(subscriptions, "MAX_OUTPUT", 1024):
            with self.assertRaisesRegex(subscriptions.SubscriptionError, "过长"):
                await asyncio.wait_for(subscriptions._run(sys.executable,
                    ["-c", "print('a' * 2000000)"], timeout=5), 7)
