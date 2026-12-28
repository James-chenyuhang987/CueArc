"""符号乐谱模式的编排层（M7）。

和 `project_gen.py` 平行：那边是「调生成后端要一段音频」，这边是「先作曲、
再渲染成音频」。两者的出口完全相同 —— 都落在 `projectlib.add_take(...)`，
所以「生成」页、浏览页、输出页、整条摄像头指挥链路一行都不用改。

**为什么不塞进 `GenerationBackend`**：那个接口只吃 `prompt: str`，而作曲需要
蓝图、和弦表、participation、其它声部已经写了什么音。硬塞进 prompt 是假装
复用。端点按 `project["generation_mode"]` 分流，明写出来。
"""
from __future__ import annotations

import asyncio
import json
import logging
import math
from bisect import bisect_left, bisect_right
from pathlib import Path
from typing import Optional

try:
    from . import meter
    from . import composer as composerlib
    from . import midi_out
    from . import project as projectlib
    from . import render as renderlib
    from . import score as scorelib
except Exception:
    import meter
    import composer as composerlib
    import midi_out
    import project as projectlib
    import render as renderlib
    import score as scorelib

logger = logging.getLogger(__name__)

# 首次生成时用户可能连点两件乐器，两个请求会各建一份蓝图，第二份把第一份
# 覆盖掉 —— 于是先生成的那件乐器是照着一份已经不存在的和声写的。按 project
# 上锁，只让第一个进去建。
_blueprint_locks: dict[str, asyncio.Lock] = {}


def _lock_for(project_id: str) -> asyncio.Lock:
    lock = _blueprint_locks.get(project_id)
    if lock is None:
        lock = asyncio.Lock()
        _blueprint_locks[project_id] = lock
    return lock


# ---------------- 谱子的落盘 ----------------

def scores_dir(project_id: str) -> Path:
    return projectlib.project_dir(project_id) / "scores"


def score_path(project_id: str, take_id: str) -> Path:
    return scores_dir(project_id) / f"{take_id}.json"


def save_part(project_id: str, take_id: str, part: dict) -> str:
    d = scores_dir(project_id)
    d.mkdir(parents=True, exist_ok=True)
    name = f"{take_id}.json"
    (d / name).write_text(json.dumps(part, ensure_ascii=False), encoding="utf-8")
    return name


def load_part(project_id: str, take: dict) -> Optional[dict]:
    p = projectlib.take_score_path(project_id, take)
    if p is None or not p.is_file():
        return None
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as e:
        logger.warning("读不了谱子 %s：%s", p, e)
        return None


def current_parts(project: dict, exclude_instrument_id: Optional[str] = None) -> list[dict]:
    """当前生效的各声部谱子。作曲时给「参照已有声部」用，导出 MIDI 也用它。"""
    out: list[dict] = []
    for inst in project.get("instruments", []):
        if inst["id"] == exclude_instrument_id or not inst.get("current_take_id"):
            continue
        for t in inst.get("takes", []):
            if t["take_id"] == inst["current_take_id"] and meter.matches(project, t.get("params") or {}):
                part = load_part(project["project_id"], t)
                if part:
                    out.append(part)
                break
    return out


# ---------------- 蓝图 ----------------

def blueprint_is_stale(project: dict) -> bool:
    """项目的调性/速度/拍号/时长改过之后，已有蓝图就不作数了。"""
    bp = project.get("score_blueprint")
    if not bp:
        return True
    fresh = composerlib.skeleton(project)
    return any(bp.get(k) != fresh.get(k)
               for k in ("bpm", "key", "time_signature", "meter_changes", "bar_grid", "bars", "beats_per_bar", "exact_duration",
                         "sections", "style_description"))


