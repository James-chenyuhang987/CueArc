"""共享的 WAV 读写/混音工具。

被两处使用：
  - synth.py 的程序化占位音频合成（原来私有实现，这里提炼成公共函数）。
  - project_gen.py 在调用 ACE-Step 的 lego 任务前，把项目里"已经生成的
    乐器"混音落地成一个临时 wav，作为 src_audio_path 传给模型。
"""
from __future__ import annotations

import io
import logging
import struct
import wave
from pathlib import Path
from typing import List, Sequence, Union

import numpy as np
import soundfile as sf

logger = logging.getLogger(__name__)


def project_wav(data: bytes, duration: float | None, *, source: str, allow_mp3: bool = False) -> bytes:
    """保留采样率和声道，转为 CueArc 混音器可读的 PCM16，并按项目时长裁剪。

    模型偶尔会返回接近满幅的峰值。逐轨播放时这类文件会在浏览器合奏或
    指挥调大力度时产生刺耳削波，所以只在峰值超过 0.98 时轻微留出 0.92 的
    余量，正常文件的动态范围保持不变。
    """
    with sf.SoundFile(io.BytesIO(data)) as src:
        formats = ("WAV", "WAVEX", "MP3") if allow_mp3 else ("WAV", "WAVEX")
        if not src.frames or src.format not in formats:
            raise ValueError(f"{source} 没有返回有效的音轨")
        frames = src.frames if duration is None else round(src.samplerate * duration)
        # 模型末帧按块量化，最多补齐 0.2 秒尾差。明显不足时不能把短曲当长曲循环。
        if frames - src.frames > src.samplerate * 0.2:
            raise ValueError(f"{source} 只返回了 {src.frames / src.samplerate:g} 秒音频，"
                             f"未达到乐曲的 {duration:g} 秒。请重试或改用写谱演奏。")
        samples = src.read(frames, dtype="float32", fill_value=0)
        peak = float(np.max(np.abs(samples))) if samples.size else 0.0
        if peak > 0.98:
            samples *= 0.92 / peak
        elif frames == src.frames and src.subtype == "PCM_16" and src.format == "WAV":
            return data
        out = io.BytesIO()
        sf.write(out, samples, src.samplerate,
                 format="WAV", subtype="PCM_16")
        return out.getvalue()


def mix_into(target: List[float], src: Sequence[float], offset: int = 0) -> None:
    """把 src 按 offset 累加进 target（原地修改）。"""
    end = min(len(target), offset + len(src))
    j = 0
    for i in range(offset, end):
        target[i] += src[j]
        j += 1


def wav_slice(source: Path, destination: Path, start: float, end: float, *,
              extend: float = 0, bar_seconds: float = 0) -> Path:
    """把参考音轨的同一段交给模型。按绝对帧位置切，不重复累加四舍五入误差。"""
    with sf.SoundFile(source) as f:
        begin, finish = round(start * f.samplerate), round(end * f.samplerate)
        f.seek(begin)
        chunk = f.read(finish - begin, dtype="int16")
        if len(chunk) != finish - begin:
            raise ValueError("参考音轨的长度不足，请重新生成对应声部。")
        if extend > 0 and len(chunk):
            # 只填模型额外需要的上下文。重复本段末尾一小节，不把下一个拍号的音乐带进来。
            bar = chunk[-max(1, round(bar_seconds * f.samplerate)):]
            extra = round((end - start + extend) * f.samplerate) - len(chunk)
            chunk = np.concatenate((chunk, np.resize(bar, (extra,) + chunk.shape[1:])))
        sf.write(destination, chunk, f.samplerate, subtype="PCM_16")
    return destination


