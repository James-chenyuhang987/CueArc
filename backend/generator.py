"""ACE-Step 1.5 原生任务队列 API 的最小客户端。

对齐的是 ACE-Step 官方文档 docs/zh/API.md 描述的真实接口：
  POST /release_task   提交任务，返回 {data: {task_id, status, queue_position}}
  POST /query_result    轮询，body={"task_id_list": [...]}，
                         data[].status 是 0(排队/运行)/1(成功)/2(失败)，
                         成功时 data[].result 是 JSON 编码的音频列表，
                         每条含 "file" 字段（形如 "/v1/audio?path=..."）
  GET  /v1/audio?path=  下载生成的音频字节
  GET  /health           健康检查

每次生成一个乐器 take。已有声部通过 multipart 上传给 ACE-Step。
"""
import asyncio
import io
import json
import logging
import time
from contextlib import ExitStack
from pathlib import Path
from typing import Optional
from urllib.parse import urlsplit

import httpx
import numpy as np
import soundfile as sf

try:
    from .config import (ACESTEP_API_URL, ACESTEP_INFERENCE_STEPS, ACESTEP_USE_LM,
                         ALLOW_SYNTH_FALLBACK, get_instrument_spec)
    from . import synth
except Exception:
    from config import (ACESTEP_API_URL, ACESTEP_INFERENCE_STEPS, ACESTEP_USE_LM,
                        ALLOW_SYNTH_FALLBACK, get_instrument_spec)
    import synth

logger = logging.getLogger(__name__)

RELEASE_TASK = "/release_task"
QUERY_RESULT = "/query_result"
AUDIO_ENDPOINT = "/v1/audio"

SUBMIT_TIMEOUT = 30.0   # 提交任务本身很快，不应该长时间挂起
MAX_TASK_WAIT = 600     # 单次任务最长轮询等待秒数
POLL_INTERVAL = 2.0

# 任务失败/排队/成功的 status 码（见 API.md）
STATUS_PENDING = 0
STATUS_SUCCEEDED = 1
STATUS_FAILED = 2

TASK_TEXT2MUSIC = "text2music"
TASK_COVER = "cover"
TASK_REPAINT = "repaint"
TASK_LEGO = "lego"
TASK_EXTRACT = "extract"
TASK_COMPLETE = "complete"

_INSTRUMENT_LYRIC_TAGS = {
    "strings": "String Ensemble",
    "violin": "Violin Solo",
    "cello": "Cello Solo",
    "brass": "Brass Ensemble",
    "woodwind": "Woodwind Ensemble",
    "trumpet": "Trumpet Solo",
    "trombone": "Trombone Solo",
    "french_horn": "French Horn Solo",
    "oboe": "Oboe Solo",
    "flute": "Flute Solo",
    "clarinet": "Clarinet Solo",
    "timpani": "Timpani",
    "percussion": "Orchestral Percussion",
}


def _project_wav(data: bytes, duration: Optional[float]) -> bytes:
    """保留采样率和声道，转为 CueArc 混音器可读的 PCM16，并按项目时长裁剪。

    ACE-Step 偶尔会返回接近满幅的峰值。逐轨播放时这类文件会在浏览器合奏或
    指挥调大力度时产生刺耳削波，所以只在峰值超过 0.98 时轻微留出 0.92 的
    余量，正常文件的动态范围保持不变。
    """
    with sf.SoundFile(io.BytesIO(data)) as src:
        if not src.frames or src.format not in ("WAV", "WAVEX"):
            raise ValueError("ACE-Step 没有返回有效的 WAV 音轨")
        frames = src.frames if duration is None else min(src.frames, round(src.samplerate * duration))
        if frames == src.frames and src.subtype == "PCM_16" and src.format == "WAV":
            samples = src.read(frames, dtype="float32")
            peak = float(np.max(np.abs(samples))) if samples.size else 0.0
            if peak <= 0.98:
                return data
            samples *= 0.92 / peak
        else:
            samples = src.read(frames, dtype="float32")
            peak = float(np.max(np.abs(samples))) if samples.size else 0.0
            if peak > 0.98:
                samples *= 0.92 / peak
        out = io.BytesIO()
        sf.write(out, samples, src.samplerate,
                 format="WAV", subtype="PCM_16")
        return out.getvalue()


