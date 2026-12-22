"""Chamber study of Falla's Cubana, printed pp. 8–9. See assets/repertoire/README.md.
Run with the full FluidR3_GM.sf2. Concert pitches, durations in eighth notes.
"""
import argparse
from fractions import Fraction
import json
from pathlib import Path

import numpy as np
from scipy import signal
import soundfile as sf

from backend import midi_out, sf2

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "frontend/public/assets/cubana"
BPM, RATE = 90, 48000
EIGHTH = 30 / BPM
# Follow the upper staff, including the opening 3/4 against 6/8.
METERS = ("3332223" "2323" "2332" "3332" "2232" "333")
BARS = len(METERS)
assert BARS == 26
# MIDI channel, program, name, role, pan, relative level
VOICES = {
    "piano": (0, 0, "钢琴", "melody", -.14, 1),
    "flute": (1, 73, "长笛", "melody", -.42, .43),
    "clarinet": (2, 71, "单簧管", "melody", .27, .53),
    "violin": (3, 40, "小提琴", "harmony", -.54, .42),
    "viola": (4, 41, "中提琴", "harmony", .12, .34),
    "cello": (5, 42, "大提琴", "bass", .42, .53),
    "pizzicato": (6, 45, "拨弦", "rhythm", .21, .46),
    "percussion": (9, 0, "沙槌与响棒", "rhythm", -.32, .095),
}
parts = {key: dict(channel=v[0], gm_program=v[1], notes=[]) for key, v in VOICES.items()}


def pitch(s):
    if s.isdigit():
        return int(s)
    return 12*(int(s[-1])+1) + dict(C=0, D=2, E=4, F=5, G=7, A=9, B=11)[s[0]] + s.count('#') - s.count('b')


def play(voice, bar, line, velocity, start=0, gate=.94):
    pos = start
    for i, token in enumerate(line.split()):
        chord, _, value = token.partition(':')
        length = Fraction(value or '1')
        if chord != '-':
            vel = velocity[i] if isinstance(velocity, list) else velocity
            for note in chord.split('+'):
                assert 0 < vel < 128 and 1 <= bar <= BARS
                parts[voice]['notes'].append((bar, float(pos), float(length)*gate, pitch(note), vel))
        pos += length
    assert pos <= 6, (bar, line, pos)


def piano(*args, **kwargs):
    play("piano", *args, **kwargs)


# Opening arabesque and its later returns. The triplet falls within one eighth.
for bar in (1, 3, 11, 16, 18):
    piano(bar, "- E4:1/3 C#4:1/3 A3:1/3 A3+C#4:4", [0, 62, 55, 48, 43])
    play("viola", bar, "-:2 F#3:2 E3:2", [0, 50, 44])
    if bar in (11, 16):
        piano(bar, "C#4+E4", 65, gate=.72)
    if bar < 4:
        piano(bar, "A2+E3:6", 50)
    if bar != 11:
        play("cello", bar, "A2:6", 47)
    play("pizzicato", bar, "-:3 E2 - " + ("A2" if bar in (11, 18) else "E1"), 55, gate=.55)
for bar in (2, 17):
    piano(bar, "- F#3:1/3 G#3:1/3 D4:1/3 G#3+D4+F#4:2 G#3+D4+F#4+B4:2", [0, 43, 46, 50, 57, 68])
    play("cello", bar, "B2:6", 49)
    play("clarinet", bar, "-:2 F#4:2 B4:2", [0, 44, 56])
    play("pizzicato", bar, "-:3 E2 - E1", 51, gate=.55)

