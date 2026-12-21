"""把模型的旋律素材重新配到同一张拍表上，保留原音供随时切换。

不从音频猜拍号。拍号、换拍点、和声、力度都来自项目，只从各声部估计音高与走向。
每个大拍有独立音头，段落与高潮不重置小节。音色来自本地乐队音源。
"""
from __future__ import annotations

from dataclasses import dataclass, replace
from functools import lru_cache
from itertools import groupby
from pathlib import Path

import numpy as np
import soundfile as sf

try:
    from . import composer, config, meter, project as projectlib, score, sf2
except ImportError:
    import composer
    import config
    import meter
    import project as projectlib
    import score
    import sf2


class Unavailable(ValueError):
    """没有可用素材或音源时保留原件，不能用无关旋律冒充合拍结果。"""


@dataclass(frozen=True)
class Note:
    at: float
    length: float
    pitch: int
    gain: float


@dataclass(frozen=True)
class Pulse:
    bar: int
    index: int
    count: int
    at: float
    length: float
    gain: float


# 每组第一拍为主重音。四拍的第三拍为次重音。
ACCENTS = {1: (1.,), 2: (1., .61), 3: (1., .59, .57), 4: (1., .53, .73, .54)}
_CENTRES = {"melody": 73, "harmony": 61, "bass": 47, "rhythm": 48}


def weight(instrument: dict, index: int) -> float:
    values = instrument.get("participation") or []
    return max(0., min(1., values[index])) if index < len(values) else 1.


def _phrasing(project: dict, instrument: dict, at: float):
    start = previous = 0.
    for index, section in enumerate((project.get("formation") or {}).get("sections") or []):
        end = start + section["duration"]
        if at < end - 1e-8:
            progress = max(0., (at - start) / (end - start))
            level = composer.section_level(section, progress, previous)
            if section.get("is_climax"):
                level += .09 + .18 * (1 - abs(2 * progress - 1))
            part = weight(instrument, index)
            if part <= .02:
                return 0.
            return (.23 + .95 * level) * part ** .72
        previous = section.get("intensity", .6)
        start = end
    return .78


def pulse_plan(project: dict, instrument: dict) -> list[Pulse]:
    """小节中途换段时，平滑力度台阶，保证弱拍不会越过主重音。显式休止不参与平均。"""
    grid = meter.pulses(project, projectlib.total_duration(project), project["bpm"])
    result = []
    for _, group in groupby(grid, lambda p: p[0]):
        row = list(group)
        levels = [_phrasing(project, instrument, item[3]) for item in row]
        mean = sum(levels) / max(1, sum(level > 0 for level in levels))
        for item, level in zip(row, levels):
            _, index, count, _, _ = item
            if level:
                level = max(mean * .92, min(mean * 1.08, level))
            result.append(Pulse(*item, level * ACCENTS[count][index]))
    # 换拍前被判定器跳过的短尾保留为延音，避免多打一拍或突然断掉。
    for i, pulse in enumerate(result):
        end = result[i + 1].at if i + 1 < len(result) else projectlib.total_duration(project)
        if end > pulse.at + pulse.length + 1e-8:
            result[i] = replace(pulse, length=end - pulse.at)
    return result