async def ensure_blueprint(project: dict, composer: composerlib.Composer) -> dict:
    """拿到当前有效的蓝图，没有或已失效就重建。

    重建时 `revision` 自增，而各 take 里记着自己是按哪个 revision 写的 ——
    前端据此把旧声部标成「按旧蓝图写的」。**不自动重写已有声部**：哪几件要
    重生成是用户的判断，替他决定只会白烧一堆 token。
    """
    async with _lock_for(project["project_id"]):
        # 等锁期间别人可能已经建好了，重新读一次盘再判断
        fresh = projectlib.load_project(project["project_id"])
        if projectlib.total_duration(fresh) != projectlib.total_duration(project):
            raise composerlib.ComposerError("乐曲时长已修改，请按最新时长重新生成。")
        if not meter.matches(fresh, project):
            raise composerlib.ComposerError("节拍安排已修改，请重新生成。")
        if not blueprint_is_stale(fresh):
            project["score_blueprint"] = fresh["score_blueprint"]
            return fresh["score_blueprint"]

        bp = await composer.blueprint(fresh)
        latest = projectlib.load_project(project["project_id"])
        if composerlib.skeleton(latest) != composerlib.skeleton(fresh):
            raise composerlib.ComposerError("写谱期间项目构型已改变，请按最新构型重新生成。")
        previous = latest.get("score_blueprint") or {}
        if previous and not meter.matches(latest, previous):
            projectlib.remember_blueprint(latest, previous)
            project["previous_blueprints"] = latest["previous_blueprints"]
        old_rev = max(int(plan.get("revision") or 0) for plan in
                      [previous, *(latest.get("previous_blueprints") or {}).values()])
        bp["revision"] = old_rev + 1

        latest["score_blueprint"] = bp
        projectlib.save_project(latest)

        project["score_blueprint"] = bp
        return bp


# ---------------- 生成 ----------------

class ScoreConflict(RuntimeError):
    """批量补齐过程中，别的窗口已修改音轨或配置。"""


def _beat_grid(bp: dict) -> dict:
    return {"bpm": bp["bpm"], "beats_per_bar": bp["beats_per_bar"], "beat_unit": bp.get("beat_unit", 4),
            "meter_changes": bp.get("meter_changes") or [], "offset": 0.0}


async def generate_instrument_score(project: dict, instrument_id: str,
                                    composer: composerlib.Composer,
                                    renderer: renderlib.ScoreRenderer,
                                    seed: Optional[int] = None, *, fill_missing: bool = False) -> dict:
    """为一件乐器写谱 + 渲染成音轨，追加一个 take。

    和 `project_gen.generate_instrument` 一样，同一函数服务「首次生成」和
    「重新生成」：永远只参照除它自己之外、当前已有谱子的声部。
    """
    instrument = projectlib.get_instrument(project, instrument_id)
    if fill_missing:
        if composer.name != "algorithmic":
            raise ScoreConflict("作曲器已更改。批量补齐仅使用规则作曲。")
        if instrument.get("current_take_id"):
            raise ScoreConflict("这件乐器已有音轨，请查看最新版本。")
    bp = await ensure_blueprint(project, composer)
    others = current_parts(project, exclude_instrument_id=instrument_id)

    # 种子来自已有 take 数：同一件乐器连点「重新生成」要拿到不同的一版，
    # 否则那个按钮是骗人的。
    if seed is None:
        seed = (len(instrument.get("takes") or []) * 7919 + hash(instrument_id)) & 0x7FFFFFFF

    raw = await composer.compose_part(
        project=project, instrument=instrument, blueprint=bp,
        existing_parts=others, seed=seed,
    )
    part = scorelib.validate_and_repair_part(raw, instrument=instrument, blueprint=bp)
    # 渲染是纯 CPU（fluidsynth 那条还是个最长 180 秒的 subprocess），
    # 直接在事件循环里跑会把整个后端卡住 —— 摄像头指挥的 WebSocket 也在这个循环上。
    # practice.py / repertoire.py 一直是这么包的，主链路这里之前漏了。
    audio = await asyncio.to_thread(renderer.render_part, part, bp)

    # 渲染时可在另一个窗口完成同一轨。写入前再次检查，保留对方的选择。
    if fill_missing:
        latest = projectlib.load_project(project["project_id"])
        if (projectlib.get_instrument(latest, instrument_id) != instrument
                or latest.get("formation") != project.get("formation")
                or composerlib.skeleton(latest) != composerlib.skeleton(project)):
            raise ScoreConflict("乐曲或音轨已更改，已停止补齐。请确认最新项目后再继续。")

    # 实际写这一条的是谁。LLM 通路失败会退到规则作曲，这里如实记下来 ——
    # 让退化后的结果冒充模型输出，用户就再也判断不了模型到底行不行。
    used = raw.get("source") or composer.name
    fallback = raw.get("fallback_reason") or bp.get("fallback_reason")

    take = projectlib.add_take(project, instrument_id, audio, "score", params={
        "composer": used,
        "composer_requested": composer.name,
        **({"fallback_reason": fallback} if fallback else {}),
        "renderer": renderer.name,
        "blueprint_revision": bp["revision"],
        "seed": seed,
        "note_count": len(part["notes"]),
        "repairs": part["warnings"],
        # 谱子本身就是拍网格的真值：downbeat 精确落在 0 秒，不需要起始点检测。
        # 教学侧的评分直接读这一项。
        "beat_grid": _beat_grid(bp),
        "bpm": bp["bpm"],
        "key": bp["key"],
        "time_signature": bp["time_signature"],
        "meter_changes": bp.get("meter_changes", []),
        "duration": bp["exact_duration"],
    })

    part["take_id"] = take["take_id"]
    take["params"]["score_file"] = save_part(project["project_id"], take["take_id"], part)
    # 只补这一个字段，不整体覆盖 —— 蓝图与 take 本身在 ensure_blueprint / add_take
    # 里已经各自落过盘了，这里再 save 整份就会把别人这期间写的东西抹掉。
    projectlib.update_take_params(project["project_id"], instrument_id, take["take_id"],
                                  score_file=take["params"]["score_file"])
    return take