# Cantando: melody over the triplet pickup, syncopated bass and inner replies.
for bar, line, curve in [
    (4, "- E4 F#4 G#4 F#4 G#4", [0, 67, 62, 69, 60, 59]),
    (5, "F#4:2 A4:2 G#4 A4", [56, 63, 66, 69]),
    (6, "B4:2 B4 D5:2 D5", [70, 74, 81, 85]),
    (7, "E5:2 E5:2", [89, 77]),
    (19, "- G4 A4 B4 A4 B4", [0, 79, 76, 81, 71, 68]),
    (20, "A4:2 C5:2 B4 C5", [69, 75, 69, 66]),
    (21, "D5:2 D5 F5:2 F5", [68, 70, 81, 82]),
    (22, "E5:2 G5:2", [85, 77]),
]:
    piano(bar, line, curve)
    play("clarinet" if bar < 8 else "flute", bar, line, [max(1, v-5) for v in curve], gate=.995)

for bar, line in {
    6: "- E4 F#4 G#4 F#4 G#4", 7: "A4 G#4 A4 E4 F#4 B3+A4",
    21: "- G4 A4 B4 A4 B4", 22: "C5 B4 C5 G4 A4 E4+C5",
}.items():
    piano(bar, line, [58, 55, 59, 64, 59, 55], gate=.83)

# Lower staff. Separate the sustained pairs from short off-beat bass strokes.
for bar, bass, turn, pad, answer in [
    (4, "B2", "E3 F#3 G#3", "E3+G#3", "D#4:2 D4:2"),
    (5, "A2", "E3 F#3 A3", "F#3+A3", "B#3:2 C#4:2"),
    (6, "B2", "E3 F#3 G#3", "E3+G#3", "D4:2 E4:2"),
    (7, "A2", "E3 F#3 A3", "E3+A3", "C#4:2 E4:2"),
    (9, "A2", "E3 G#3 C#4", "G#3+C#4", "G#4:2 A4 F#4"),
    (13, "Ab2", "Eb3 Ab3 C4", "Ab3+C4", "F4:2 Gb4 Db4"),
    (19, "D2", "G3 A3 B3", "G3+B3", "G#4:2 G4:2"),
    (20, "C3", "G3 A3 C4", "G3+C4", "D#4:2 E4:2"),
    (21, "D3", "G3 A3 B3", "G3+B3", "F4:2 G4:2"),
    (22, "C3", "G3 A3 C4", "G3+C4", "E4:2 G4:2"),
    (24, "C3", "G3 A3 C4", "G3+C4", "E4:2 G4:2"),
    (25, "D3", "G3 A3 B3", "G3+B3", "F4:2 D4 D#4"),
]:
    vel = {5: 54, 6: 67, 7: 75, 9: 56, 19: 70, 21: 69, 22: 76}.get(bar, 61)
    piano(bar, ' '.join(n+':1/3' for n in turn.split()), [vel-8, vel-4, vel], start=1)
    piano(bar, answer, vel+2, start=2)
    play("viola", bar, pad+":4", vel-4, start=2)
    low = "Eb2" if bar == 13 else "E2" if bar < 19 else "G2"
    last = "E3" if bar < 19 else "G3"
    play("pizzicato", bar, f"{bass} -:2 {low} - {last}", [vel+6, 0, vel, 0, vel-7], gate=.64)
    play("cello", bar, bass+":2", vel-5, gate=.82)

# Paired descending figures, varied chromatically. Split the upper and inner lines.
for bar, top, inner, bass, strength in [
    (8, "D6 E6 B5 D6 G#5 B5", "G#5 G5 F#5 F5 E5 D5", "B2 D5 E4 G#4 B3 E3", 71),
    (10, "D5 F#5 B4 D5 G#4 B4", "G#4 G4 F#4 F4 E4 D4", "B2 D4 E3 G#3 E3 E2", 77),
    (12, "Db6 Eb6 Bb5 Db6 G5 Bb5", "Ab5 G5 F#5 F5 Eb5 Db5", "Eb2+Bb2 Db5 Eb4 G4 Bb3 Eb3", 78),
    (15, "D5 F#5 B4 D5 G#4 B4", "G#4 G4 F#4 F4 E4 D4", "B2 D4 E3 G#3 B3 E3", 72),
    (23, "F6 G6 D6 F6 B5 D6", "C#6 C6 B5 A5 G5 F5", "D3 F5 G4 B4 D4 G3", 79),
]:
    curve = [strength+d for d in (4, 1, -4, -3, -12, -17)]
    piano(bar, top, curve, gate=.87)
    piano(bar, inner, [v-10 for v in curve])
    piano(bar, bass, [v-8 for v in curve])
    play("violin", bar, inner, curve, gate=.99)
    play("cello", bar, bass.split()[0].split("+")[0]+":3", strength-12)
    if bar in (8, 12, 23):
        play("flute", bar, top, [v-11 for v in curve])
    else:
        play("clarinet", bar, top, curve)

