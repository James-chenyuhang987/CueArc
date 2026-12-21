"""项目（project）数据模型：取代旧的"session 固定 5 声部"模型。

一个 project 可以有任意数量、任意名字的乐器；每个乐器有一串 take（每次
generate/regenerate/repaint 都追加一个新 take，不覆盖旧的），current_take_id
指向当前生效的一版。磁盘布局：

  PROJECTS_DIR/{project_id}/
      project.json
      takes/{instrument_id}/{take_id}.wav
"""
from __future__ import annotations

import hashlib
import json
import math
import os
import uuid
import wave
from datetime import datetime
from pathlib import Path
from typing import Optional

try:
    from . import meter
    from .config import PROJECTS_DIR, get_instrument_spec
except Exception:
    import meter
    from config import PROJECTS_DIR, get_instrument_spec


SCHEMA_VERSION = 2

# 新增字段必须同时进这张表，否则老项目读到时会 KeyError —— 这个模块里到处是
# project["xxx"] 直接下标访问，没有 .get() 兜底。迁移完全由这张表驱动。
PROJECT_DEFAULTS: dict = {
    "schema_version": SCHEMA_VERSION,
    # multitrack = 模式一「分轨生成」（每乐器一条轨，本机 ACE-Step）
    # separate   = 模式二「全曲分离」（云端整曲 → ACE-Step extract 分轨）
    # 老项目一律迁成 multitrack：它们的轨确实是逐件独立生成的。
    "generation_mode": "multitrack",
    "total_duration": None,   # 迁移时由 segment_duration 推出，见 migrate_project
    "formation": None,        # 「构型」页产出，见 backend/configuration.py
    "generation_order": [],   # 由构型算出的乐器生成顺序（锚点在前）
    "master": None,           # 模式二：整曲成品
    "stems": [],              # 模式二：extract 分出的轨，原样记录不做解释
    # 模式三「符号乐谱」：全曲共用的和声/段落蓝图，见 backend/score_gen.py。
    # 各声部的音符不在这里，落在 PROJECTS_DIR/{id}/scores/{take_id}.json。
    "score_blueprint": None,
    # 预设由项目的实际总时长推导，旧项目仍保留原秒数。
    "duration_mode": "short",
    "tempo_locked": False,
    "meter_changes": [],     # 首拍号用 time_signature，后续只存真正换拍的秒数
    "meter_edited": False,   # 手动选过拍号，换配器模板时沿用
}

INSTRUMENT_DEFAULTS: dict = {
    # 该乐器在每个段落的参与权重，长度必须等于 len(formation.sections)。
    # 空数组 = 全程满参与（不是全程静音！见 participation_envelope 的注释）。
    "participation": [],
    "prompt_extra": "",       # 用户在「生成」页写的针对这件乐器的补充描述
    "tier": "core",           # core 贯穿 / climax 只在高潮 / accent 点缀
    "bound_stem_id": None,    # 模式二：绑到哪条 stem
    "origin": "planned",      # planned = 用户/构型指定；stem = 由分轨结果自动建出
}


def duration_mode_for(seconds: float) -> str:
    """兼容旧版三档分类，界面按实际秒数区分预设与自定义时长。"""
    value = float(seconds or 16)
    return "long" if value >= 100 else "medium" if value >= 32 else "short"


def _preset_seconds(mode: Optional[str]) -> float:
    return {"short": 16.0, "medium": 48.0, "long": 120.0}.get(mode, 16.0)


def _now() -> str:
    return datetime.utcnow().isoformat() + "Z"


def _short_id() -> str:
    return str(uuid.uuid4())[:8]


