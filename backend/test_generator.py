"""ACE-Step 1.5 队列响应与 CueArc 音轨格式的回归测试。"""
import asyncio
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import wave
import zipfile

import httpx
import numpy as np
import soundfile as sf

from backend import generator, project, project_gen
from backend.audio_utils import mix_wav_files
from backend.generation_backend import LocalACEStepBackend, backend_capabilities


class ProjectGenerationTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.enterContext(patch.object(project, "PROJECTS_DIR", Path(tmp.name)))
        self.project = project.create_project("室内乐二重奏")
        self.flute_id = project.add_instrument(self.project, "flute")["id"]
        self.cello_id = project.add_instrument(self.project, "cello")["id"]
        audio = io.BytesIO()
        sf.write(audio, np.full(8000, 0.25), 8000, format="WAV")
        self.audio = audio.getvalue()

    async def test_parallel_generation_uses_completed_take_as_reference(self):
        started = asyncio.Event()
        release_first = asyncio.Event()
        audio = self.audio

        class Backend:
            async def text2music(self, **kwargs):
                started.set()
                await release_first.wait()
                return audio

            async def lego(self, *, src_audio_path, **kwargs):
                self.reference = Path(src_audio_path)
                return audio

        backend = Backend()
        first = asyncio.create_task(project_gen.generate_instrument(self.project, self.flute_id, backend))
        await asyncio.wait_for(started.wait(), timeout=2)
        second = asyncio.create_task(project_gen.generate_instrument(self.project, self.cello_id, backend))
        await asyncio.sleep(0)
        release_first.set()
        first_take, second_take = await asyncio.wait_for(asyncio.gather(first, second), timeout=2)
        self.assertEqual(first_take["task_type_used"], "text2music")
        self.assertEqual(second_take["task_type_used"], "lego")
        self.assertEqual(second_take["params"]["referenced_instruments"], [self.flute_id])
        self.assertTrue(backend.reference.is_file())

    async def test_generated_prompt_explicitly_isolates_target_stem(self):
        captured = {}
        audio = self.audio

        class Backend:
            async def text2music(self, **kwargs):
                captured.update(kwargs)
                return audio

        cello = project.add_instrument(
            self.project, "cello", prompt_extra="long, warm notes",
        )
        await project_gen.generate_instrument(self.project, cello["id"], Backend())
        prompt = captured["prompt"]
        self.assertIn("isolated solo cello stem only", prompt)
        self.assertIn("no other instruments", prompt)
        self.assertIn("Additional direction: long, warm notes", prompt)

    def test_violin_stem_keeps_articulation_and_style_out_of_the_lyrics(self):
        violin = project.add_instrument(self.project, "violin", prompt_extra="light détaché")
        old = "intimate chamber ensemble, warm and conversational, gentle dynamics"
        self.project["style_description"] = old
        prompt = project_gen._build_prompt(self.project, violin, [])
        self.assertIn("unaccompanied acoustic violin", prompt)
        self.assertIn("Purely instrumental", prompt)
        self.assertIn("light détaché", prompt)
        self.assertNotIn("conversational", prompt)
        self.assertNotIn("rosin", prompt)
        self.assertEqual(self.project["style_description"], old)
        self.project["style_description"] = "my conversational motif"
        self.assertIn("my conversational motif", project_gen._build_prompt(self.project, violin, []))

    async def test_locked_tempo_is_written_into_stem_prompt(self):
        self.project["tempo_locked"] = True
        self.project["bpm"] = 104
        project.save_project(self.project)
        captured = {}
        audio = self.audio

        class Backend:
            async def text2music(self, **kwargs):
                captured.update(kwargs)
                return audio

        await project_gen.generate_instrument(self.project, self.flute_id, Backend())
        self.assertIn("exactly 104 BPM", captured["prompt"])

    def test_duration_preset_and_tempo_lock_are_persisted(self):
        created = project.create_project("长乐曲", segment_duration=180,
                                         duration_mode="long", tempo_locked=True)
        loaded = project.load_project(created["project_id"])
        self.assertEqual(loaded["duration_mode"], "long")
        self.assertTrue(loaded["tempo_locked"])
        self.assertEqual(loaded["segment_duration"], 180.0)

    async def test_failed_repaint_keeps_current_take_when_fallback_is_enabled(self):
        take = project.add_take(self.project, self.flute_id, self.audio, "text2music", {})

        def handle(request):
            if request.url.path == "/health":
                return httpx.Response(200, json={"data": {
                    "service": "ACE-Step API", "status": "ok", "models_initialized": True,
                }})
            return httpx.Response(200, json={"code": 500, "error": "model unavailable"})

        client = httpx.AsyncClient(transport=httpx.MockTransport(handle))
        with patch.object(generator.httpx, "AsyncClient", return_value=client):
            backend = LocalACEStepBackend("http://ace.local")
        self.addAsyncCleanup(backend.close)

        with patch.object(generator, "ALLOW_SYNTH_FALLBACK", True):
            with self.assertRaisesRegex(RuntimeError, "model unavailable"):
                await project_gen.repaint_instrument(
                    self.project, self.flute_id, backend, "轻一点", 0, 0.5,
                )

        updated = project.load_project(self.project["project_id"])
        instrument = project.get_instrument(updated, self.flute_id)
        self.assertEqual(instrument["current_take_id"], take["take_id"])
        self.assertEqual(instrument["takes"], [take])
        self.assertEqual(project.current_take_path(updated, self.flute_id).read_bytes(), self.audio)

    async def test_model_error_does_not_replace_take_with_demo(self):
        take = project.add_take(self.project, self.flute_id, self.audio, "text2music", {})
        backend = LocalACEStepBackend("http://ace.local")
        self.addAsyncCleanup(backend.close)
        with (patch.object(backend, "health", return_value=True),
              patch.object(generator.ACEStepGenerator, "submit", side_effect=RuntimeError("model failed")),
              patch.object(generator, "ALLOW_SYNTH_FALLBACK", True),
              patch.object(generator.synth, "synth_stem") as synth):
            with self.assertRaisesRegex(RuntimeError, "model failed"):
                await project_gen.generate_instrument(self.project, self.flute_id, backend)
            synth.assert_not_called()
        updated = project.load_project(self.project["project_id"])
        self.assertEqual(project.get_instrument(updated, self.flute_id)["takes"], [take])

    async def test_unready_service_never_receives_reference_audio(self):
        project.add_take(self.project, self.flute_id, self.audio, "text2music", {})
        backend = LocalACEStepBackend("http://ace.local")
        self.addAsyncCleanup(backend.close)
        with (patch.object(backend, "health", return_value=False),
              patch.object(generator.ACEStepGenerator, "submit") as submit):
            with self.assertRaisesRegex(RuntimeError, "尚未就绪"):
                await project_gen.generate_instrument(self.project, self.cello_id, backend)
            submit.assert_not_called()

    async def test_explicit_demo_requires_permission_and_does_not_use_model(self):
        from backend import app
        path = f"/api/projects/{self.project['project_id']}/instruments/{self.flute_id}/generate"
        transport = httpx.ASGITransport(app=app.app)
        async with httpx.AsyncClient(transport=transport, base_url="http://127.0.0.1") as client:
            with (patch.object(app, "GENERATION_BACKEND", "local"),
                  patch.object(generator.synth, "synth_stem", return_value=self.audio) as synth,
                  patch.object(generator.ACEStepGenerator, "submit") as submit):
                with patch.object(app, "ALLOW_SYNTH_FALLBACK", False):
                    r = await client.post(path, json={"demo": True})
                    self.assertEqual(r.status_code, 409)
                    synth.assert_not_called()
                with patch.object(app, "ALLOW_SYNTH_FALLBACK", True):
                    r = await client.post(path, json={"demo": True})
                    r.raise_for_status()
                    self.assertEqual(r.json()["task_type_used"], "demo")
                    synth.assert_called_once()
                submit.assert_not_called()

    async def test_canceled_generation_releases_project_queue(self):
        started = asyncio.Event()
        audio = self.audio

        class Backend:
            async def text2music(self, *, instrument_hint, **kwargs):
                if instrument_hint == "flute":
                    started.set()
                    await asyncio.Future()
                return audio

        backend = Backend()
        first = asyncio.create_task(project_gen.generate_instrument(self.project, self.flute_id, backend))
        await asyncio.wait_for(started.wait(), timeout=2)
        second = asyncio.create_task(project_gen.generate_instrument(self.project, self.cello_id, backend))
        await asyncio.sleep(0)
        first.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await first
        take = await asyncio.wait_for(second, timeout=2)
        self.assertEqual(take["task_type_used"], "text2music")

    async def test_instrument_deleted_during_inference_does_not_create_take(self):
        instrument_id = self.flute_id
        audio = self.audio
        project_id = self.project["project_id"]

        class Backend:
            async def text2music(self, **kwargs):
                latest = project.load_project(project_id)
                project.remove_instrument(latest, instrument_id)
                return audio

        with self.assertRaises(KeyError):
            await project_gen.generate_instrument(self.project, instrument_id, Backend())
        self.assertFalse(project.takes_dir(project_id, instrument_id).exists())

    async def test_export_only_contains_scores_of_remaining_takes(self):
        from backend.app import app
        from backend.score_gen import scores_dir

        project_id = self.project["project_id"]
        scores = scores_dir(project_id)
        scores.mkdir()
        for instrument_id, name in ((self.flute_id, "flute"), (self.cello_id, "cello")):
            for version in (1, 2):
                filename = f"{name}-{version}.json"
                (scores / filename).write_text("{}")
                project.add_take(self.project, instrument_id, self.audio, "score", {"score_file": filename})
        (scores / "orphan.json").write_text("{}")  # 旧版可能留下已删乐器的文件。

        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://127.0.0.1") as client:
            path = f"/api/projects/{project_id}"
            response = await client.delete(f"{path}/instruments/{self.flute_id}")
            response.raise_for_status()
            response = await client.get(f"{path}/export")
            response.raise_for_status()
        self.assertEqual({p.name for p in scores.iterdir()}, {"cello-1.json", "cello-2.json", "orphan.json"})
        with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
            names = archive.namelist()
            self.assertEqual({n for n in names if n.startswith("scores/")},
                             {"scores/cello-1.json", "scores/cello-2.json"})
            audio_files = [n for n in names if n.endswith(".wav")]
            self.assertEqual(len(audio_files), 2)
            self.assertTrue(all(self.cello_id in n for n in audio_files))


