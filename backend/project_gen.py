"""分乐器按需生成的编排逻辑 —— 这次重构的核心。

设计（对应重构计划 M1 §1.4）：
  - 项目里第一件"已经有 take"的乐器：用 text2music 独立生成，作为和声锚点。
  - 之后每件乐器：用 ACE-Step 原生的 lego 任务，把"除它之外、当前已生成的
    所有乐器"混音后的临时 wav 作为 src_audio_path 喂给模型——这是模型原生
    支持、在音频内容层面真正做协同生成的机制（而不是像旧代码那样，靠
    "共享文字描述"硬凑和声）。
  - "Regenerate"复用同一个函数：无论目标乐器是不是第一次生成，都只参照
    "除它之外"的其它乐器，所以换一版之后依然和其它声部合拍。
  - 每次调用只生成 project.segment_duration 这一小段单乐器音频，不是整首
    曲子——这既是"点一次生成一段"的直接实现，也把每次调用的显存峰值摊薄。
"""
from __future__ import annotations

import asyncio
import logging
import uuid
from pathlib import Path
from typing import Optional
from weakref import WeakValueDictionary

try:
    from .config import get_instrument_spec
    from . import project as projectlib, synth
    from .audio_utils import mix_wav_files
    from .generation_backend import GenerationBackend
except Exception:
    from config import get_instrument_spec
    import project as projectlib
    import synth
    from audio_utils import mix_wav_files
    from generation_backend import GenerationBackend

logger = logging.getLogger(__name__)

_ROLE_HINTS = {
    "melody": "add a clear lead melody that stands out above",
    "harmony": "add a supporting harmony line that fits underneath",
    "bass": "add a low-register foundation beneath",
    "rhythm": "add rhythmic drive that locks in with",
}

_project_locks: WeakValueDictionary[str, asyncio.Lock] = WeakValueDictionary()


def _project_lock(project_id: str) -> asyncio.Lock:
    lock = _project_locks.get(project_id)
    if lock is None:
        lock = asyncio.Lock()
        _project_locks[project_id] = lock
    return lock


def _build_prompt(project: dict, instrument: dict, others: list[dict]) -> str:
    spec = get_instrument_spec(instrument["library_key"])
    base = spec["prompt"].format(style=project["style_description"])
    if not others:
        return base
    existing_names = "、".join(o["display_name"] for o in others)
    role_hint = _ROLE_HINTS.get(instrument.get("role", "harmony"), _ROLE_HINTS["harmony"])
    return (
        f"{base}. On top of the existing {existing_names}, {role_hint} them, "
        f"same tempo and key throughout."
    )


def _bounce_mix(project: dict, others: list[dict], for_instrument_id: str) -> Path:
    """把 others 当前生效的 take 混音落地，作为 lego 的 src_audio_path。"""
    paths = [projectlib.current_take_path(project, o["id"]) for o in others]
    paths = [p for p in paths if p is not None]
    out_dir = projectlib.project_dir(project["project_id"]) / "mixes"
    out_path = out_dir / f"{for_instrument_id}_{uuid.uuid4().hex[:8]}.wav"
    return mix_wav_files(paths, out_path)


async def generate_instrument(project: dict, instrument_id: str, backend: GenerationBackend,
                               lora_path: Optional[str] = None, *, demo: bool = False) -> dict:
    """为某个乐器新增一版 take。同一函数服务于"首次生成"和"regenerate"：
    永远只参照除它自己之外、当前已生成的其它乐器。"""
    project_id = project["project_id"]
    async with _project_lock(project_id):
        # 前一件乐器落盘后再选参考音轨。同一项目的多个生成或重绘请求共用此锁。
        project = projectlib.load_project(project_id)
        instrument = projectlib.get_instrument(project, instrument_id)
        others = [] if demo else projectlib.other_instruments_with_takes(
            project, exclude_instrument_id=instrument_id,
        )
        prompt = _build_prompt(project, instrument, others)

        common = dict(
            bpm=project["bpm"], key=project["key"], time_signature=project["time_signature"],
            duration=projectlib.total_duration(project), lora_path=lora_path,
            instrument_hint=instrument["library_key"],
        )

        if demo:
            # 仅响应明确的演示请求，不向音乐服务提交提示词或参考音轨。
            audio = await asyncio.to_thread(
                synth.synth_stem, instrument["library_key"], duration=common["duration"],
                bpm=common["bpm"], key=common["key"],
            )
            task_type = "demo"
            src_ref = None
        elif not others:
            audio = await backend.text2music(prompt=prompt, **common)
            task_type = "text2music"
            src_ref = None
        else:
            # 多轨混音涉及磁盘读取和重采样，放在线程中保持指挥 WebSocket 通畅。
            mix_path = await asyncio.to_thread(_bounce_mix, project, others, instrument_id)
            audio = await backend.lego(prompt=prompt, src_audio_path=str(mix_path), **common)
            task_type = "lego"
            src_ref = str(mix_path)

        current_project = projectlib.load_project(project_id)
        return projectlib.add_take(current_project, instrument_id, audio, task_type, params={
            "prompt": prompt,
            "src_audio_path": src_ref,
            "referenced_instruments": [o["id"] for o in others],
            **{k: v for k, v in common.items() if k != "instrument_hint"},
        })


async def repaint_instrument(project: dict, instrument_id: str, backend: GenerationBackend,
                              prompt: str, start_time: float, end_time: float,
                              lora_path: Optional[str] = None) -> dict:
    """对该乐器当前 take 的指定区间做局部重绘，命名/行为对齐 ACE-Step 自己的
    repaint 术语。"""
    project_id = project["project_id"]
    async with _project_lock(project_id):
        project = projectlib.load_project(project_id)
        src = projectlib.current_take_path(project, instrument_id)
        if src is None:
            raise ValueError("该乐器还没有任何已生成的 take，无法 repaint")

        audio = await backend.repaint(
            src_audio_path=str(src), prompt=prompt,
            start_time=start_time, end_time=end_time, lora_path=lora_path,
        )
        current_project = projectlib.load_project(project_id)
        return projectlib.add_take(current_project, instrument_id, audio, "repaint", params={
            "prompt": prompt, "start_time": start_time, "end_time": end_time,
            "src_audio_path": str(src),
        })