def total_duration(project: dict) -> float:
    """全曲时长（秒）。读新字段，回退老字段。

    历史包袱：segment_duration 一个字段被当两个概念用 —— 前端两处 UI 标签写的都是
    「乐曲总时长」，后端却拿它当单次生成时长直接传给模型。M4d 起 total_duration 是
    正式字段，segment_duration 降级为每次保存同步写入的影子副本（不硬改名：一次性
    改名要同时动存量 JSON、白名单、两个 Pydantic model 和前端三处类型，收益只是好看，
    风险是全链路 KeyError）。M5 确认无读者后再删。
    """
    v = project.get("total_duration")
    if v is None:
        v = project.get("segment_duration")
    return float(v if v is not None else 16.0)


def normalize_durations(sections: list[dict], total: float) -> list[dict]:
    """按累计比例移动分界，给每一段留出空间。保留原段落及其编配的对应关系。"""
    if not sections:
        return sections
    weights = [float(s.get("duration") or 0) for s in sections]
    if all(w > 0 for w in weights) and math.isclose(sum(weights), total, abs_tol=1e-8):
        return sections
    weights = [w if math.isfinite(w) and w > 0 else 0.1 for w in weights]
    minimum = min(0.1, total / len(sections))
    scale = total / sum(weights)
    cursor = elapsed = 0.0
    for i, (section, weight) in enumerate(zip(sections, weights)):
        elapsed += weight
        remaining = len(sections) - i - 1
        end = min(total - minimum * remaining, max(cursor + minimum, elapsed * scale))
        if not remaining:
            end = total
        # 不按界面显示精度取整，避免从长曲缩短、再切回时损失手动分界。
        section["duration"] = round(end - cursor, 10)
        cursor = end
    return sections


def model_tracks(project: dict):
    """只有选中且符合当前时间轴的模型声部参与合拍。"""
    for inst in project.get("instruments", []):
        for take in inst.get("takes", []):
            if (take["take_id"] == inst.get("current_take_id")
                    and take.get("task_type_used") in ("text2music", "lego", "repaint")
                    and meter.matches(project, take.get("params") or {})):
                yield inst, take


def ensemble_name(project: dict, inst: dict, take: dict) -> str:
    """构型或声部参与度变动时使用新 URL，浏览器不能沿用旧的力度曲线。"""
    sections = (project.get("formation") or {}).get("sections") or []
    # 空参与度与全 1 等价。保存编辑器补齐的默认值时，保留现有合拍版和降噪选择。
    weights = [float(v) for v in inst.get("participation") or []]
    weights += [1.] * (len(sections) - len(weights))
    plan = [2, project["bpm"], project["key"], total_duration(project), project["time_signature"],
            project.get("meter_changes") or [], inst["library_key"], inst.get("role"),
            weights, [[float(s["duration"]), s.get("shape") or "flat", float(s.get("intensity", .6)),
                       bool(s.get("is_climax"))] for s in sections]]
    version = hashlib.blake2s(json.dumps(plan, sort_keys=True).encode(), digest_size=8).hexdigest()
    return f"{take['take_id']}.{version}.ensemble.wav"