async def repaint_instrument_score(project: dict, instrument_id: str,
                                   composer: composerlib.Composer,
                                   renderer: renderlib.ScoreRenderer,
                                   *, prompt: str, start_time: float, end_time: float,
                                   seed: Optional[int] = None) -> dict:
    """只重写某个时间区间的音符，其余原样保留。

    **符号模式下这件事是真能做的**，不需要模型支持音频重绘（天琴那边直接
    501）。UI 传的是秒，这里换算成小节并**向外吸附到小节边界** —— 从半小节
    中间接一段新写的音符，接缝处的和声必然对不上。
    """
    prompt = prompt.strip()
    if not prompt:
        raise ValueError("请填写重绘描述。")
    if not (math.isfinite(start_time) and math.isfinite(end_time) and 0 <= start_time < end_time):
        raise ValueError("请选择有效的重绘起止时间。")
    instrument = projectlib.get_instrument(project, instrument_id)
    current = None
    for t in instrument.get("takes", []):
        if t["take_id"] == instrument.get("current_take_id"):
            params = t.get("params") or {}
            if not meter.matches(project, params) or params.get("key", project["key"]) != project["key"]:
                raise ValueError("这条分谱的速度、拍号或调性与当前设置不同。请恢复原设置或重新生成整轨，再局部重绘。")
            current = load_part(project["project_id"], t)
            break
    if current is None:
        raise ValueError("这件乐器还没有可重绘的谱子，先生成一次。")

    bp = await ensure_blueprint(project, composer)
    grid = bp.get("bar_grid")
    if grid:
        starts = [row["start_q"] * 60 / bp["bpm"] for row in grid]
        first = bisect_right(starts, start_time + 1e-9)
        last = max(first, bisect_left(starts, end_time - 1e-9))
    else:
        bar_len = scorelib.bar_seconds(bp["bpm"], bp["beats_per_bar"], bp.get("beat_unit") or 4)
        first = max(1, math.floor(start_time / bar_len + 1e-9) + 1)
        last = min(int(bp["bars"]), max(first, math.ceil(end_time / bar_len - 1e-9)))
    if first > bp["bars"] or start_time >= bp["exact_duration"]:
        raise ValueError("重绘起点超出了乐曲时长。")

    if seed is None:
        seed = (len(instrument.get("takes") or []) * 104729 + first * 31 + last) & 0x7FFFFFFF

    selected = [n for n in current["notes"] if first <= n[scorelib.N_BAR] <= last]
    raw = await composer.compose_part(
        project=project, instrument=instrument, blueprint=bp,
        existing_parts=current_parts(project, exclude_instrument_id=instrument_id),
        seed=seed, repaint=composerlib.ScoreEdit(prompt, first, last, selected),
    )
    if not isinstance(raw, dict) or not isinstance(raw.get("notes"), list):
        raise composerlib.ComposerError("作曲器没有返回重绘音符表。")
    fresh = scorelib.validate_and_repair_part(raw, instrument=instrument, blueprint=bp)

    kept = [n for n in current["notes"] if not (first <= n[scorelib.N_BAR] <= last)]
    new = [n for n in fresh["notes"] if first <= n[scorelib.N_BAR] <= last]
    if raw["notes"] and not new:
        raise composerlib.ComposerError("作曲器没有返回所选小节的有效音符。")
    for note in new:
        if grid:
            q, step = meter.note_quarters(note[0], note[1], 1, bp["beats_per_bar"], bp["beat_unit"], grid)
            remaining = (grid[last - 1]["end_q"] - q) / step
        else:
            remaining = (last - note[scorelib.N_BAR] + 1) * bp["beats_per_bar"] - (note[scorelib.N_BEAT] - 1)
        note[scorelib.N_DUR] = min(note[scorelib.N_DUR], remaining)
    merged = dict(fresh)
    merged["notes"] = sorted(kept + new, key=lambda n: (n[scorelib.N_BAR], n[scorelib.N_BEAT], n[scorelib.N_PITCH]))
    merged["warnings"] = fresh["warnings"]

    # 同上：别把事件循环堵在渲染上
    audio = await asyncio.to_thread(renderer.render_part, merged, bp)
    take = projectlib.add_take(project, instrument_id, audio, "score", params={
        "composer": raw.get("source") or composer.name,
        "composer_requested": composer.name,
        **({"fallback_reason": raw["fallback_reason"]} if raw.get("fallback_reason") else {}),
        "renderer": renderer.name,
        "blueprint_revision": bp["revision"],
        "seed": seed,
        "repainted_bars": [first, last],
        "prompt": prompt,
        "note_count": len(merged["notes"]),
        "repairs": fresh["warnings"],
        "beat_grid": _beat_grid(bp),
        "bpm": bp["bpm"],
        "key": bp["key"],
        "time_signature": bp["time_signature"],
        "meter_changes": bp.get("meter_changes", []),
        "duration": bp["exact_duration"],
    })
    merged["take_id"] = take["take_id"]
    take["params"]["score_file"] = save_part(project["project_id"], take["take_id"], merged)
    # 同上：只补字段，不整体覆盖
    projectlib.update_take_params(project["project_id"], instrument_id, take["take_id"],
                                  score_file=take["params"]["score_file"])
    return take


# ---------------- 导出 ----------------

def project_midi(project: dict) -> bytes:
    """全部声部合成一个 MIDI，导出给 MuseScore / DAW。"""
    bp = project.get("score_blueprint")
    if not bp or not meter.matches(project, bp):
        raise ValueError("这个项目还没有乐谱。")
    parts = current_parts(project)
    if not parts:
        raise ValueError("还没有任何已生成的声部。")
    return midi_out.merged_midi(
        parts, bpm=bp["bpm"], beats_per_bar=bp["beats_per_bar"],
        beat_unit=bp.get("beat_unit") or 4, end_beats=scorelib.duration_beats(bp),
        bar_grid=bp.get("bar_grid"),
    )


def project_score(project: dict) -> dict:
    """蓝图 + 各声部音符，喂前端的钢琴卷帘。"""
    bp = project.get("score_blueprint")
    if bp and not meter.matches(project, bp):
        bp = None
    parts = current_parts(project) if bp else []
    return {"blueprint": bp, "parts": parts}