piano(9, "C#5+E5:2 E5:2", [58, 72])
play("violin", 9, "C#5:4", 61)
piano(13, "C5+Eb5:2 Eb5:2", [70, 65])
play("violin", 13, "C5:6", 64)
piano(14, "C5:4 Eb5:4/3 F5:1/3 Eb5:1/3", [58, 66, 67, 59])
play("violin", 14, "C5:4", 52)
piano(24, "E5+G5:2 A5:2 C5+E5+D6 A5", [73, 70, 76, 68])
piano(25, "C5+F5 G5 B4+F5+B5:2 B4+F5+A5:4/3 B5:1/3 A5:1/3", 71)
play("violin", 24, "G5:2 A5:2 D6 A5", 64)
play("violin", 25, "F5 G5 B5:2 A5:2", 62)
piano(26, "C5+E5+G5:2", 67, gate=.76)
piano(26, "E4 D4 C4 A3 G3 E3", [72, 66, 61, 56, 49, 40], gate=.98)
play("cello", 26, "C3:2", 57)
play("clarinet", 26, "E4 D4 C4 A3 G3 E3", [69, 64, 57, 51, 44, 36])

# Light maracas and claves echo the grouping without doubling every beat.
for bar in (4, 5, 6, 7, 8, 9, 10, 12, 15, 19, 20, 21, 22, 23, 24, 25):
    two = METERS[bar-1] == '2'
    play("percussion", bar, "70 70 70 70 70 70",
         [53, 28, 36, 48, 26, 32] if two else [50, 26, 40, 29, 44, 24], gate=.32)
    if bar in (6, 7, 21, 22):
        play("percussion", bar, "-:2 75 -:2 75", 36, gate=.38)


def add_note(audio, offset, font, bank, program, key, velocity, duration):
    # Follow the loop markers through the release, including for short grace
    # notes. Band-limited resampling keeps high strings free of folded partials.
    zones = font.zones(bank, program, key, velocity)
    if not zones:
        raise ValueError(f"Missing sample {bank}:{program}/{key}")
    for z in zones:
        release = max(.08, min(z.release, 1.8 if program == 0 or bank else .48))
        size = min(len(audio)-offset, round((duration+release)*RATE))
        cents = (key-z.root_key)*z.scale_tuning + z.tune_cents
        ratio = Fraction(RATE/z.sample_rate * 2**(-cents/1200)).limit_denominator(1024)
        pcm = np.frombuffer(font._smpl, dtype='<i2', count=z.end-z.start, offset=z.start*2)
        needed = int(size/ratio)+32
        if z.loop and z.loop_end > z.loop_start:
            loop_start, loop_end = z.loop_start-z.start, z.loop_end-z.start
            if needed > loop_end:
                pcm = np.concatenate([pcm[:loop_end], np.resize(pcm[loop_start:loop_end], needed-loop_end)])
        wave = signal.resample_poly(pcm[:needed].astype(float)/32768, ratio.numerator, ratio.denominator)[:size]
        t = np.arange(len(wave))/RATE
        held = np.minimum(t, duration)
        attack = np.clip((held-z.delay)/max(.003, z.attack), 0, 1)
        decay = np.clip((held-z.delay-z.attack-z.hold)/max(.001, z.decay), 0, 1)
        envelope = attack * 10**(-decay*z.sustain/200) * np.exp(-7*np.maximum(0, t-duration)/release)
        # Soften exposed note ends and let the cantabile winds bloom.
        if program in (68, 70, 71, 73) and duration > .32:
            envelope *= .88 + .16*np.sin(np.pi*held/duration)
        amplitude = z.mono_gain * sf2.centibels_to_gain(z.attenuation) * (velocity/127)**1.45
        audio[offset:offset+len(t)] += wave * amplitude * envelope