def _align_takes(project: dict, previous: float, seconds: float) -> bool:
    """只让同长度的版本参与参考、合奏和指挥。切回原时长时恢复对应版本。"""
    changed = False
    for inst in project.get("instruments", []):
        takes = inst.get("takes") or []
        if not takes:
            continue
        matching = []
        in_time = []
        for take in takes:
            params = take.setdefault("params", {})
            # 早期局部重绘未记时长。首次改长度前补记，避免随后把短音轨当成长音轨。
            if not isinstance(params.get("duration"), (int, float)):
                # 有些旧项目已经改过时长，重绘版没有元数据时优先取 WAV 文件头。
                params["duration"] = previous
                if take.get("audio_file") and project.get("project_id"):
                    path = takes_dir(project["project_id"], inst["id"]) / take["audio_file"]
                    try:
                        with wave.open(str(path), "rb") as wav:
                            actual = wav.getnframes() / wav.getframerate()
                            if abs(actual - previous) > 0.2:
                                params["duration"] = actual
                    except (OSError, EOFError, wave.Error):
                        pass
                changed = True
            if math.isclose(params["duration"], seconds, abs_tol=1e-4):
                matching.append(take["take_id"])
                if meter.matches(project, params):
                    in_time.append(take["take_id"])
        # 优先恢复相同节拍的版本。只剩旧版时仍能单独试听，不能拿它当合奏参考。
        matching = in_time or matching
        current = inst.get("current_take_id")
        if current not in matching and (current or matching):
            inst["current_take_id"] = matching[-1] if matching else None
            changed = True
    # 缺失副本、换了构型或还没有备齐一组时，整组使用原版，禁止两种版本混播。
    active = list(model_tracks(project))
    if any(t.get("ensemble_file") for _, t in active) and (
        project.get("ensemble_enabled") is False or any(
            take.get("ensemble_file") != ensemble_name(project, inst, take)
            or not (takes_dir(project["project_id"], inst["id"]) / take["ensemble_file"]).is_file()
            for inst, take in active
        )
    ):
        for _, take in active:
            take.pop("ensemble_file", None)
        changed = True
    for inst in project.get("instruments", []):
        for take in inst.get("takes", []):
            if not (take.get("noise_reduced") or take.get("ensemble_file")):
                continue
            folder = takes_dir(project["project_id"], inst["id"])
            if take.get("ensemble_file") and not (folder / take["ensemble_file"]).is_file():
                take.pop("ensemble_file")
                changed = True
            if take.get("noise_reduced") and not (folder / playback_file(take)).is_file():
                take["noise_reduced"] = False
                changed = True
    return changed


def remember_blueprint(project: dict, blueprint: dict) -> None:
    """同一时长能有多套节拍，保留各自的小节坐标供旧分谱恢复。"""
    key = json.dumps([blueprint.get("exact_duration"), blueprint.get("bpm"),
                      blueprint.get("time_signature"), blueprint.get("meter_changes") or []], sort_keys=True)
    project.setdefault("previous_blueprints", {})[key] = blueprint


def _complete_section_plan(project: dict, formation: dict) -> None:
    """只保存过段落的项目沿用已有配器和拍表，不套用会改变原曲的编配模板。"""
    g = formation.setdefault("global", {})
    for key in ("bpm", "key", "time_signature", "meter_changes", "meter_edited"):
        if key in project:
            g.setdefault(key, project[key])
    g.setdefault("global_prompt", project.get("style_description", ""))
    formation.setdefault("warnings", [])
    sections = formation.get("sections") or []
    for i, section in enumerate(sections):
        section.setdefault("id", f"section-{i + 1}")
        section.setdefault("label", f"第 {i + 1} 段")
        section.setdefault("kind", "main")
        section.setdefault("shape", "flat")
        section.setdefault("intensity", .6)
        section.setdefault("is_climax", False)
    parts = []
    for inst in project.get("instruments", []):
        part = {k: inst[k] for k in ("id", "library_key", "display_name", "role", "family", "tier") if k in inst}
        weights = (inst.get("participation") or [])[:len(sections)]
        part["participation"] = weights + [1.] * (len(sections) - len(weights))
        parts.append(part)
    formation["instruments"] = parts


