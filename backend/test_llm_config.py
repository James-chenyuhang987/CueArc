"""Offline checks using disposable language model settings."""

import json
import os
from pathlib import Path
import stat
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from backend import llm


class LanguageModelSettingsTests(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / "settings" / "llm.json"
        self.enterContext(patch.object(llm, "LLM_CONFIG_PATH", self.path))
        llm.save_config(base_url="https://api.openai.com/v1", model="demo", api_key="example-one")

    def test_empty_key_may_only_reuse_the_same_service(self):
        llm.save_config(base_url="https://API.OPENAI.COM:443/v1/", model="second", api_key=" ")
        self.assertEqual(llm.load_config()["api_key"], "example-one")
        self.assertTrue(llm.public_status()["ready"])
        llm.save_config(base_url="https://api.deepseek.com/v1", api_key="")
        self.assertFalse(llm.public_status()["ready"])
        self.assertFalse(llm.public_status()["has_key"])
        with self.assertRaises(llm.LLMError):
            llm._prepare_call()

    def test_scheme_or_port_change_also_needs_a_new_key(self):
        for url in ("http://127.0.0.1:8081/v1", "https://127.0.0.1:8080/v1"):
            llm.save_config(base_url="http://127.0.0.1:8080/v1", api_key="demo")
            llm.save_config(base_url=url)
            self.assertFalse(llm.public_status()["has_key"])

    def test_replacement_and_explicit_clear(self):
        llm.save_config(base_url="https://truemaas.com/v1", api_key="example-two")
        self.assertTrue(llm.public_status()["ready"])
        self.assertEqual(llm.load_config()["api_key"], "example-two")
        self.assertNotIn("example-two", json.dumps(llm.public_status()))
        llm.save_config(api_key=None)
        self.assertFalse(llm.public_status()["has_key"])

    def test_malformed_service_addresses_are_not_ready(self):
        for url in ("https://api.openai.com:bad/v1", "https://api.openai.com:70000/v1",
                    "https://api.openai.com:0/v1", "https://user@api.openai.com/v1",
                    "api.openai.com/v1", "https://[invalid"):
            with self.subTest(url=url):
                self.assertFalse(llm._check_host(url)[0])

    def test_malformed_config_values_do_not_break_settings(self):
        for value in ([], None, {"api_key": {}, "base_url": 1, "extra_allowed_hosts": [None]}):
            self.path.write_text(json.dumps(value), encoding="utf-8")
            self.assertFalse(llm.public_status()["ready"])
            self.assertFalse(llm.public_status()["has_key"])

    def test_failed_replace_keeps_previous_config_and_no_temporary_files(self):
        previous = self.path.read_bytes()
        if os.name == "posix":
            self.assertEqual(stat.S_IMODE(self.path.stat().st_mode), 0o600)
        with patch.object(llm.os, "replace", side_effect=OSError("unavailable")):
            with self.assertRaises(OSError):
                llm.save_config(model="replacement")
        self.assertEqual(self.path.read_bytes(), previous)
        self.assertEqual(list(self.path.parent.iterdir()), [self.path])