class UnsupportedAdapterError(ValueError):
    pass


def validate_adapter_choice(lora_path: Optional[str]) -> None:
    """ACE-Step 1.5 队列不支持为单个任务加载自定义权重。"""
    choice = (lora_path or "").strip().lower()
    if choice not in ("", "none", "no-model", "no_model", "raw", "default"):
        raise UnsupportedAdapterError("当前生成后端不支持按任务加载 LoKr / LoRA。请选择原始模型。")


class ACEStepGenerator:
    """ACE-Step 原生任务队列 API 的薄封装：submit -> poll -> download。"""

    def __init__(self, api_url: Optional[str] = None):
        self.api_url = (api_url or ACESTEP_API_URL).rstrip("/")
        # 本机音乐与参考音轨不经系统的 HTTP 代理。
        try:
            local = urlsplit(self.api_url).hostname in {"127.0.0.1", "localhost", "::1"}
        except ValueError:
            local = False
        self.client = httpx.AsyncClient(timeout=SUBMIT_TIMEOUT, trust_env=not local)

    async def _post(self, endpoint: str, **request) -> dict:
        resp = await self.client.post(f"{self.api_url}{endpoint}", **request)
        resp.raise_for_status()
        result = resp.json()
        if result.get("code", 200) != 200 or result.get("error"):
            raise RuntimeError(f"ACE-Step {endpoint}: {result.get('error') or result.get('code')}")
        return result

    async def _get_audio_bytes(self, file_ref: str) -> bytes:
        """下载生成的音频。file_ref 既可能是纯路径，也可能是
        query_result 里返回的完整 "/v1/audio?path=..." 引用。"""
        if file_ref.startswith("http://") or file_ref.startswith("https://"):
            resp = await self.client.get(file_ref, timeout=60.0)
        elif file_ref.startswith(AUDIO_ENDPOINT):
            resp = await self.client.get(f"{self.api_url}{file_ref}", timeout=60.0)
        else:
            resp = await self.client.get(
                f"{self.api_url}{AUDIO_ENDPOINT}", params={"path": file_ref}, timeout=60.0,
            )
        resp.raise_for_status()
        return resp.content

    async def submit(self, task_type: str, *, prompt: str = "", lyrics: str = "[Instrumental]",
                      bpm: Optional[int] = None, key: Optional[str] = None,
                      time_signature: Optional[str] = None, duration: Optional[float] = None,
                      seed: int = -1, batch_size: int = 1,
                      inference_steps: int = ACESTEP_INFERENCE_STEPS, guidance_scale: float = 7.0,
                      src_audio_path: Optional[str] = None,
                      reference_audio_path: Optional[str] = None,
                      instruction: Optional[str] = None,
                      audio_cover_strength: Optional[float] = None,
                      repainting_start: Optional[float] = None,
                      repainting_end: Optional[float] = None,
                      track_name: Optional[str] = None) -> str:
        """提交一个任务，返回 task_id。"""
        payload = {
            "task_type": task_type,
            "prompt": prompt,
            "lyrics": lyrics,
            "thinking": ACESTEP_USE_LM,
            "use_cot_caption": ACESTEP_USE_LM,
            "use_cot_language": False,
            "audio_format": "wav",
            # batch_size 原生默认是 2；这里显式覆盖为 1，是最直接的显存/算力节省点。
            "batch_size": max(1, batch_size),
            "inference_steps": inference_steps,
            "guidance_scale": guidance_scale,
            "seed": seed,
            "use_random_seed": seed is None or seed < 0,
        }
        if instruction:
            payload["instruction"] = instruction
        if bpm is not None:
            payload["bpm"] = bpm
        if key is not None:
            payload["key_scale"] = key
        if time_signature is not None:
            payload["time_signature"] = time_signature.split("/", 1)[0]
        if duration is not None:
            payload["audio_duration"] = max(10, duration)
        if track_name:
            payload["track_name"] = track_name
        if audio_cover_strength is not None:
            payload["audio_cover_strength"] = audio_cover_strength
        if repainting_start is not None:
            payload["repainting_start"] = repainting_start
        if repainting_end is not None:
            payload["repainting_end"] = repainting_end
        logger.info("release_task[%s]: %s", task_type, (prompt or "")[:60])
        with ExitStack() as stack:
            uploads = {}
            for field, path in (("src_audio", src_audio_path), ("reference_audio", reference_audio_path)):
                if path:
                    audio = Path(path)
                    uploads[field] = (audio.name, stack.enter_context(audio.open("rb")), "audio/wav")
            if uploads:
                result = await self._post(RELEASE_TASK, data=payload, files=uploads)
            else:
                result = await self._post(RELEASE_TASK, json=payload)
        data = result.get("data", result) or {}
        task_id = data.get("task_id")
        if not task_id:
            raise ValueError(f"No task_id in /release_task response: {result}")
        return task_id

    async def wait_result(self, task_id: str, max_wait_sec: int = MAX_TASK_WAIT) -> dict:
        """轮询 /query_result 直到任务成功/失败，返回解析后的 result dict。"""
        start = time.monotonic()
        while True:
            elapsed = time.monotonic() - start
            if elapsed > max_wait_sec:
                raise TimeoutError(f"Task {task_id} not completed after {max_wait_sec}s")

            resp = await self._post(QUERY_RESULT, json={"task_id_list": [task_id]})
            items = resp.get("data", [])
            if items:
                item = items[0]
                status = item.get("status")
                if status == STATUS_SUCCEEDED:
                    raw = item.get("result")
                    result = json.loads(raw) if isinstance(raw, str) else raw
                    entries = result if isinstance(result, list) else [result]
                    for entry in entries:
                        if isinstance(entry, dict) and entry.get("file"):
                            return entry
                    raise ValueError(f"ACE-Step 任务 {task_id} 已完成，但没有音频文件")
                if status == STATUS_FAILED:
                    raise RuntimeError(f"Task {task_id} failed: {item.get('result')}")
                # status == STATUS_PENDING: 继续轮询
            await asyncio.sleep(POLL_INTERVAL)

    async def run(self, task_type: str, *, instrument_hint: Optional[str] = None,
                  lora_path: Optional[str] = None, allow_fallback: bool = True, **kwargs) -> bytes:
        """submit + poll + download 的组合便捷方法，返回音频字节。

        启用占位音频时，可在生成失败后回退到程序化合成。重绘失败时抛出错误，
        调用方会保留原音轨。
        """
        validate_adapter_choice(lora_path)
        try:
            if task_type in (TASK_TEXT2MUSIC, TASK_LEGO) and instrument_hint:
                tag = _INSTRUMENT_LYRIC_TAGS.get(instrument_hint)
                if tag:
                    # ACE-Step 将结构标签当作时间脚本。它比只写 Instrumental
                    # 更容易让模型保持目标声部和音区，尤其是小提琴与大提琴。
                    lyrics = str(kwargs.get("lyrics") or "").strip()
                    if not lyrics or lyrics == "[Instrumental]":
                        kwargs["lyrics"] = f"[Instrumental]\n[{tag}]"
            if task_type in (TASK_LEGO, TASK_EXTRACT) and instrument_hint:
                family = get_instrument_spec(instrument_hint).get("family", instrument_hint)
                track_name = "woodwinds" if family == "woodwind" else family
                kwargs["track_name"] = track_name
                if task_type == TASK_LEGO:
                    kwargs.setdefault(
                        "instruction",
                        f"Generate the {track_name} track based on the audio context:",
                    )
                else:
                    kwargs.setdefault(
                        "instruction", f"Extract the {track_name} track from the audio:",
                    )
            task_id = await self.submit(task_type, **kwargs)
            result = await self.wait_result(task_id)
            file_ref = result["file"]
            logger.info("Downloading audio: %s", file_ref)
            data = await self._get_audio_bytes(file_ref)
            return await asyncio.to_thread(_project_wav, data, kwargs.get("duration"))
        except Exception as e:
            if task_type == TASK_REPAINT or not allow_fallback or not ALLOW_SYNTH_FALLBACK:
                raise
            logger.warning("ACE-Step %s failed (%s), falling back to synth: %s",
                           task_type, type(e).__name__, e)
            duration = int(kwargs.get("duration") or 30)
            bpm = kwargs.get("bpm") or 80
            key = kwargs.get("key") or "D major"
            seed = kwargs.get("seed", -1)
            return synth.synth_stem(
                instrument=instrument_hint or "full",
                duration=duration, bpm=bpm, key=key, seed=seed,
            ) if instrument_hint else synth.synth_full_mix(
                duration=duration, bpm=bpm, key=key, seed=seed,
            )

    # ---- 便捷封装：与旧调用方（backend/stems.py）保持方法名兼容 ----

    async def generate(self, prompt: str, lyrics: str = "[Instrumental]",
                        duration: int = 60, bpm: int = 80,
                        key: str = "D major", seed: int = -1,
                        lora_path: Optional[str] = None,
                        instrument_hint: Optional[str] = None) -> bytes:
        """text2music：不依赖任何已有音轨的独立生成。"""
        return await self.run(
            TASK_TEXT2MUSIC, instrument_hint=instrument_hint,
            prompt=prompt, lyrics=lyrics, duration=duration, bpm=bpm, key=key,
            seed=seed, lora_path=lora_path,
        )

    async def generate_with_reference(self, prompt: str, reference_audio_path: str,
                                       duration: int = 60, bpm: int = 80,
                                       key: str = "D major", seed: int = -1,
                                       lora_path: Optional[str] = None,
                                       instrument_hint: Optional[str] = None) -> bytes:
        """在已有音轨基础上新增一个声部，使用 ACE-Step 原生的 lego 任务——
        这是真正在音频内容层面做协同生成的机制（reference_audio 参数按官方
        文档只控制音色/混音等声学层面，不控制旋律/节奏/和声，撑不起这个需求）。
        """
        return await self.run(
            TASK_LEGO, instrument_hint=instrument_hint,
            prompt=prompt, lyrics="[Instrumental]", duration=duration, bpm=bpm, key=key,
            seed=seed, lora_path=lora_path, src_audio_path=reference_audio_path,
        )

    async def repaint(self, audio_path: str, prompt: str,
                       start_time: float, end_time: float,
                       lora_path: Optional[str] = None) -> bytes:
        return await self.run(
            TASK_REPAINT, prompt=prompt, lyrics="[Instrumental]",
            src_audio_path=audio_path, repainting_start=start_time,
            repainting_end=end_time, lora_path=lora_path,
        )

    async def service_status(self) -> dict:
        try:
            resp = await self.client.get(f"{self.api_url}/health", timeout=3.0)
            resp.raise_for_status()
            body = resp.json()
            data = body.get("data") if isinstance(body, dict) else None
            if (isinstance(data, dict) and body.get("code", 200) == 200
                    and data.get("status") == "ok" and data.get("service") == "ACE-Step API"):
                return data
        except (httpx.HTTPError, httpx.InvalidURL, ValueError):
            pass
        return {}

    async def ping(self) -> bool:
        return (await self.service_status()).get("models_initialized") is True

    async def close(self):
        await self.client.aclose()