def set_duration(project: dict, seconds: float) -> bool:
    """项目秒数是唯一依据。改时长和读取旧项目用同一条路径对齐构型与可播放版本。"""
    seconds = float(seconds)
    previous = total_duration(project)
    fields = {"total_duration": seconds, "segment_duration": seconds,
              "duration_mode": duration_mode_for(seconds)}
    changed = any(project.get(k) != v for k, v in fields.items())
    project.update(fields)
    scale = seconds / previous if previous > 0 else 1

    def align_meter(source: dict):
        nonlocal changed
        ts = meter.signature(source.get("time_signature") or project.get("time_signature"))
        timeline = meter.changes(source.get("meter_changes"), ts, seconds, scale)
        if source.get("time_signature") != ts or source.get("meter_changes", []) != timeline:
            source.update(time_signature=ts, meter_changes=timeline)
            changed = True

    formation = project.get("formation")
    # 先继承原始换拍时间，两张拍表各自只按新时长缩放一次。
    if formation and formation.get("sections") and formation.get("instruments") is None:
        _complete_section_plan(project, formation)
        changed = True
    align_meter(project)
    if formation:
        g = formation.setdefault("global", {})
        align_meter(g)
        sections = formation.get("sections") or []
        before = [s.get("duration") for s in sections]
        normalize_durations(sections, seconds)
        if g.get("total_duration") != seconds or before != [s["duration"] for s in sections]:
            g["total_duration"] = seconds
            formation["warnings"] = [w for w in formation.get("warnings", [])
                                     if w.get("code") != "duration_rescaled"]
            changed = True
        # 已应用构型的全局参数以项目为准。加载旧文件、从界面修改和直接写谱都走这里，
        # 否则下次只改时长并应用构型时，模板的旧拍号会覆盖实际分谱的拍号。
        if formation.get("revision") and not formation.get("dirty"):
            for key in ("key", "bpm", "time_signature", "meter_changes", "meter_edited", "style_description"):
                field = "global_prompt" if key == "style_description" else key
                if key in project and project[key] != g.get(field):
                    g[field] = list(project[key]) if key == "meter_changes" else project[key]
                    if key == "style_description":
                        g[key] = project[key]
                    changed = True

    # 历史里既有旧版的纯时长键，也有带拍号表的键。按实际内容匹配。
    bp = project.get("score_blueprint")
    resized = bp and bp.get("exact_duration") and not math.isclose(bp["exact_duration"], seconds, abs_tol=1e-4)
    if resized or not bp or not meter.matches(project, bp):
        history = project.get("previous_blueprints") or {}
        key = next((k for k, old in reversed(history.items())
                    if math.isclose(old.get("exact_duration") or 0, seconds, abs_tol=1e-4)
                    and meter.matches(project, old)), None)
        if resized or key is not None:
            if bp:
                remember_blueprint(project, bp)
            project["score_blueprint"] = history.pop(key) if key is not None else None
            changed = True
    return _align_takes(project, previous, seconds) or changed


def _align_legacy_formation(project: dict) -> bool:
    """旧版应用后仍用模板自己的乐器 ID，并可能保留 dirty 标记。仅修复已落地的配器。"""
    formation = project.get("formation") or {}
    parts = formation.get("instruments") or []
    order = project.get("generation_order") or []
    if not formation.get("revision") or not parts or len(order) != len(parts):
        return False
    if [part.get("id") for part in parts] == order:
        return False
    by_id = {inst["id"]: inst for inst in project["instruments"]}
    for part, iid in zip(parts, order):
        inst = by_id.get(iid)
        if not inst or any(part.get(k) != inst.get(k) for k in ("library_key", "role", "participation", "tier")):
            return False
    for part, iid in zip(parts, order):
        part["id"] = iid
    # 旧版的高级设置只写在项目上。回到构型调整长度时要保留这些设置。
    if not formation.get("dirty") or formation.get("created_by") == "manual":
        formation["dirty"] = False
    return True


def migrate_project(project: dict) -> bool:
    """把老 project.json 补齐到当前 schema。返回是否发生了改动。

    惰性迁移：在 load_project / list_projects 解析后立刻调用，有改动就回写，
    不需要单独的批处理脚本。
    """
    changed = False

    for k, v in PROJECT_DEFAULTS.items():
        if k not in project:
            project[k] = [] if isinstance(v, list) else ({} if isinstance(v, dict) else v)
            changed = True

    for inst in project.get("instruments", []):
        for k, v in INSTRUMENT_DEFAULTS.items():
            if k not in inst:
                inst[k] = [] if isinstance(v, list) else ({} if isinstance(v, dict) else v)
                changed = True

    if _align_legacy_formation(project):
        changed = True
    if set_duration(project, total_duration(project)):
        changed = True

    if project.get("schema_version") != SCHEMA_VERSION:
        project["schema_version"] = SCHEMA_VERSION
        changed = True

    return changed


