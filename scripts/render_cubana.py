"""Chamber study of Falla's Cubana, printed pp. 8–9. See assets/repertoire/README.md.
After Charles Anthony Johnson's 2025 orchestration, mm. 156–181 (CC BY 4.0). Concert pitches, durations in eighth notes.
"""
import argparse
from fractions import Fraction
import struct
import json
from pathlib import Path

import numpy as np
from scipy import signal
import soundfile as sf

from backend import midi_out
from scripts.cubana_samples import Orchestra

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "frontend/public/assets/cubana"
CREDIT = ("M. de Falla, Cubana (Cuatro piezas espanolas). Orchestration by Charles Anthony Johnson "
          "(2025), https://imslp.org/wiki/Special:ImagefromIndex/989527 CC BY 4.0 "
          "https://creativecommons.org/licenses/by/4.0/ . CueArc adaptation of mm. 156-181: "
          "reduced scoring, fixed tempo, edited dynamics and articulations. VSCO 2 CE (CC0).")
BPM, RATE = 90, 48000
EIGHTH = 30 / BPM
# Follow the upper staff, including the opening 3/4 against 6/8.
METERS = ("3332223" "2323" "2332" "3332" "2232" "333")
BARS = len(METERS)
assert BARS == 26
# MIDI channel, program, name, role, pan, relative level
VOICES = {
    "harp": (0, 46, "竖琴", "melody", -.48, .70),
    "flute": (1, 73, "长笛", "melody", -.26, .60),
    "oboe": (2, 68, "双簧管", "melody", .14, .72),
    "clarinet": (3, 71, "单簧管", "melody", -.11, .57),
    "bassoon": (4, 70, "大管", "melody", .29, .65),
    "horn": (5, 60, "弱音圆号", "harmony", -.35, .31),
    "violin": (6, 48, "小提琴组", "harmony", -.57, .67),
    "viola": (7, 48, "中提琴组", "harmony", .26, .48),
    "cello": (8, 45, "大提琴拨弦", "rhythm", .49, .56),
    "percussion": (9, 0, "铃鼓", "rhythm", .33, .115),
    "pizzicato": (10, 45, "低音提琴拨弦", "bass", .61, .52),
    "timpani": (11, 47, "定音鼓", "bass", -.06, .38),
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


# Johnson pp. 16 & 18. The same pickup changes colour on alternate bars.
for bar in (1, 3, 11, 16, 18):
    for voice, contour in [("viola", [0, 60, 54, 46, 43]),
                           ("harp", [0, 64, 57, 50, 45])]:
        play(voice, bar, "- E4:1/3 C#4:1/3 A3:1/3 C#4:4", contour)
    play("bassoon", bar, "- E4:1/3 C#4:1/3 A3:1/3 F#3:2 E3:2", [0, 69, 64, 59, 55, 48])
    play("harp", bar, "-:2 F#3:2 E3:2", [0, 55, 48])
    if bar in (11, 16):
        play("violin", bar, "E4", 56, gate=.69)
    if bar != 11:
        play("horn", bar, "A2:6", 47)
    play("cello", bar, "-:3 E3 - E2", 53, gate=.62)
    play("pizzicato", bar, "-:3 E2 - E1", 47, gate=.60)
for bar in (2, 17):
    for voice in ("clarinet", "viola", "harp"):
        play(voice, bar, "- F#3:1/3 G#3:1/3 D4:1/3 F#4:2 B4:2", [0, 46, 50, 56, 60, 71])
    play("horn", bar, "-:2 G#3+D4:2 G#3+D4:2", [0, 44, 54])
    play("cello", bar, "-:3 E3 - E2", 51, gate=.58)
    play("pizzicato", bar, "-:3 E2 - E1", 47, gate=.58)

# Cantando. The oboe carries the line, strings sustain across the harp attacks.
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
    play("oboe", bar, line, curve, gate=.98)
    play("violin", bar, line, [max(1, v-4) for v in curve], gate=.995)
    play("harp", bar, line, [max(1, v-10) for v in curve], gate=.88)

for bar, line in {
    6: "- E4 F#4 G#4 F#4 G#4", 7: "A4 G#4 A4 E4 F#4 B3+A4",
    21: "- G4 A4 B4 A4 B4", 22: "C5 B4 C5 G4 A4 E4+C5",
}.items():
    play("violin", bar, line, [54, 51, 55, 60, 55, 51], gate=.92)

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
    turn_line = ' '.join(n+':1/3' for n in turn.split())
    for desk in ("viola", "bassoon" if bar in (9, 24, 25) else "clarinet"):
        play(desk, bar, turn_line, [vel-9, vel-6, vel-3], start=1)
        play(desk, bar, answer, vel-3, start=2)
    play("horn", bar, pad+":4", vel-9, start=2)
    if bar in (4, 5, 6, 7, 19, 20, 21, 22):
        play("harp", bar, answer, vel-7, start=2)
    low = "Eb2" if bar == 13 else "E2" if bar < 19 else "G2"
    play("pizzicato", bar, f"{bass} -:2 {low} - {low}", [vel, 0, vel-4, 0, vel-11], gate=.64)
    play("cello", bar, f"{bass} -:2 {low} - {turn.split()[0]}", [vel, 0, vel-6, 0, vel-8], gate=.71)

# Paired descending figures, varied chromatically. Split the upper and inner lines.
for bar, top, inner, bass, strength in [
    (8, "D6 E6 B5 D6 G#5 B5", "G#5 G5 F#5 F5 E5 D5", "B2 D5 E4 G#4 B3 E3", 71),
    (10, "D5 F#5 B4 D5 G#4 B4", "G#4 G4 F#4 F4 E4 D4", "B2 D4 E3 G#3 E3 E2", 77),
    (12, "Db6 Eb6 Bb5 Db6 G5 Bb5", "Ab5 G5 F#5 F5 Eb5 Db5", "Eb2+Bb2 Db5 Eb4 G4 Bb3 Eb3", 78),
    (15, "D5 F#5 B4 D5 G#4 B4", "G#4 G4 F#4 F4 E4 D4", "B2 D4 E3 G#3 B3 E3", 72),
    (23, "F6 G6 D6 F6 B5 D6", "C#6 C6 B5 A5 G5 F5", "D3 F5 G4 B4 D4 G3", 79),
]:
    curve = [strength+d for d in (4, 1, -4, -3, -12, -17)]
    # Winds and strings take turns answering one another (Johnson p. 17).
    wind = bar in (8, 12, 23)
    play("flute" if wind else "violin", bar, top, curve, gate=.92)
    play("oboe" if wind and bar != 23 else "violin", bar, inner, [v-6 for v in curve])
    play("harp", bar, bass, [v-7 for v in curve], gate=.87)
    play("pizzicato", bar, bass.split()[0].split("+")[0]+":2", strength-14)
    if bar in (8, 23):
        play("clarinet", bar, "- " + " ".join(bass.split()[1:]), [v-9 for v in curve])
    elif not wind:
        play("viola", bar, "- " + " ".join(bass.split()[1:5]), [v-9 for v in curve])

play("flute", 9, "E5:2 E5:2", [61, 72])
play("oboe", 9, "C#5:4", 57)
play("flute", 13, "Eb5:2 Eb5:2", [68, 63])
play("oboe", 13, "C5:4", 57)
play("viola", 14, "C5:4", 68, gate=1)
play("violin", 14, "-:4 Eb5:4/3 F5:1/3 Eb5:1/3", [0, 72, 72, 65])
play("flute", 24, "E5+G5:2 A5:2 C5+E5+D6 A5", [73, 70, 69, 65])
play("flute", 25, "C5+F5 G5 B4+F5+B5:2 B4+F5+A5:4/3 B5:1/3 A5:1/3", 64)
play("flute", 26, "C5+E5+G5:2", 58, gate=.72)
for voice in ("clarinet", "viola", "harp"):
    play(voice, 26, "E4 D4 C4 A3 G3 E3", [69, 64, 59, 51, 44, 36])

# Tambourine backbeats in three, a brushed roll on the second compound beat.
for bar in range(1, BARS+1):
    vel = 38 if bar in (1, 3, 11, 14, 16, 18, 26) else 52
    if METERS[bar-1] == '2':
        play("percussion", bar, "-:3 54:2", vel+9, gate=.82)
    else:
        play("percussion", bar, "-:2 54 - 54", [0, vel, 0, vel-6], gate=.57)
for bar in (1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 15, 16, 17, 18):
    play("timpani", bar, "A2" if bar not in (3, 4, 6, 8, 10, 15, 18) else "E2", 45, gate=.73)


def room_response(rng, name):
    # Independent seats in the same hall. Short predelay, then a diffuse
    # tail with faster high frequency decay. No reflections before the attack.
    t = np.arange(round(1.5*RATE))/RATE
    noise = rng.standard_normal(len(t))
    # Keep low percussion out of the long tail. Rear desks are closer to the back wall.
    rear = name in ("timpani", "percussion", "horn", "bassoon")
    lower = 180 if name in ("pizzicato", "timpani", "cello") else 95
    dark = signal.sosfilt(signal.butter(2, [lower, 3400], btype="bandpass", fs=RATE, output='sos'), noise)
    tail = .45*noise*np.exp(-13*t) + dark*np.exp(-5.6*t)
    tail *= np.clip((t-(.024 if rear else .036))/.038, 0, 1)
    tail *= .24/np.linalg.norm(tail)
    for ms, gain in [(19, .11), (31, -.09), (47, .08), (63, .07)]:
        delay = ms + rng.uniform(-2, 2) - (5 if rear else 0)
        tail[round(delay*RATE/1000)] += gain
    return tail


def render(library):
    orchestra = Orchestra(library, RATE)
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
        notes = []
        audio = np.zeros(frames)
        for bar, pos, length, key, velocity in part['notes']:
            # Convert the same eighth-note offsets to MIDI and audio frames.
            unit = grid[bar-1]["beat_unit"] / 8
            notes.append([bar, 1+pos*unit, length*unit, key, velocity])
            onset = ((bar-1)*6 + pos)*EIGHTH
            # Every conducted pulse stays on the sample grid, including beat 2 in 6/8.
            anchor = pos % (3 if METERS[bar-1] == "2" else 2) == 0
            lag = 0 if anchor else rng.uniform(-.003, .006)
            offset = round((onset+lag)*RATE)
            assert abs(offset/RATE - onset) <= (.5/RATE if anchor else .0061)
            orchestra.add(audio, offset, name, key, velocity, length * EIGHTH)
        tracks.append(dict(part, notes=notes))
        cutoff = 9700 if name in ("violin", "viola") else 17200
        audio = signal.sosfilt(signal.butter(2, [32, cutoff], fs=RATE, btype='bandpass', output='sos'), audio)
        audio *= VOICES[name][-1] * expression
        wet = signal.oaconvolve(audio, room_response(rng, name))[:frames]
        stems[name] = (audio + wet*(.48 if name == "harp" else .64)) * np.clip((BARS*6-eighths)/.65, 0, 1)
    OUT.mkdir(exist_ok=True)
    midi = midi_out.build_midi(tracks, bpm=BPM, beats_per_bar=3, end_beats=BARS*3, bar_grid=grid)
    # Include the credit on the tempo track even when the MIDI is shared alone.
    text = CREDIT.encode("ascii")
    event = bytes([0, 255, 1]) + midi_out.vlq(len(text)) + text
    assert midi[14:18] == b"MTrk"
    length = struct.unpack(">I", midi[18:22])[0]
    (OUT/"cubana.mid").write_bytes(midi[:18] + struct.pack(">I", length+len(event)) + event + midi[22:])
    # A shared gain preserves the balance at every setting of the left palm.
    scale = .86 / np.max(np.abs(sum(stems.values())))
    for name, audio in stems.items():
        assert 0 < np.max(abs(audio*scale)) < 1
        with sf.SoundFile(OUT/f"{name}.flac", "w", RATE, 1, subtype="PCM_16") as stem:
            stem.comment = CREDIT
            stem.title = "Cubana - " + name
            stem.write(audio*scale)
    manifest = dict(bpm=BPM, bars=BARS, challenge=[5, 6],
                    meters={i+1: f"{r['beats_per_bar']}/{r['beat_unit']}" for i, r in enumerate(grid) if r['change']},
                    voices=[dict(id=k, name=n, role=r, pan=p) for k, (_, _, n, r, p, _) in VOICES.items()])
    (ROOT/"frontend/src/lib/cubana.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2)+"\n")


def check_assets():
    """Check the shipped files without loading the library or regenerating them."""
    from backend.midi_in import parse

    manifest = json.loads((ROOT/"frontend/src/lib/cubana.json").read_text())
    midi = parse(OUT/"cubana.mid")
    assert CREDIT.encode("ascii") in (OUT/"cubana.mid").read_bytes()
    assert midi.tempos == ((0, round(60_000_000/BPM)),)
    assert (manifest["bpm"], manifest["bars"]) == (BPM, BARS)
    assert midi.timesigs == tuple(
        ((int(bar)-1)*3*midi.division, *map(int, signature.split("/")))
        for bar, signature in manifest["meters"].items()
    )
    # Each time signature in the UI and MIDI must match the conductor's score.
    assert manifest["meters"] == {str(i+1): "6/8" if meter == "2" else "3/4"
                                  for i, meter in enumerate(METERS) if not i or METERS[i-1] != meter}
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
        with sf.SoundFile(path) as stem:
            assert stem.comment == CREDIT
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
    parser.add_argument("library", nargs="?", type=Path, help="VSCO-2-CE sample directory")
    parser.add_argument("--check", action="store_true", help="Verify existing assets only")
    args = parser.parse_args()
    if not args.check:
        if not args.library:
            parser.error("provide a sample directory to render or use --check")
        render(args.library)
    check_assets()
