"""分乐器按需生成的编排逻辑 —— 这次重构的核心。

设计（对应重构计划 M1 §1.4）：
  - 项目里第一件"已经有 take"的乐器：用 text2music 独立生成，作为和声锚点。
  - 之后每件乐器：用 ACE-Step 原生的 lego 任务，把"除它之外、当前已生成的
    所有乐器"混音后的临时 wav 作为 src_audio_path 喂给模型——这是模型原生
    支持、在音频内容层面真正做协同生成的机制（而不是像旧代码那样，靠
    "共享文字描述"硬凑和声）。
  - "Regenerate"复用同一个函数：无论目标乐器是不是第一次生成，都只参照
    "除它之外"的其它乐器，所以换一版之后依然和其它声部合拍。
  - 每次为一件乐器生成覆盖项目全长的音轨，只使用同长度的参考音轨。
"""
from __future__ import annotations

import asyncio
import logging
import tempfile
import uuid
from pathlib import Path
from typing import Optional
from weakref import WeakValueDictionary

try:
    from .config import get_instrument_spec
    from . import meter, project as projectlib, synth
    from .audio_utils import join_meter_spans, mix_wav_files, reduce_stem_noise, wav_slice
    from .generation_backend import GenerationBackend, LocalACEStepBackend
except Exception:
    from config import get_instrument_spec
    import project as projectlib
    import meter
    import synth
    from audio_utils import join_meter_spans, mix_wav_files, reduce_stem_noise, wav_slice
    from generation_backend import GenerationBackend, LocalACEStepBackend

logger = logging.getLogger(__name__)

_ROLE_HINTS = {
    "melody": "add a clear lead melody that stands out above",
    "harmony": "add a supporting harmony line that fits underneath",
    "bass": "add a low-register foundation beneath",
    "rhythm": "add rhythmic drive that locks in with",
}

# ACE-Step 的 lego 任务会参考整段伴奏。没有“只输出目标声部”的文字约束时，
# 模型很容易把伴奏里的钢琴、鼓和另一组弦乐一起写回结果，听起来就像一条
# 浑浊的全曲音频。这里把每件乐器的目标写成稳定的英文短语，和项目里的中文
# 显示名称分开，避免中文名称影响模型对音色的判断。
_STEM_LABELS = {
    "brass": "brass",
    "woodwind": "woodwinds",
    "percussion": "orchestral percussion",
    "strings": "string section",
    "violin": "solo violin",
    "cello": "solo cello",
    "trumpet": "solo trumpet",
    "trombone": "trombone",
    "french_horn": "French horn",
    "oboe": "solo oboe",
    "flute": "solo flute",
    "clarinet": "solo clarinet",
    "timpani": "timpani",
}

_STEM_CONSTRAINTS = {
    "brass": "isolated brass stem only, acoustic brass ensemble, clear attacks",
    "woodwind": "isolated woodwind stem only, acoustic woodwinds, clear breath and articulation",
    "percussion": "isolated orchestral percussion stem only, clean rhythmic attacks",
    "strings": "isolated bowed string stem only, acoustic string ensemble, smooth section blend, no low brass or bass accompaniment",
    "violin": "isolated solo violin stem only, monophonic G4 to E6 melody, smooth sustained notes, clear intonation",
    "cello": "isolated solo cello stem only, warm acoustic bow sound, clear low-register articulation, no piano or bass accompaniment",
    "trumpet": "isolated solo trumpet stem only, acoustic trumpet tone, clean brass attacks",
    "trombone": "isolated trombone stem only, acoustic low-brass tone, clean articulation",
    "french_horn": "isolated French horn stem only, warm acoustic horn tone, controlled attacks",
    "oboe": "isolated solo oboe stem only, acoustic reed tone, clear expressive phrasing",
    "flute": "isolated solo flute stem only, acoustic breathy tone, clear melodic articulation",
    "clarinet": "isolated solo clarinet stem only, warm acoustic woodwind tone, clean legato",
    "timpani": "isolated timpani stem only, acoustic orchestral drum tone, defined rhythmic hits",
}

_STEM_EXCLUSIONS = "Purely instrumental, no other instruments. Clean, dry studio sound"

_project_locks: WeakValueDictionary[str, asyncio.Lock] = WeakValueDictionary()