def join_meter_spans(parts: list[tuple[float, bytes]]) -> bytes:
    """每项是截至该段末尾的绝对秒数和音频。接缝两侧各淡化 6 ms，保留落拍位置。"""
    if len(parts) == 1:
        return parts[0][1]
    output = io.BytesIO()
    with sf.SoundFile(io.BytesIO(parts[0][1])) as f:
        rate, channels = f.samplerate, f.channels
    with sf.SoundFile(output, mode="w", samplerate=rate, channels=channels, format="WAV", subtype="PCM_16") as dst:
        for i, (end, data) in enumerate(parts):
            frames = round(end * rate) - dst.tell()
            with sf.SoundFile(io.BytesIO(data)) as src:
                if (src.samplerate, src.channels) != (rate, channels) or src.frames < frames - 1:
                    raise ValueError("换拍前后的音频格式或长度不一致，请重试。")
                samples = src.read(frames, dtype="float32", fill_value=0, always_2d=True)
            size = min(len(samples) // 2, round(rate * .006))
            if size:
                ramp = np.linspace(0, 1, size, dtype="float32")[:, None]
                samples[:size] *= ramp
                samples[-size:] *= ramp[::-1]
            dst.write(samples)
    return output.getvalue()


def to_wav_bytes(samples: Sequence[float], sr: int, normalize: bool = True) -> bytes:
    """float 采样（约 -1..1）编码为 16-bit PCM mono WAV。

    `normalize=True`（默认，保持既有调用方行为）会把峰值拉到 0.9。

    **分声部渲染时必须传 False。** 逐轨归一化会把每条音轨都推到同一个响度，
    一件三角铁和铜管齐奏出来一样响，整个配器平衡当场作废 —— 而这个软件的
    卖点正是指挥能分别控制各个声部。M7 的符号渲染走固定增益，响度差异由
    力度（velocity）和声部基准音量决定。
    """
    gain = 1.0
    if normalize:
        peak = 0.0
        for s in samples:
            a = s if s >= 0 else -s
            if a > peak:
                peak = a
        gain = 0.9 / peak if peak > 1e-6 else 1.0
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        frames = bytearray()
        for s in samples:
            v = int(max(-1.0, min(1.0, s * gain)) * 32767)
            frames += struct.pack("<h", v)
        wf.writeframes(bytes(frames))
    return buf.getvalue()


def read_wav_samples(path: Union[str, Path]) -> tuple[List[float], int]:
    """读取 16-bit mono/stereo WAV，返回 (float 采样[-1,1] mono, sample_rate)。
    立体声会被降混为单声道。"""
    with wave.open(str(path), "rb") as wf:
        return _decode(wf)


def read_wav_bytes(data: bytes) -> tuple[List[float], int]:
    """同 `read_wav_samples`，但输入是内存里的 WAV 字节。

    渲染器返回的就是字节。为了混音再落一趟临时文件是白白多两次磁盘 IO，
    而练习曲一首要混五个声部。
    """
    with wave.open(io.BytesIO(data), "rb") as wf:
        return _decode(wf)


def _decode(wf: wave.Wave_read) -> tuple[List[float], int]:
    sr = wf.getframerate()
    n_channels = wf.getnchannels()
    raw = wf.readframes(wf.getnframes())
    total = struct.unpack("<" + "h" * (len(raw) // 2), raw)
    if n_channels == 1:
        samples = [v / 32767.0 for v in total]
    else:
        samples = []
        for i in range(0, len(total) - n_channels + 1, n_channels):
            frame = total[i:i + n_channels]
            samples.append((sum(frame) / len(frame)) / 32767.0)
    return samples, sr


def mix_wav_files(paths: Sequence[Union[str, Path]], out_path: Union[str, Path],
                   weights: Sequence[float] = None) -> Path:
    """将项目内的新旧 take 降混为单声道，按原时长对齐，为 LEGO 生成参考轨。"""
    paths = list(paths)
    if not paths:
        raise ValueError("mix_wav_files: no input paths")
    weights = list(weights) if weights else [1.0] * len(paths)

    tracks = []
    for path, weight in zip(paths, weights):
        try:
            samples, rate = sf.read(path, dtype="float32", always_2d=True)
        except (OSError, sf.LibsndfileError) as exc:
            logger.warning("mix_wav_files: 跳过无法读取的音频 %s (%s)", path, exc)
            continue
        if len(samples):
            tracks.append((samples.mean(axis=1), rate, weight))
    if not tracks:
        raise ValueError("mix_wav_files: 没有任何可读的 WAV 输入")

    # ACE-Step 输出 48 kHz，旧占位轨为 22.05 kHz。向最高采样率对齐，以免音高和时长改变。
    sample_rate = max(rate for _, rate, _ in tracks)
    total_frames = max(round(len(s) * sample_rate / rate) for s, rate, _ in tracks)
    mix = np.zeros(total_frames, dtype="float32")
    for samples, rate, weight in tracks:
        if rate != sample_rate:
            frames = round(len(samples) * sample_rate / rate)
            samples = np.interp(np.arange(frames) * (rate / sample_rate),
                                np.arange(len(samples)), samples)
        mix[:len(samples)] += samples * weight
    peak = np.max(np.abs(mix))
    if peak > 1e-6:
        mix *= 0.9 / peak

    out_path = Path(out_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    sf.write(out_path, mix, sample_rate, format="WAV", subtype="PCM_16")
    return out_path