def _pitch(signal: np.ndarray, rate: int, at: float, limits: tuple[int, int], centre: int):
    """在约 110 ms 的窗里合看基音与前四个泛音，减少把弓弦泛音当高八度的情况。"""
    middle = round(rate * at)
    half = round(rate * .055)
    x = signal[max(0, middle - half):middle + half]
    if len(x) < 32 or np.std(x) < 2e-4:
        return None
    n = 1 << (len(x) * 2 - 1).bit_length()
    spectrum = np.abs(np.fft.rfft((x - x.mean()) * np.hanning(len(x)), n))
    pitches = np.arange(limits[0], limits[1] + 1)
    freq = 440 * 2 ** ((pitches - 69) / 12)
    # 轻微的揉弦、滑音仍属于同一个音。对模型夹带的伴奏低音按声部音区降权。
    harmonics = freq[:, None] * np.arange(1, 6)
    bins = np.rint(harmonics[:, :, None] * np.array([.983, 1., 1.017]) * n / rate).astype(int)
    bands = spectrum[np.minimum(bins, n // 2)] * (bins < n // 2)
    salience = bands.max(axis=-1) @ np.array([1., .62, .46, .34, .22])
    salience /= 1. + (abs(pitches - centre) / 10) ** 3
    if salience.max() < spectrum.max() * .06:
        return None
    return int(pitches[salience.argmax()])


def _voice(raw: int, library: str, role: str, pcs: list[int], previous: int | None) -> int:
    """在可演奏音区保留原旋律轮廓，同时限制突然的八度误识别与声部交叉。"""
    lo, hi = score.instrument_range(library)
    centre = max(lo + 5, min(hi - 5, _CENTRES.get(role, 62)))
    while raw > centre + 10:
        raw -= 12
    while raw < centre - 10:
        raw += 12
    candidates = [p for p in range(lo, hi + 1) if p % 12 in pcs]
    def cost(p):
        jump = abs(previous - p) if previous is not None else 0
        return abs(raw - p) + .19 * abs(centre - p) + .27 * jump + 1.2 * max(0, jump - 6)
    return min(candidates, key=cost) if candidates else max(lo, min(hi, raw))


def arrange(project: dict, instrument: dict, signal: np.ndarray, rate: int, grid: list[Pulse]) -> list[Note]:
    # 编配中全程休止的声部不需要音高。它的静音不能让其他乐器一起退回原版。
    if not any(pulse.gain for pulse in grid):
        return []
    bp = composer.AlgorithmicComposer.plan(project)
    scale = score.scale_pcs(score.parse_key(bp["key"]))
    library = instrument["library_key"]
    role = instrument.get("role", "harmony")
    limits = score.instrument_range(library)
    drums = score.is_percussion(library)
    centre = min(limits[1] - 4, max(limits[0] + 4, _CENTRES.get(role, 62)))
    material = []
    for pulse in grid:
        at, length = pulse.at, pulse.length
        if drums:
            fragment = signal[round(at * rate):round((at + length) * rate)]
            energy = float(np.std(fragment)) if len(fragment) else 0.
            material.append((energy if energy > 2e-4 else None, None))
        else:
            material.append(tuple(_pitch(signal, rate, at + length * pos, limits, centre) for pos in (.27, .72)))
    # 完全静音不能凭空生成。短暂断句、模型在换拍处过早收尾时，用相邻乐句的音续接。
    first = next((p for pair in material for p in pair if p is not None), None)
    if first is None:
        raise Unavailable("没有检测到可用的乐音，请试听原版或重新生成。")
    notes = []
    previous = None
    last = first
    for pulse, (early, late) in zip(grid, material):
        at, length, gain = pulse.at, pulse.length, pulse.gain
        bar, index, count = pulse.bar, pulse.index, pulse.count
        if not gain:
            previous = None
            continue
        if drums:
            key = 35 if index == 0 else 38 if (early or 0.) >= .035 else 80
            notes.append(Note(at, length, key, gain))
            continue
        chord = score.blueprint_chord(bp, bar)
        last = early or late or last
        if role in ("bass", "rhythm") and index == 0:
            pcs = [chord["bass_pc"]]
        elif index == 0 or (count == 4 and index == 2) or role != "melody":
            pcs = chord["pcs"]
        else:
            pcs = scale
        pitch = _voice(last, library, role, pcs, previous)
        # 保留明显的半拍旋律走动，弱起的装饰音不能盖过这一拍本身。
        second = None
        if role == "melody" and length >= .44 and early and late and 1 <= abs(late - early) <= 9:
            second = _voice(late, library, role, scale, pitch)
        if second and second != pitch:
            notes.extend((Note(at, length / 2, pitch, gain * 1.08), Note(at + length / 2, length / 2, second, gain * .82)))
            last = late
            previous = second
        else:
            notes.append(Note(at, length, pitch, gain))
            previous = pitch
    return notes


def _sound(font, library: str, rate: int, pitch: int, frames: int, velocity: int):
    """按真实采样的起音和响度做校准，避免乐器自带的空白或力度层破坏重音。"""
    drums = score.is_percussion(library)
    release = min(round(rate * .135), round(frames * .27))
    buf = [0.] * (frames + release + round(rate * .17))
    font.render_note(buf, 0, rate, bank=sf2.DRUM_BANK if drums else 0,
                     program=score.instrument_program(library), key=pitch, vel=velocity,
                     dur=frames / rate * (.76 if drums else 1.1) + .08)
    data = np.asarray(buf, dtype=np.float32)
    peak = np.max(np.abs(data))
    if peak < 1e-7:
        raise Unavailable("乐队音源中缺少对应的乐器采样。")
    lead = max(0, int(np.argmax(np.abs(data) >= .15 * peak)) - round(.003 * rate))
    data = data[min(lead, round(rate * .09)):][:frames + release]
    if not drums and library != "timpani":
        # 分段校准采样较慢的起音与不均匀的弓压。保留细小的自然起伏。
        hop = max(1, min(round(rate * .045), frames // 4))
        power = np.add.reduceat(data * data, np.arange(0, len(data), hop)) / hop
        rms = np.sqrt(power + .015 * power.max() + 1e-12)
        data *= np.interp(np.arange(len(data)), (np.arange(len(rms)) + .5) * hop, rms ** -.9)
        if library in ("violin", "strings", "cello"):
            # 长音上逐渐进入揉弦，短音保留清楚的弓头。
            t = np.arange(len(data)) / rate
            vibrato = np.sin(2 * np.pi * (5.15 + .1 * (pitch % 6)) * t)
            rate_delta = .009 * vibrato * np.clip((t - .06) / .26, 0, 1) - .01 * np.exp(-40 * t)
            data = np.interp(np.arange(len(t)) + np.cumsum(rate_delta), np.arange(len(t)), data)
            data *= 1 + .06 * vibrato
        # 干采样的高次泛音容易盖住同奏声部，模拟乐队稍远处听到的柔和音色。
        if rate >= 16000:
            window = np.hanning(2 * round(rate / 5500) + 1)
            data = .24 * data + .76 * np.convolve(data, window / window.sum(), mode="same")
    fade = min(round(rate * (.002 if drums else .023)), len(data) // 4)
    if fade:
        data[:fade] *= np.sin(np.linspace(0., np.pi / 2, fade)) ** 2
    # 同一拍内先发音再自然收弓，留一点余响接到下一拍。
    data *= np.interp(np.arange(len(data)), [0, .13 * frames, .74 * frames, frames, len(data) - 1],
                      [1.14, 1.16, .84, .48, 0.])
    rms = np.sqrt(np.mean(data[:frames] ** 2))
    data *= min(.112 / max(rms, 1e-6), .70 / max(1e-6, np.max(np.abs(data))))
    return data


def _room(mono: np.ndarray, rate: int, channels: int, program: int) -> np.ndarray:
    """干声不延时。用短的左右声道反射模拟室内合奏，分块卷积以限制长曲内存。"""
    length = round(.78 * rate)
    t = np.arange(length) / rate
    size = 1 << (3 * length - 1).bit_length()
    step = size - length
    out = np.repeat(mono[:, None], channels, axis=1)
    window = np.hanning(2 * max(1, round(rate / 8200)) + 1)
    for channel in range(channels):
        rng = np.random.default_rng(program * channels + channel)
        impulse = rng.normal(size=length) * np.exp(-7.5 * t) * np.clip((t - .024) * 34, 0, 1)
        impulse = np.convolve(impulse, window / window.sum(), mode="same")
        impulse *= .21 / np.sqrt(np.sum(impulse * impulse))
        for delay, gain in ((.017, .088), (.027, .075), (.037, .062), (.041, .056)):
            impulse[round(rate * (delay + rng.uniform(-.003, .003)))] += gain * rng.choice([-1, 1])
        response = np.fft.rfft(impulse, size)
        for i in range(0, len(mono), step):
            block = out[i:i + size, channel]
            reflection = np.fft.irfft(np.fft.rfft(mono[i:i + step], size) * response, size)
            block += reflection[:len(block)]
    return out


def _balance(track: np.ndarray, grid: list[Pulse], rate: int):
    """校验叠加余响后的每一拍，按实测均方根调整。短交叉淡化消除增益跳变。"""
    previous = 1.
    for pulse in grid:
        a, b = round(pulse.at * rate), round((pulse.at + pulse.length) * rate)
        chunk = track[a:b]
        if not pulse.gain or not len(chunk):
            previous = 1.
            continue
        rms = np.sqrt(np.mean(chunk * chunk))
        target = .105 * pulse.gain
        scale = min(1.7, max(.55, target / max(1e-6, rms)))
        fade = min(round(.014 * rate), len(chunk) // 5)
        if fade:
            chunk[:fade] *= np.linspace(previous, scale, fade)[:, None]
        chunk[fade:] *= scale
        previous = scale


def preserve_outside(previous: Path, edited: Path, start: float, end: float):
    """保留重绘区间外原有合拍声部的每个采样，接缝仅在区间内淡入淡出。"""
    with sf.SoundFile(previous) as original, sf.SoundFile(edited, "r+") as target:
        if (original.samplerate, original.channels, len(original)) != (target.samplerate, target.channels, len(target)):
            return
        rate = target.samplerate
        a, b = round(start * rate), round(end * rate)
        fade = max(0, min(round(.024 * rate), (b - a) // 2))
        for lo, hi in ((0, a + fade), (b - fade, len(target))):
            for i in range(lo, hi, rate * 4):
                count = min(hi - i, rate * 4)
                original.seek(i)
                data = original.read(count, dtype="float32", always_2d=True)
                if i + count > a and i < b and fade:
                    target.seek(i)
                    changed = target.read(count, dtype="float32", always_2d=True)
                    pos = np.arange(i, i + count)
                    mix = np.clip(np.minimum(pos - a, b - pos) / fade, 0, 1)
                    data += (changed - data) * mix[:, None]
                target.seek(i)
                target.write(data)


def render(project: dict, instrument: dict, source: Path, dest: Path):
    """新建副本，保持原采样率、声道数和全曲帧数。每次只缓存本轨重复用到的音。"""
    path = config.find_soundfont()
    if not path:
        raise Unavailable("合拍需要本地乐队音源，请检查音源设置。")
    font = sf2.load(path)
    with sf.SoundFile(source) as audio:
        rate, channels = audio.samplerate, audio.channels
        frames = round(projectlib.total_duration(project) * rate)
        if abs(len(audio) - frames) > rate * .2:
            raise Unavailable("音轨时长已改变，请重新生成。")
        mono = audio.read(dtype="float32", always_2d=True).mean(axis=1)
    if not np.isfinite(mono).all():
        raise Unavailable("原音轨包含无效采样。")
    grid = pulse_plan(project, instrument)
    if not grid:
        raise Unavailable("当前音轨太短，无法形成一个拍点。")
    notes = arrange(project, instrument, mono, rate, grid)
    del mono
    track = np.zeros(frames, dtype=np.float32)
    library = instrument["library_key"]

    @lru_cache(maxsize=64)
    def sound(pitch, count, velocity):
        return _sound(font, library, rate, pitch, count, velocity)

    for note in notes:
        start = round(note.at * rate)
        velocity = 92 if note.gain >= .76 else 78 if note.gain >= .46 else 66
        wave = sound(note.pitch, max(1, round(note.length * rate)), velocity)
        target = track[start:start + len(wave)]
        target += wave[:len(target)] * note.gain
    sound.cache_clear()
    track = (_room(track, rate, channels, score.instrument_program(library)) if notes
             else np.repeat(track[:, None], channels, axis=1))
    _balance(track, grid, rate)
    cursor = 0.
    for i, sec in enumerate((project.get("formation") or {}).get("sections") or []):
        end = cursor + sec["duration"]
        if weight(instrument, i) <= .02:
            a, b = round(cursor * rate), round(end * rate)
            fade = min(a, round(rate * .015))
            track[a - fade:a] *= np.linspace(1., 0., fade)[:, None]
            track[a:b] = 0.
        cursor = end
    tail = min(frames, round(rate * .035))
    track[-tail:] *= np.linspace(1., 0., tail)[:, None]
    track /= max(1., np.max(np.abs(track)) / .92)
    with sf.SoundFile(dest, "w", rate, channels, subtype="PCM_16", format="WAV") as out:
        for i in range(0, frames, rate * 4):
            out.write(track[i:i + rate * 4])