def _project_lock(project_id: str) -> asyncio.Lock:
    lock = _project_locks.get(project_id)
    if lock is None:
        lock = asyncio.Lock()
        _project_locks[project_id] = lock
    return lock


def _build_prompt(project: dict, instrument: dict, others: list[dict], *,
                  start: float = 0, stop: float | None = None, time_signature: str | None = None) -> str:
    spec = get_instrument_spec(instrument["library_key"])
    library_key = instrument["library_key"]
    label = _STEM_LABELS.get(library_key, library_key.replace("_", " "))
    constraint = _STEM_CONSTRAINTS.get(
        library_key,
        f"isolated {label} stem only, clear acoustic articulation",
    )
    style = (project.get("style_description") or "cinematic instrumental").strip()
    # 只替换早期室内乐模板的默认描述，不改动用户的文字和存档。
    if style == "intimate chamber ensemble, warm and conversational, gentle dynamics":
        style = "intimate chamber music, warm flowing phrases, gentle dynamics"
    base = (
        f"{spec['prompt'].format(style=style)}. {constraint}. {_STEM_EXCLUSIONS}."
    )
    ts = time_signature or project.get("time_signature") or "4/4"
    n, unit = map(int, meter.signature(ts).split("/"))
    grouping = "+".join(map(str, meter.groups(n, unit)))
    stop = stop if stop is not None else projectlib.total_duration(project)
    base += (f" {ts} meter grouped {grouping}. Quarter note = {project.get('bpm') or 80} BPM."
             " Start on a clear downbeat at 0 seconds and accent beat one of each bar.")
    if start > 0 or stop < projectlib.total_duration(project):
        base += " Continue the same musical theme across the meter change, without a pause or fade."
    if project.get("tempo_locked"):
        base += f" Keep a strict, steady tempo at exactly {int(project.get('bpm') or 80)} BPM with no rubato."
    sections = (project.get("formation") or {}).get("sections") or []
    if sections:
        cursor = 0.0
        cues = []
        for section in sections:
            end = cursor + section["duration"]
            level = section.get("intensity", 0.5)
            dynamic = "strong" if level >= 0.68 else "soft" if level <= 0.32 else "moderate"
            shape = section.get("shape", "flat")
            if cursor < stop and end > start:
                local_start = max(start, cursor) - start
                local_end = min(stop, end) - start
                cues.append(f"{local_start:.2f}-{local_end:.2f}s {dynamic} {shape}")
            cursor = end
        base += " Dynamics timeline: " + ", ".join(cues) + "."
    extra = (instrument.get("prompt_extra") or "").strip()
    if extra:
        base += f" Additional direction: {extra}."
    if not others:
        return base
    existing_names = ", ".join(
        _STEM_LABELS.get(o["library_key"], o["library_key"].replace("_", " "))
        for o in others
    )
    role_hint = _ROLE_HINTS.get(instrument.get("role", "harmony"), _ROLE_HINTS["harmony"])
    return (
        f"{base} Use the existing {existing_names} backing audio only for timing, "
        f"harmony, and phrasing. {role_hint} the backing track while keeping the "
        f"result as the {label} stem alone, with the backing instruments excluded. "
        "Keep the same tempo, key, and time signature throughout."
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
        total = projectlib.total_duration(project)
        spans = meter.spans(project, total)
        task_type = "demo" if demo else "lego" if others else "text2music"
        common = dict(
            bpm=project["bpm"], key=project["key"], lora_path=lora_path,
            instrument_hint=instrument["library_key"],
        )
        mix_path = await asyncio.to_thread(_bounce_mix, project, others, instrument_id) if others else None
        parts = []
        prompts = []
        # ACE-Step 每次只能收一个拍号。普通情绪分界不拆分，每个换拍区间独立生成。
        # 所有区间都成功后才落盘一条完整的 take。
        with tempfile.TemporaryDirectory() as tmp:
            for start, end, ts in spans:
                prompt = _build_prompt(project, instrument, others, start=start, stop=end, time_signature=ts)
                length = round(end - start, 8)
                request_length = length
                if len(spans) > 1 and not demo and isinstance(backend, LocalACEStepBackend):
                    request_length = backend.continuous_duration(length)
                    prompt += f" Play continuously for {request_length:g} seconds with no silent outro."
                prompts.append(prompt)
                if demo:
                    clip = await asyncio.to_thread(
                        synth.synth_stem, instrument["library_key"], duration=length,
                        bpm=common["bpm"], key=common["key"], time_signature=ts,
                    )
                elif not mix_path:
                    clip = await backend.text2music(prompt=prompt, duration=request_length, time_signature=ts, **common)
                else:
                    reference = mix_path
                    if len(spans) > 1:
                        n, unit = map(int, ts.split("/"))
                        reference = await asyncio.to_thread(
                            wav_slice, mix_path, Path(tmp) / "reference.wav", start, end,
                            extend=request_length - length, bar_seconds=240 * n / (unit * project["bpm"]))
                    clip = await backend.lego(prompt=prompt, src_audio_path=str(reference),
                                              duration=request_length, time_signature=ts, **common)
                parts.append((end, clip))
        audio = await asyncio.to_thread(join_meter_spans, parts)

        current_project = projectlib.load_project(project_id)
        return projectlib.add_take(current_project, instrument_id, audio, task_type, params={
            "prompt": "\n".join(prompts),
            "duration": total,
            "time_signature": project["time_signature"],
            "meter_changes": project.get("meter_changes", []),
            "src_audio_path": str(mix_path) if mix_path else None,
            "referenced_instruments": [o["id"] for o in others],
            **{k: v for k, v in common.items() if k != "instrument_hint"},
        })


async def set_noise_reduction(project_id: str, instrument_id: str, take_id: str, enabled: bool) -> dict:
    """同一版首次开启时在本机生成副本。切回原音或再次开启均不重新生成。"""
    def selected():
        project = projectlib.load_project(project_id)
        inst = projectlib.get_instrument(project, instrument_id)
        take = next((t for t in inst["takes"] if t["take_id"] == take_id), None)
        if not take or inst["current_take_id"] != take_id:
            raise ValueError("当前音轨已更换，请刷新后再试。")
        if take.get("task_type_used") not in ("text2music", "lego", "repaint"):
            raise ValueError("降噪仅用于模型生成的音轨。")
        return project, inst, take

    # 降噪不必等待其他声部的模型队列，只串行化同一件乐器的切换操作。
    async with _project_lock(f"{project_id}:noise:{instrument_id}"):
        project, inst, take = selected()
        folder = projectlib.takes_dir(project_id, instrument_id)
        original = folder / take["audio_file"]
        clean = folder / projectlib.playback_file({**take, "noise_reduced": True})
        if not original.is_file():
            raise FileNotFoundError("找不到原音轨。")
        if enabled and not clean.is_file():
            # 不把尚未写完的文件交给播放器。处理时允许用户编辑项目或更换音轨。
            with tempfile.TemporaryDirectory(dir=folder) as tmp:
                result = Path(tmp) / clean.name
                await asyncio.to_thread(reduce_stem_noise, original, result, inst["library_key"])
                project, inst, take = selected()
                result.replace(clean)
        if bool(take.get("noise_reduced")) != enabled:
            take["noise_reduced"] = enabled
            projectlib.save_project(project)
        return project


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

        inst = projectlib.get_instrument(project, instrument_id)
        original = next(t for t in inst["takes"] if t["take_id"] == inst["current_take_id"])
        settings = original.get("params") or {}
        if not meter.matches(project, settings):
            raise ValueError("音轨的拍号或速度已改变，请恢复原设置或重新生成整轨。")
        total = projectlib.total_duration(project)
        plan = ", ".join(f"{a:g}-{b:g}s {ts}" for a, b, ts in meter.spans(project, total))
        label = _STEM_LABELS.get(inst["library_key"], inst["library_key"].replace("_", " "))
        audio = await backend.repaint(
            src_audio_path=str(src), prompt=f"Isolated {label} instrumental stem. {prompt}. Preserve {project['bpm']} BPM and meters: {plan}.",
            start_time=start_time, end_time=end_time, lora_path=lora_path,
        )
        current_project = projectlib.load_project(project_id)
        return projectlib.add_take(current_project, instrument_id, audio, "repaint", params={
            "duration": total,
            "bpm": project["bpm"], "time_signature": project["time_signature"],
            "meter_changes": project.get("meter_changes", []),
            "key": settings.get("key", project["key"]),
            "prompt": prompt, "start_time": start_time, "end_time": end_time,
            "src_audio_path": str(src),
        })
