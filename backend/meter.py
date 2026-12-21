"""拍号表。外部用音乐秒数，谱内用四分音符作统一坐标，局部拍位按各小节的分母计。"""
from __future__ import annotations

import math


def signature(value, default="4/4") -> str:
    raw = str(value).strip().replace("／", "/")
    if raw == "3/3":
        return "3/4"
    try:
        n, d = (int(x) for x in raw.split("/"))
        if 1 <= n <= 16 and d in (2, 4, 8, 16):
            return f"{n}/{d}"
    except ValueError:
        pass
    return default


def groups(n: int, unit: int) -> tuple[int, ...]:
    """与前端 meter.ts 共用分组约定。复拍、混合拍按大拍给重音。"""
    if n == 3 and unit == 8:
        return (3,)
    if n <= 4:
        return (1,) * n
    if n == 5:
        return (2, 3) if unit == 8 else (3, 2)
    if n == 7:
        return (2, 2, 3)
    if n % 3 == 0 and n <= 12:
        return (3,) * (n // 3)
    count = min(4, n // 2)
    return tuple(n // count + int(i >= count - n % count) for i in range(count))


def changes(items, initial: str, duration: float, scale: float = 1) -> list[dict]:
    """相同拍号不重起小节。同一时刻只接受最后一次有效的修改。"""
    by_time = {}
    for item in items if isinstance(items, list) else []:
        if not isinstance(item, dict):
            continue
        try:
            at = round(float(item.get("at")) * scale, 8)
        except (ValueError, TypeError, OverflowError):
            continue
        ts = signature(item.get("time_signature"), None)
        if ts and 0 < at < duration:
            by_time[at] = ts
    previous = signature(initial)
    out = []
    for at, ts in sorted(by_time.items()):
        if ts != previous:
            out.append({"at": at, "time_signature": ts})
            previous = ts
    return out


def spans(source: dict, duration: float) -> list[tuple[float, float, str]]:
    initial = signature(source.get("time_signature"))
    sequence = changes(source.get("meter_changes"), initial, duration)
    start = 0.0
    result = []
    for item in sequence:
        result.append((start, item["at"], initial))
        start, initial = item["at"], item["time_signature"]
    result.append((start, duration, initial))
    return result


def matches(project: dict, params: dict) -> bool:
    """缺失时间表的旧版录音只能当作单一拍号。"""
    if params.get("bpm") and params["bpm"] != project.get("bpm"):
        return False
    if params.get("time_signature") and signature(params["time_signature"]) != signature(project.get("time_signature")):
        return False
    planned = project.get("meter_changes") or []
    recorded = params.get("meter_changes") or []
    return len(planned) == len(recorded) and all(
        a["time_signature"] == b["time_signature"] and abs(a["at"] - b["at"]) < 1e-5
        for a, b in zip(planned, recorded)
    )


def bar_grid(source: dict, duration: float, bpm: float) -> list[dict]:
    """精确从换拍点起新小节。末小节允许不足一整小节，不能推迟指定的换拍点。"""
    grid = []
    for start, end, ts in spans(source, duration):
        n, unit = map(int, ts.split("/"))
        length = n * 4 / unit
        q0, q1 = start * bpm / 60, end * bpm / 60
        for i in range(max(1, math.ceil((q1 - q0) / length - 1e-7))):
            q = q0 + i * length
            grid.append({"start_q": q, "end_q": min(q1, q + length),
                         "beats_per_bar": n, "beat_unit": unit, "change": i == 0})
    return grid


def pulses(source: dict, duration: float, bpm: float):
    """与前端 createMeterTimeline 一致，按大拍分组。换拍前不足一挥的尾音不另起音。"""
    for bar, row in enumerate(bar_grid(source, duration, bpm), 1):
        n, unit = row["beats_per_bar"], row["beat_unit"]
        counts = groups(n, unit)
        step = 240 / (unit * bpm)
        start = row["start_q"] * 60 / bpm
        end = row["end_q"] * 60 / bpm
        for index, count in enumerate(counts):
            length = step * count
            minimum = min(.24, length * .5) if row["change"] and not index else length * .7
            if start + minimum > end + 1e-8:
                break
            yield bar, index, len(counts), start, min(end - start, length)
            start += length


def note_quarters(bar, beat, dur, beats_per_bar, beat_unit, grid=None):
    """音符绝对起点与时值。旧分谱无需逐小节数据。"""
    if grid:
        row = grid[int(bar) - 1]
        step = 4 / row["beat_unit"]
        return row["start_q"] + (beat - 1) * step, dur * step
    step = 4 / beat_unit
    return ((bar - 1) * beats_per_bar + beat - 1) * step, dur * step