def project_dir(project_id: str) -> Path:
    return Path(PROJECTS_DIR) / project_id


def takes_dir(project_id: str, instrument_id: str) -> Path:
    return project_dir(project_id) / "takes" / instrument_id


def take_score_path(project_id: str, take: dict) -> Optional[Path]:
    name = (take.get("params") or {}).get("score_file")
    if not isinstance(name, str) or Path(name).name != name or Path(name).suffix != ".json":
        return None
    return project_dir(project_id) / "scores" / name


def create_project(style_description: str, key: str = "D major", bpm: int = 80,
                    time_signature: str = "4/4", segment_duration: Optional[float] = None,
                    name: str = "", generation_mode: str = "multitrack",
                    duration_mode: Optional[str] = None, tempo_locked: bool = False,
                    meter_changes: Optional[list[dict]] = None) -> dict:
    project_id = _short_id()
    project = {
        "project_id": project_id,
        "name": name or f"Project {project_id}",
        "created_at": _now(),
        "style_description": style_description,
        "key": key,
        "bpm": bpm,
        "time_signature": time_signature,
        "instruments": [],
        **{k: ([] if isinstance(v, list) else v) for k, v in PROJECT_DEFAULTS.items()},
    }
    project["generation_mode"] = generation_mode
    project["tempo_locked"] = bool(tempo_locked)
    set_duration(project, segment_duration if segment_duration is not None else _preset_seconds(duration_mode))
    project["meter_changes"] = meter.changes(meter_changes, project["time_signature"], total_duration(project))
    project["meter_edited"] = bool(project["meter_changes"]) or project["time_signature"] != "4/4"
    save_project(project)
    return project


def load_project(project_id: str) -> dict:
    p = project_dir(project_id) / "project.json"
    if not p.exists():
        raise FileNotFoundError(f"project not found: {project_id}")
    project = json.loads(p.read_text(encoding="utf-8"))
    if migrate_project(project):
        save_project(project)
    return project