def room_response(rng):
    # Independent seats in the same hall. Short predelay, then a diffuse
    # tail with faster high frequency decay. No reflections before the attack.
    t = np.arange(round(1.5*RATE))/RATE
    noise = rng.standard_normal(len(t))
    dark = signal.sosfilt(signal.butter(2, 3600, fs=RATE, output='sos'), noise)
    tail = noise*np.exp(-12*t) + dark*np.exp(-4.8*t)
    tail *= np.clip((t-.029)/.04, 0, 1)
    tail *= .24/np.linalg.norm(tail)
    for ms, gain in [(19, .11), (31, -.09), (47, .08), (63, .07)]:
        tail[round((ms+rng.uniform(-2, 2))*RATE/1000)] += gain
    return tail


def render(soundfont):
    font = sf2.load(soundfont)
    rng = np.random.default_rng(1909)
    grid = [dict(start_q=3*i, change=i == 0 or METERS[i-1] != meter,
                 beats_per_bar=6 if meter == '2' else 3, beat_unit=8 if meter == '2' else 4)
            for i, meter in enumerate(METERS)]
    frames = round(BARS * 6 * EIGHTH * RATE)
    eighths = np.arange(frames) / (RATE * EIGHTH)
    # Written hairpins, a small breath before the responses, and a soft end
    # at the Poco rit. Keep all beat lengths unchanged in this study.
    expression = np.interp(eighths, [0, 5, 6, 11, 16, 23, 24, 35, 36, 41, 47, 53, 59, 65, 71,
                                    82, 84, 89, 95, 96, 101, 107, 121, 125, 126, 137, 149, 155, 156],
                           [.86, .67, .72, 1, .78, .9, .72, 1.13, 1.13, .86, .71, 1, .75, .74, .96,
                            .78, .94, .7, .75, .74, 1.06, .78, .91, 1.1, 1.09, .83, .94, .65, 0])
    tracks, stems = [], {}
    for name, part in parts.items():
        bank = 128 if name == "percussion" else 0
        program = part["gm_program"]
        if not font.has_preset(bank, program):
            raise ValueError("Requires complete FluidR3_GM.sf2")
        notes = []
        audio = np.zeros(frames)
        for bar, pos, length, key, velocity in part['notes']:
            # Convert the same eighth-note offsets to MIDI and audio frames.
            unit = grid[bar-1]["beat_unit"] / 8
            notes.append([bar, 1+pos*unit, length*unit, key, velocity])
            onset = ((bar-1)*6 + pos)*EIGHTH
            # Keep metric anchors exact. A few milliseconds of spread within
            # piano chords and between desks keep the attacks distinct.
            lag = 0 if pos == 0 else rng.uniform(-.004, .009)
            duration = length * EIGHTH
            if name == "piano":
                duration += .055 if length > .5 else .012
            add_note(audio, round((onset+lag)*RATE), font, bank, program, key, velocity, duration)
        tracks.append(dict(part, notes=notes))
        cutoff = 9700 if name in ("violin", "viola") else 17200
        audio = signal.sosfilt(signal.butter(2, [32, cutoff], fs=RATE, btype='bandpass', output='sos'), audio)
        rms = np.sqrt(np.mean(audio.reshape(-1, RATE//10)**2, axis=1))
        audio *= VOICES[name][-1] / np.percentile(rms[rms > 1e-5], 93)
        audio *= expression
        wet = signal.oaconvolve(audio, room_response(rng))[:frames]
        stems[name] = (audio + wet*(.66 if name == "piano" else .92)) * np.clip((BARS*6-eighths)/.65, 0, 1)
    OUT.mkdir(exist_ok=True)
    midi = midi_out.build_midi(tracks, bpm=BPM, beats_per_bar=3, end_beats=BARS*3, bar_grid=grid)
    (OUT/"cubana.mid").write_bytes(midi)
    # A shared gain preserves the balance at every setting of the left palm.
    scale = .86 / np.max(np.abs(sum(stems.values())))
    for name, audio in stems.items():
        assert 0 < np.max(abs(audio*scale)) < 1
        sf.write(OUT/f"{name}.flac", audio*scale, RATE, subtype='PCM_16')
    manifest = dict(bpm=BPM, bars=BARS, challenge=[5, 6],
                    meters={i+1: f"{r['beats_per_bar']}/{r['beat_unit']}" for i, r in enumerate(grid) if r['change']},
                    voices=[dict(id=k, name=n, role=r, pan=p) for k, (_, _, n, r, p, _) in VOICES.items()])
    (ROOT/"frontend/src/lib/cubana.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2)+"\n")


def check_assets():
    """Check the shipped files without loading the soundfont or regenerating them."""
    from backend.midi_in import parse

    manifest = json.loads((ROOT/"frontend/src/lib/cubana.json").read_text())
    midi = parse(OUT/"cubana.mid")
    assert midi.tempos == ((0, round(60_000_000/BPM)),)
    assert (manifest["bpm"], manifest["bars"]) == (BPM, BARS)
    assert midi.timesigs == tuple(
        ((int(bar)-1)*3*midi.division, *map(int, signature.split("/")))
        for bar, signature in manifest["meters"].items()
    )
    assert [v["id"] for v in manifest["voices"]] == list(parts)
    mix = np.zeros(round(BARS * 6 * EIGHTH * RATE))
    stereo = np.zeros((2, len(mix)))
    for track, voice in enumerate(manifest["voices"], 1):
        name = voice["id"]
        notes = sorted((n.tick, n.pitch, n.vel) for n in midi.notes if n.track == track)
        assert notes == sorted(
            (round(((bar-1)*6+pos)*midi.division/2), key, vel)
            for bar, pos, _, key, vel in parts[name]["notes"]
        ), name
        path = OUT/f"{name}.flac"
        audio, rate = sf.read(path)
        assert rate == RATE and audio.shape == mix.shape and sf.info(path).subtype == "PCM_16", name
        assert 0 < np.max(np.abs(audio)) < .999, name
        onset = np.flatnonzero(audio)[0]/rate
        assert abs(onset - notes[0][0]*60/(midi.division*BPM)) < .015, name
        mix += audio
        angle = (1+voice["pan"])*np.pi/4
        stereo[0] += audio*np.cos(angle)
        stereo[1] += audio*np.sin(angle)
    peak = np.max(np.abs(stereo))
    assert peak < 1 and np.max(np.abs(mix)) < 1
    start, end = manifest["challenge"]
    passage = mix.reshape(BARS, -1)[start-1:end]
    levels = 10*np.log10(np.mean(passage.reshape(-1, RATE)**2, axis=1))
    assert np.all(np.diff(levels) > 0) and levels[-1]-levels[0] > 3, levels
    print(f"{len(midi.notes)} notes, {len(midi.timesigs)-1} changes, {len(parts)} stems, "
          f"{len(mix)/RATE:g} s, stereo peak {peak:.3f}, crescendo dBFS {levels.round(1)}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("soundfont", nargs="?", type=Path, help="Full FluidR3_GM.sf2")
    parser.add_argument("--check", action="store_true", help="Verify existing assets only")
    args = parser.parse_args()
    if not args.check:
        if not args.soundfont:
            parser.error("provide a soundfont to render or use --check")
        render(args.soundfont)
    check_assets()