class ReferenceMixTests(unittest.TestCase):
    def test_legacy_and_acestep_takes_keep_their_timing(self):
        with tempfile.TemporaryDirectory() as tmp:
            old = Path(tmp) / "old.wav"
            new = Path(tmp) / "new.wav"
            # 两条音轨各有一秒，都在最后四分之一秒开始发声。
            for path, rate in ((old, 22050), (new, 48000)):
                samples = np.zeros(rate)
                samples[round(rate * 0.75):] = 0.25
                sf.write(path, samples, rate)
            mix_path = mix_wav_files([old, new], Path(tmp) / "mix.wav")
            mix, rate = sf.read(mix_path)
            self.assertEqual((len(mix), rate), (48000, 48000))
            self.assertEqual(mix[:35000].max(), 0)
            self.assertAlmostEqual(mix[37000], 0.9, places=4)


class ACEStepTests(unittest.IsolatedAsyncioTestCase):
    async def setup_server(self, handler):
        client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
        with patch.object(generator.httpx, "AsyncClient", return_value=client):
            self.gen = generator.ACEStepGenerator("http://ace.local")
        self.addAsyncCleanup(self.gen.close)

    async def test_turbo_detected_after_install_and_manual_steps_preserved(self):
        received = []

        def handle(request):
            if request.url.path == "/health":
                return httpx.Response(200, json={"data": {
                    "service": "ACE-Step API", "status": "ok", "models_initialized": True,
                    "loaded_model": "acestep-v15-turbo",
                }})
            received.append(json.loads(request.content)["inference_steps"])
            return httpx.Response(200, json={"data": {"task_id": "sample"}})

        await self.setup_server(handle)
        with patch.dict(generator.os.environ, {"ACESTEP_INFERENCE_STEPS": ""}):
            self.assertTrue(await self.gen.ping())
            await self.gen.submit("text2music")
            await self.gen.submit("text2music", inference_steps=12)
        self.assertEqual(received, [8, 12])

    async def test_take_from_native_queue(self):
        audio = io.BytesIO()
        sf.write(audio, np.full((80000, 2), 0.25), 8000, format="WAV", subtype="FLOAT")

        def handle(request):
            if request.url.path == "/release_task":
                payload = json.loads(request.content)
                self.assertEqual(payload["time_signature"], "3")
                self.assertEqual(payload["audio_duration"], 10)
                self.assertEqual(payload["batch_size"], 1)
                self.assertEqual(payload["thinking"], generator.ACESTEP_USE_LM)
                self.assertEqual(payload["lyrics"], "[Instrumental]")
                self.assertEqual(payload["vocal_language"], "unknown")
                self.assertFalse(payload["use_cot_caption"])
                self.assertFalse(payload["use_cot_language"])
                self.assertNotIn("src_audio", payload)
                self.assertNotIn("reference_audio", payload)
                return httpx.Response(200, json={"data": {"task_id": "new-take"}})
            if request.url.path == "/query_result":
                self.assertEqual(json.loads(request.content)["task_id_list"], ["new-take"])
                result = json.dumps([{"file": "/v1/audio?path=sample.wav"}])
                return httpx.Response(200, json={"data": [{"status": 1, "result": result}]})
            self.assertEqual(request.url.path, "/v1/audio")
            self.assertEqual(request.url.params["path"], "sample.wav")
            return httpx.Response(200, content=audio.getvalue())

        await self.setup_server(handle)
        with patch.object(generator, "ALLOW_SYNTH_FALLBACK", False):
            data = await self.gen.run("text2music", instrument_hint="violin", duration=4.5, time_signature="3/4")
        with wave.open(io.BytesIO(data), "rb") as wav:
            self.assertEqual(wav.getnframes(), 36000)
            self.assertEqual((wav.getsampwidth(), wav.getnchannels(), wav.getframerate()),
                             (2, 2, 8000))
            self.assertEqual(wav.readframes(1), b"\x00\x20" * 2)

    async def test_upload_lego_reference_and_propagate_model_error(self):
        with tempfile.TemporaryDirectory() as tmp:
            src = Path(tmp) / "mix.wav"
            src.write_bytes(b"waveform for upload")

            def handle(request):
                if request.url.path == "/release_task":
                    self.assertIn("multipart/form-data", request.headers["content-type"])
                    self.assertIn(b'name="src_audio"; filename="mix.wav"', request.content)
                    self.assertIn(src.read_bytes(), request.content)
                    self.assertNotIn(str(src).encode(), request.content)
                    self.assertIn(b'name="track_name"\r\n\r\nwoodwinds', request.content)
                    self.assertIn(
                        b'name="instruction"\r\n\r\nGenerate the woodwinds track based on the audio context:',
                        request.content,
                    )
                    self.assertIn(b'name="lyrics"\r\n\r\n[Instrumental]\r\n--', request.content)
                    self.assertIn(b'name="vocal_language"\r\n\r\nunknown\r\n--', request.content)
                    self.assertIn(b'name="use_cot_caption"\r\n\r\nfalse\r\n--', request.content)
                    return httpx.Response(200, json={"data": {"task_id": "lego"}})
                result = json.dumps([{"status": 2, "error": "model unavailable"}])
                return httpx.Response(200, json={"data": [{"status": 2, "result": result}]})

            await self.setup_server(handle)
            with patch.object(generator, "ALLOW_SYNTH_FALLBACK", False):
                with self.assertRaisesRegex(RuntimeError, "model unavailable"):
                    await self.gen.generate_with_reference("Solo flute", str(src), instrument_hint="flute")

    async def test_all_stems_and_repaint_use_single_instrumental_marker(self):
        from backend.config import INSTRUMENT_LIBRARY
        payloads = []

        def handle(request):
            payloads.append(json.loads(request.content))
            return httpx.Response(200, json={"error": "stop after submit"})

        await self.setup_server(handle)
        with patch.object(generator, "ACESTEP_USE_LM", True):
            for instrument in INSTRUMENT_LIBRARY:
                with self.assertRaisesRegex(RuntimeError, "stop after submit"):
                    await self.gen.run("text2music", instrument_hint=instrument, allow_fallback=False)
            with self.assertRaisesRegex(RuntimeError, "stop after submit"):
                await self.gen.run("repaint")
        for body in payloads:
            self.assertEqual(body["lyrics"], "[Instrumental]")
            self.assertEqual(body["vocal_language"], "unknown")
            self.assertIn("speech", body["lm_negative_prompt"])
            self.assertFalse(body["use_cot_caption"])
            self.assertTrue(body["thinking"])
        with patch.object(generator, "ACESTEP_USE_LM", False):
            with self.assertRaisesRegex(RuntimeError, "stop after submit"):
                await self.gen.submit("text2music", lyrics="")
        self.assertNotIn("lm_negative_prompt", payloads[-1])
        self.assertEqual(payloads[-1]["lyrics"], "[Instrumental]")
        self.assertFalse(payloads[-1]["thinking"])
        with self.assertRaisesRegex(RuntimeError, "stop after submit"):
            await self.gen.submit("text2music", lyrics="explicit lyrics")
        self.assertEqual(payloads[-1]["lyrics"], "explicit lyrics")
        self.assertNotIn("lm_negative_prompt", payloads[-1])

    def test_overdriven_wav_is_safely_reduced(self):
        audio = io.BytesIO()
        sf.write(audio, np.array([[-1.0], [1.0], [0.5]], dtype="float32"), 8000,
                 format="WAV", subtype="FLOAT")
        normalized = generator._project_wav(audio.getvalue(), None)
        samples, _ = sf.read(io.BytesIO(normalized), dtype="float32")
        self.assertLessEqual(float(np.max(np.abs(samples))), 0.93)

    async def test_health_requires_initialized_model(self):
        status = {"status": "ok", "service": "ACE-Step API", "models_initialized": False}
        replies = iter([httpx.Response(404), httpx.Response(200, text="welcome"),
                        httpx.Response(200, json={"data": {**status, "models_initialized": "false"}}),
                        httpx.Response(200, json={"data": status}),
                        httpx.Response(200, json={"data": {**status, "models_initialized": True}})])
        await self.setup_server(lambda request: next(replies))
        self.assertFalse(await self.gen.ping())
        self.assertFalse(await self.gen.ping())
        self.assertFalse(await self.gen.ping())
        self.assertFalse(await self.gen.ping())
        self.assertTrue(await self.gen.ping())

    async def test_api_envelope_error(self):
        await self.setup_server(lambda request: httpx.Response(
            200, json={"code": 500, "data": None, "error": "queue full"}))
        with self.assertRaisesRegex(RuntimeError, "queue full"):
            await self.gen.submit("text2music")

    async def test_unsupported_adapter_is_not_silently_ignored(self):
        await self.setup_server(lambda request: self.fail("Unexpected ACE-Step request"))
        self.assertFalse(backend_capabilities("local")["lora"])
        with patch.object(generator, "ALLOW_SYNTH_FALLBACK", True):
            with self.assertRaises(generator.UnsupportedAdapterError):
                await self.gen.generate("Clarinet", lora_path="my-adapter.safetensors")


if __name__ == "__main__":
    unittest.main()