def save_project(project: dict) -> None:
    """原子写：先写同目录的临时文件，再 `os.replace` 换上去。

    直接 `write_text` 的问题不是并发，是**中途死掉**：写到一半断电／被 OOM killer
    杀掉／磁盘满，project.json 就成了半截 JSON —— 而它是整个项目唯一的索引，
    坏了等于所有已生成的音轨全部失联（wav 还在磁盘上，但没人知道它们属于谁）。
    `os.replace` 在同一文件系统上是原子的，读者要么看到旧的完整版本，要么看到新的。

    临时文件必须和目标**同目录**：跨文件系统 rename 不是原子操作。
    """
    d = project_dir(project["project_id"])
    d.mkdir(parents=True, exist_ok=True)
    target = d / "project.json"
    tmp = d / f".project.json.{os.getpid()}.tmp"
    try:
        tmp.write_text(json.dumps(project, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp, target)
    except Exception:
        tmp.unlink(missing_ok=True)
        raise


def list_projects() -> list[dict]:
    root = Path(PROJECTS_DIR)
    if not root.exists():
        return []
    out = []
    for d in sorted(root.iterdir(), key=lambda p: p.stat().st_mtime if p.exists() else 0, reverse=True):
        pj = d / "project.json"
        if pj.exists():
            try:
                project = json.loads(pj.read_text(encoding="utf-8"))
            except Exception:
                continue
            if migrate_project(project):
                save_project(project)
            out.append(project)
    return out


def get_instrument(project: dict, instrument_id: str) -> dict:
    for inst in project["instruments"]:
        if inst["id"] == instrument_id:
            return inst
    raise KeyError(f"instrument not found: {instrument_id}")


def remove_instrument(project: dict, instrument_id: str) -> None:
    """移除乐器及其各版音轨和分谱。"""
    instrument = get_instrument(project, instrument_id)
    project["instruments"] = [i for i in project["instruments"] if i["id"] != instrument_id]
    project["generation_order"] = [i for i in project.get("generation_order", []) if i != instrument_id]
    save_project(project)
    for take in instrument["takes"]:
        score = take_score_path(project["project_id"], take)
        if score is not None:
            score.unlink(missing_ok=True)
    d = takes_dir(project["project_id"], instrument_id)
    if d.exists():
        for f in d.iterdir():
            f.unlink()
        d.rmdir()


def update_settings(project: dict, **fields) -> dict:
    """更新项目级共享上下文。只接受白名单里的字段，其它 key 会被忽略。"""
    allowed = {
        "style_description", "key", "bpm", "time_signature", "name",
        "generation_mode", "formation", "generation_order",
        "tempo_locked",
    }
    if any(fields.get(k) is not None for k in ("bpm", "time_signature", "meter_changes")):
        # 早期内置曲目与局部重绘没有记录拍号。改设置前留住原项目的固定拍号，
        # 不能让这些录音跟着新设置变化，也不能凭空给旧录音补一张换拍表。
        for inst in project.get("instruments", []):
            for take in inst.get("takes", []):
                params = take.setdefault("params", {})
                params.setdefault("bpm", (params.get("beat_grid") or {}).get("bpm") or project["bpm"])
                params.setdefault("time_signature", project["time_signature"])
    for k, v in fields.items():
        if k in allowed and v is not None:
            project[k] = v
    if fields.get("time_signature") is not None or fields.get("meter_changes") is not None:
        project["meter_edited"] = fields.get("meter_edited", True)
    seconds = fields.get("total_duration")
    if seconds is None:
        seconds = fields.get("segment_duration")
    if seconds is None and fields.get("duration_mode") and fields["duration_mode"] != project.get("duration_mode"):
        seconds = _preset_seconds(fields["duration_mode"])
    set_duration(project, seconds if seconds is not None else total_duration(project))
    # 同时提交时长和换拍表时，传入的秒数已对应新长度，无需再次缩放。
    if fields.get("meter_changes") is not None:
        project["meter_changes"] = meter.changes(fields["meter_changes"], project["time_signature"], total_duration(project))
        set_duration(project, total_duration(project))
    save_project(project)
    return project


def add_instrument(project: dict, library_key: str, display_name: Optional[str] = None,
                    role: Optional[str] = None, family: Optional[str] = None,
                    **extra) -> dict:
    """新增一个乐器 tab（还没有任何 take，等第一次 generate 才产出音频）。

    role/family 允许调用方覆盖：构型页会给自定义乐器（不在 INSTRUMENT_LIBRARY 里的）
    显式分配 role，而 get_instrument_spec 对这类乐器一律返回 harmony —— 不给覆盖入口
    的话构型分配的 role 会全部落空，指挥时四个方向的响应就废了一半。
    """
    spec = get_instrument_spec(library_key)
    instrument = {
        "id": _short_id(),
        "library_key": library_key,
        "display_name": display_name or spec["display_name"],
        "family": family or spec.get("family", library_key),
        "role": role or spec.get("role", "harmony"),
        "takes": [],
        "current_take_id": None,
        **{k: ([] if isinstance(v, list) else v) for k, v in INSTRUMENT_DEFAULTS.items()},
    }
    for k, v in extra.items():
        if k in INSTRUMENT_DEFAULTS and v is not None:
            instrument[k] = v
    project["instruments"].append(instrument)
    save_project(project)
    return instrument


def add_take(project: dict, instrument_id: str, audio_bytes: bytes,
             task_type_used: str, params: dict) -> dict:
    """写入一次新生成的音频作为该乐器的最新 take，并设为 current。"""
    take = write_take(project, instrument_id, audio_bytes, task_type_used, params)
    merge_take(project["project_id"], instrument_id, take)
    attach_take(project, instrument_id, take)
    return take


def write_take(project: dict, instrument_id: str, audio_bytes: bytes,
               task_type_used: str, params: dict) -> dict:
    """只落盘模型原件。需要合拍的版本等整组准备完再更新项目索引。"""
    get_instrument(project, instrument_id)
    take_id = _short_id()
    d = takes_dir(project["project_id"], instrument_id)
    d.mkdir(parents=True, exist_ok=True)
    audio_file = f"{take_id}.wav"
    (d / audio_file).write_bytes(audio_bytes)

    params = {"duration": total_duration(project), "bpm": project["bpm"],
              "time_signature": project["time_signature"], "meter_changes": project.get("meter_changes") or [],
              **params}
    return {
        "take_id": take_id,
        "created_at": _now(),
        "audio_file": audio_file,
        "task_type_used": task_type_used,
        "params": params,
    }


def attach_take(project: dict, instrument_id: str, take: dict) -> None:
    """仅更新传入的项目快照。旧设置下完成的音轨只归档，不抢走当前选择。"""
    inst = get_instrument(project, instrument_id)
    inst["takes"] = [t for t in inst["takes"] if t.get("take_id") != take["take_id"]]
    inst["takes"].append(take)
    params = take["params"]
    if math.isclose(total_duration(project), params["duration"], abs_tol=1e-4) and meter.matches(project, params):
        inst["current_take_id"] = take["take_id"]


def merge_take(project_id: str, instrument_id: str, take: dict) -> None:
    """把这一条 take 合并进**磁盘上最新的**项目。

    为什么不能直接 `save_project(project)`：生成一条要几秒到几十秒，这期间用户
    很可能已经让另一件乐器也生成完、写过盘了。拿调用方手上那份几十秒前的内存副本
    整体覆盖，会把人家刚写进去的 take 抹掉 —— wav 还躺在磁盘上，但 project.json
    里没有记录，界面上等于从没生成过。

    另一个方向同样要防：生成期间这件乐器被删了，整体覆盖会把它连同 takes 一起
    复活。找不到乐器时抛出异常，让调用方清理 WAV 并终止分谱写入。
    """
    try:
        fresh = load_project(project_id)
        attach_take(fresh, instrument_id, take)
        save_project(fresh)
    except Exception:
        (takes_dir(project_id, instrument_id) / take["audio_file"]).unlink(missing_ok=True)
        raise


def update_take_params(project_id: str, instrument_id: str, take_id: str, **params) -> None:
    """给已经落盘的某条 take 补几个 params 字段。

    存在的理由和 `merge_take` 一样：调用方手上的 `project` 可能已经过期，
    为了补一个字段而整体覆盖，代价是抹掉别人这期间写进去的东西。
    """
    if not params:
        return
    try:
        fresh = load_project(project_id)
        inst = get_instrument(fresh, instrument_id)
    except (FileNotFoundError, OSError, ValueError, KeyError):
        return
    for t in inst["takes"]:
        if t.get("take_id") == take_id:
            t.setdefault("params", {}).update(params)
            save_project(fresh)
            return


def playback_file(take: dict) -> str:
    """音轨原件始终由 audio_file 指向，播放和生成参考共用同一份选择。"""
    name = take.get("ensemble_file") or take["audio_file"]
    return Path(name).stem + ".clean.wav" if take.get("noise_reduced") else name


def current_take_path(project: dict, instrument_id: str) -> Optional[Path]:
    instrument = get_instrument(project, instrument_id)
    if not instrument["current_take_id"]:
        return None
    for t in instrument["takes"]:
        if t["take_id"] == instrument["current_take_id"]:
            return takes_dir(project["project_id"], instrument_id) / playback_file(t)
    return None


def other_instruments_with_takes(project: dict, exclude_instrument_id: Optional[str] = None) -> list[dict]:
    """返回除 exclude 之外、已经有至少一个 take 的乐器列表。"""
    return [
        inst for inst in project["instruments"]
        if inst["id"] != exclude_instrument_id and inst["current_take_id"]
        and any(t["take_id"] == inst["current_take_id"] and meter.matches(project, t.get("params") or {})
                for t in inst["takes"])
    ]
