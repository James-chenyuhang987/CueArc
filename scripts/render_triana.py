"""Rebuild the Triana teaching reduction: python -m scripts.render_triana FluidR3_GM.sf2.

Concert pitches, scientific octaves. Each token is an eighth unless suffixed
with :length. + joins simultaneous notes, - is a rest. See assets/repertoire.
"""
from fractions import Fraction
from pathlib import Path
import argparse
import json

import numpy as np
import soundfile as sf
from scipy import signal

from backend import midi_out, sf2

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "frontend/public/assets/triana"
RATE = 44100
BPM = 144
BARS = 44
EIGHTH = 30 / BPM
# GM program, relative mix, display name, role, stereo position
VOICES = {
    "flute": (73, .82, "长笛", "melody", -.31),
    "oboe": (68, .95, "双簧管", "melody", .18),
    "clarinet": (71, .72, "单簧管", "harmony", -.12),
    "bassoon": (70, .72, "大管", "bass", .31),
    "horn": (60, .74, "圆号", "harmony", -.45),
    "trumpet": (56, .53, "小号", "harmony", .27),
    "trombone": (57, .61, "长号", "bass", .44),
    "timpani": (47, .79, "定音鼓", "rhythm", -.08),
    "harp": (46, .75, "竖琴", "rhythm", -.57),
    "percussion": (0, .32, "打击乐", "rhythm", .51),
    "violins": (40, .86, "小提琴", "melody", -.49),
    "viola": (41, .82, "中提琴", "harmony", -.04),
    "cello": (42, .86, "大提琴", "bass", .38),
    "bass": (43, .76, "低音提琴", "bass", .22),
}
parts = {name: dict(channel=i, gm_program=program, notes=[])
         for i, (name, (program, *_)) in enumerate(VOICES.items())}


def pitch(note):
    if note.isdigit():  # GM drum key
        return int(note)
    return (int(note[-1]) + 1) * 12 + dict(C=0, D=2, E=4, F=5, G=7, A=9, B=11)[note[0]] + note.count('#') - note.count('b')


def play(voice, bar, line, velocity=80, *, start=0, step=1, gate=.93, transpose=0):
    pos = start
    for token in line.split():
        chord, _, length = token.partition(':')
        dur = float(length or step)
        if chord != '-':
            attack = velocity + (4 if pos == 0 else 1 if pos in (2, 4) else -2)
            if 32 <= bar <= 33:
                attack += round(((bar-32)*6+pos)*4)
            for note in chord.split('+'):
                key = pitch(note) + transpose
                assert 0 <= key < 128 and pos < 6 and 0 < attack <= 127, (voice, bar, token)
                parts[voice]['notes'].append((bar, pos/2+1, dur*gate/2, key, attack))
        pos += dur
    assert pos <= 6.001, (voice, bar, line, pos)


def gliss(voice, bar, line, velocity, start, length, transpose=0):
    play(voice, bar, line, velocity, start=start, step=length/len(line.split()), transpose=transpose)


# Printed p. 1. Harp sweep, grace notes, two dotted-quarter answers.
for m in (1, 3):
    for voice, shift in (("harp", -24), ("harp", 0), ("viola", 0)):
        gliss(voice, m, "D5 E5 F#5 G5 A5 B5 C6", 93, 0, 2, shift)
        play(voice, m, "D6:2", 98, start=2, transpose=shift)
    play("oboe", m, "B4+D5:6", 101)
    play("bassoon", m, "B3+D4:6", 90)
    play("trumpet", m, "D4+B4+D5:3", 106)
    play("trombone", m, "D3+B3+D4:6", 96)
    play("horn", m, "-:3 D4 E4 G4" if m == 1 else "B4:3 D4 E4 G4", 107, gate=.8)
    play("cello", m, "G2+D3+B3:2", 112)
    play("bass", m, "G1:4", 110)
    play("timpani", m, "G2:2", 116)
    for voice in ("cello", "bass"):
        play(voice, m+1, "A2:2 - D3:2", 99, transpose=-12 if voice == "bass" else 0)
    play("bassoon", m+1, "E3+C4:3 C4+E4:3", 87)
    play("oboe", m+1, "G4+C5:3 A4+D5:3", 95)
    play("horn", m+1, "A4:3 C5:3", 107, gate=.81)
    play("trombone", m+1, "E3+C4:3 D3+B3+D4:3", 95)
    play("timpani", m+1, "D3:2", 104, start=3)

for voice, shift in (("flute", 0), ("violins", 12), ("clarinet", -12)):
    for m, line in enumerate((
        "-:1.6 G5:.2 A5:.2 G5 D5 G5:2",
        "D5 G5 D5:2 G5 F#5",
        "E5:.2 F#5:.2 E5:1.6 D5 G5 D5 G5",
        "D5 G5 D5:2 G5 F#5",
        "E5:.2 F#5:.2 E5:.6 D#5 E5 F#5 F5 A5",
        "B5 C6 D6:4",
        "D6 C6 B5 A5 F5 E5",
        "E5 B4 A4 B4 A4 B4",
        "- B5 D6",
    ), 1):
        if voice == "violins" and m >= 6:
            break
        play(voice, m, line, 104 if m < 6 else 91, transpose=shift)

# Printed pp. 2-3. Wind song at 10, string reply and hairpin at 15.
play("violins", 6, "-:2 E5 G#5 A5 C6", 94)
play("violins", 7, "D6 C6 B5 A5 F5 E5", 96)
play("violins", 8, "E5:2 D5 E5 D5 E5", 86)
play("violins", 9, "D5", 85, gate=.55)
play("oboe", 5, "F#4+B4:4 C5+D#5:2", 93)
play("oboe", 6, "D5+F5:6", 92)
play("oboe", 7, "D5 C5 B4 A4 F4 E4", 87)
play("oboe", 8, "- B4 D4+A4 E4+B4 D4+A4 E4+B4", 78)
play("oboe", 9, "- E5+B5 D5+A5", 83, gate=.74)
for voice, lines in {
    "bass": ["B1:6", "E2:2", "A2:2", "D2:2", "-:4 D3"],
    "cello": ["B2:6", "E3:2", "A3:2", "D3:2", "B1+A2+F#3:2 - A3 D3 A2"],
    "bassoon": ["C4+G4:4 B3+D#4:2", "G#3+E4:6", "E4:4", "F#3+D4:6", "-:3 A3 D3"],
    "viola": ["E5 D#5 A5:2", "E3 B3 D4:4", "D4+E4:4", "C4:4", "A3+E4+C5:2"],
    "horn": ["B4:4 B3:2", "B3:6", "C4:4"],
    "trumpet": ["-:4 D#4+A4:2", "E4+G#4:4 - E5", "E4+A4+E5:5", "E5:5", "D4+G#4"],
    "trombone": ["B2+G#3:6", "E3:6", "A3+E4:6", "D3+A3+C4:6", "D3+A3+C4"],
    "timpani": ["B2:2", "-", "-:4 D3:2", "-", "D3:2"],
}.items():
    for m, line in enumerate(lines, 5):
        play(voice, m, line, 90 if m <= 6 else 76)

for voice, shift in (("flute", 0), ("clarinet", -12), ("bassoon", -24)):
    for m, line in enumerate(("- A5 B5 C6 D6 G6", "D6:.2 E6:.2 E6:2.6 D6 E6:2",
                              "E6 G6 E6:.2 F#6:.2 E6:.6 D6 C6 B5", "A5:2"), 10):
        play(voice, m, line, 81 if m < 12 else 76, transpose=shift, gate=.97 if m < 12 else .81)
for voice in ("cello", "bass", "timpani"):
    shift = -12 if voice == "bass" else 0
    if voice != "timpani":
        play(voice, 10, "D2:2", 78)
    play(voice, 12, "D3:2", 54, start=4, transpose=shift)
    play(voice, 13, "G2:2", 61, transpose=shift)
play("harp", 12, "D2+D3+E4+A4+C5+E5:2", 54, start=4)
play("harp", 13, "G2+G3+D4+B4+D5+G5:2", 58)
play("timpani", 14, "D3:2", 54, start=4)
for voice, lines in {
    "violins": ["- D4 E4 G4 B4 D5", "D5 C#5 D5 E5 F#5:2", "- B4 C#5 D5 F#5 C6",
                "A5 B5 G5 A5 F#5 B5", "A5 B5 G5 A5 F#5 B4", "A4 B4 A4:4"],
    "viola": ["B3+G4:2 -:2 G#4:2", "G4:2 B4:2 D5 C#5", "C#5 B4 F#4:4",
              "E4:4 D#4:2", "E4:4 D#4:2", "F#3+C4:6"],
    "cello": ["-:2 B3:4", "A3:2 G3:2 F#3:2", "-:2 B3:4", "A3:4 B3:2", "A3:4 B3:2", "D3:6", "-:4 D3:2"],
    "bass": ["G2:2", "-", "B1:2", "-", "-", "D2:6", "-:4 D2:2"],
}.items():
    for m, line in enumerate(lines, 13):
        play(voice, m, line, [53, 61, 72, 84, 71, 53, 48][m-13])
for voice in ("oboe", "clarinet"):
    play(voice, 15, "-:4 B4+F#5:2", 79)
    play(voice, 16, "C5+A5 B5 G5 A5 B4+F#5:2", 81)
    play(voice, 17, "C5+A5 B5 G5 A5 B4+F#5:2", 70)
for m in (16, 17):
    play("horn", m, "A3+E4:4 B3+D#4:2", 65)
    play("bassoon", m, "A3:4 B3:2", 73)
play("bassoon", 15, "B3:2", 76, start=4)
play("flute", 18, "-:3 E5 G5 C6", 57)
play("flute", 19, "E5+D6:3", 60)
play("oboe", 19, "-:3 E4 D4:2", 55)
play("clarinet", 18, "-:4 B4+D5:2", 56)
play("clarinet", 19, "B4+D5:3 D4 G4:2", 54)
play("bassoon", 18, "-:4 D4:2", 58)
play("bassoon", 19, "D4:3 B3 A3 D3", 57)
play("harp", 19, "-:4 D2+D3+D4:2", 53)

# Printed p. 4. Oboe cantabile, answered by flute.
for voice, lines in {
    "oboe": [
        "G4:3 B4 D5:2", "D5:2 F5:2 D5 E5", "B4:3 D5 E5:2",
        "E5:3 E5 F#5 G5", "F#5:3 E5 D5:2", "D5 E5 G5 A5 G5 A5",
        "E5:3 D5 E5 F#5", "E5 F#5 D5:3 E5", "D5:6",
        "G#4+E5:2 A4+C5:2 F#4+D5:2", "G#4+A4:3 C5 B4:2", "B4 C5 B4:3 A4",
    ],
    "viola": [
        "E4 D4 E4 D4 E4 F4", "B4 G#4 B4 G#4 B4 G#4", "- F4 E4:3 F4",
        "A4 B4 C5:4", "B4:6", "B4:2", "G4:6", "G4:2 F#4:4", "- B4 F#4 D4 B3 F#3",
        "E3:4 D3:2", "F4 E4 F4 E4 F4 E4", "E4 C4 E4 C4 E4 C4",
    ],
    "clarinet": [
        "-:2 A3:4", "A3+D4:6", "D4+F#4:2 D4+A4:4", "B3+D4:6", "G3+G4:2",
        "A4+C5:6", "F#4+A4:2", "F#4 A4 A4:2 G#4:2", "F#4+B4:6",
        "F#4+D5:2 A4+C5:2 E4+D5:2", "F#4+A4:2",
    ],
    "bassoon": ["D3:2 G3:4", "F3+G3:6", "A3:4", "-", "D3 E3 G3 A3 B3 D4",
                "D4:2", "D3 E3 G3 A3 B3 D4", "D4:2 C#4:4", "B3:6", "E3:2 A3:2 D3:2", "D3:6", "A3:4 D3:2"],
    "horn": ["-", "B2:6", "B2:2", "G3+B3:6", "G3+C4:6", "C4:6", "A3:6", "A3:2 G#3:4", "G#3+G#4:6"],
    "cello": ["G3:2", "-:4 E3:2", "A3:2", "A3:2", "D3 E3 G3 A3 B3 D4",
              "-:2 D3:2 D2:2", "D3 E3 G3 A3 B3 D4", "D3:2 G3:2 F#2:2", "B2:2",
              "E3:2 A3:2 D3:2", "-:2 E3:4", "C3+E3:4 D3:2"],
    "bass": ["G2:2", "-", "A2:2", "-", "D2:2", "-", "D2:2", "-:4 F#1:2", "B1:2",
             "E2:2 A2:2 D2:2", "E2:2", "-:4 D2:2"],
    "violins": ["G3+G4 -:4 E4", "E4 B4 G#4", "E4 A4 B4:2", "-:2 B4+D5:2 B5+D6:2",
                "G4:6", "-:2 B4+D5:2 B5+D6:2", "B4:6", "B4:2 B4+F#5:2 G#4+F#6:2", "A4:6",
                "B3+G#4+E5:2 G3+E4+C5:2 A3+D5:2", "-:2 G#3+D4:4", "-:2 A3+C4:4"],
}.items():
    for m, line in enumerate(lines, 20):
        short = (voice == "violins" and (m <= 22 or m == 29)) or (voice in ("bass", "cello") and m <= 29)
        play(voice, m, line, (66 if voice == "oboe" else 51) + (10 if m >= 26 else 0), gate=.48 if short else .96)

play("harp", 20, "G2+G3+G4:2", 65)
for m, line in enumerate(("- E6 G6 A6 G6 A6", "F#6:3 E6 F#6 G6", "F#6 G6 E6:3 F#6",
                          "E6:6", "G#5+E6:2 B5+D6:2 F#5+E6:2", "G#5+B5:2"), 25):
    play("flute", m, line, 58 if m < 29 else 79, gate=.97 if m < 29 else .58)

# Printed p. 5. cresc. molto, rising strings in double stops and ff winds.
for voice, low, high in (
    ("violins", "G3+G4 A3+A4 C#4+C#5 Eb4+Eb5 G4+G5 A4+A5", "C#4+C#5 D4+D5 E4+E5 G4+G5 A4+A5 C5+C6"),
    ("viola", "G3 A3 C#4 Eb4 G4 A4", "C#4 D4 E4 G4 A4 C5"),
    ("cello", "A2:4", "A3:4"), ("bass", "A1:2", "-"),
    ("oboe", "A4:4", "D4+A4:4"), ("clarinet", "C#4+A4:4", "F#3+D4:4"),
    ("bassoon", "A2+Eb3:4", "A3:4"), ("horn", "A3+Eb4+G4:4", "A3+D4+F#4:4"),
    ("trumpet", "A4:6", "A4:4"),
):
    play(voice, 32, low, 55)
    play(voice, 33, high, 55)
play("violins", 34, "D5+D6 E5+E6 G6:2", 112)
play("viola", 34, "F#5", 108)
play("cello", 34, "-:2 G3+E4:2", 106, gate=.47)
play("violins", 35, "D5+D6:2", 112, gate=.48)
play("viola", 35, "F#3+C4:2", 101, gate=.5)
for voice, shift in (("flute", 0), ("oboe", -12), ("clarinet", -12)):
    for m, line in enumerate(("-:2 G6:3.5 A6:.5", "G6:3.5 A6:.5 G6:2",
                             "G6:1.5 A6:.5 F#6:1.5 G6:.5 F6:1.5 G6:.5",
                             "E6:1.5 F#6:.5 D#6:1.5 F6:.5 D6:1.5 E6:.5", "B5:6", "B5:3"), 34):
        play(voice, m, line, 108, transpose=shift)
for voice, lines in {
    "horn": ["-:2 C4+F#4+A4:4", "C4+F#4+A4:4 C4+F#4+A4:2", "C4+A4:2 C#4+G#4:2 C4+G4:2",
             "B3+F#4:2 A#3+F4:2 A3+E4:2", "B3+D4+G4:6", "B3+D4+G4:3"],
    "trumpet": ["-:2 G4+B4+D5:4", "G4+B4+D5:4 G4+B4+D5:2", "G4+D5:2 C#5+F#5:2 C5+F5:2",
                "B4+E5:2 A#4+D#5:2 A4+D5:2", "G4+B4:6", "G4+B4:3"],
    "bassoon": ["-:2 G4:4", "G4:4 G4:2", "G4:2 G4:2 G4:2", "F#4:2 D#4:2 D4:2", "D4:6", "D4:3"],
}.items():
    for m, line in enumerate(lines, 34):
        play(voice, m, line, 102, gate=.85)
for voice, shift in (("violins", 0), ("viola", -12), ("cello", -24)):
    play(voice, 36, "-:2 C#5:2 F5:2", 105, transpose=shift, gate=.73)
    play(voice, 37, "G#5:2 A#5:2 C6:2", 109, transpose=shift, gate=.73)
for m in (36, 37):
    play("timpani", m, "D3 " * 12, 79, step=.5)
    play("percussion", m, "54+81:2 54+81:2 54+81:2", 99)
play("percussion", 34, "81:2", 99, start=2)
for m in (34, 35, 40, 41):
    start = 2 if m == 34 else 0
    play("percussion", m, "54 " * (12-start*2), 72, start=start, step=.5)
play("trombone", 38, "G2+D3+B3:2", 113)
play("bass", 38, "D2:2", 109)
play("timpani", 38, "D3:2", 115)
play("percussion", 38, "54+81", 110)
gliss("harp", 38, "D3 E3 F#3 G3 A3 B3 C4 D4 E4 F#4 G4 A4 B4 C5 D5", 101, 0, 6)
play("violins", 38, "-:3 D4 D5 D6", 99)
play("viola", 38, "-:2 D3 D4", 102)
play("cello", 38, "- D2 D3", 99)

# Printed p. 6. Last flourish, then the chromatic diminuendo to the
# downbeat of 44. Leave the next oboe solo out and let the hall decay.
gliss("harp", 39, "D4 E4 G4 C5 D5 E5 F#5 G5 A5 B5 C6 D6 E6 F#6", 99, 0, 6)
for voice, shift in (("violins", 0), ("viola", -12)):
    gliss(voice, 39, "D5 E5 F#5 G5 A5 B5 C6 D6 E6 F#6", 105, 2, 4, shift)
play("cello", 39, "D4 G4 D4 D4:2", 105, step=2/3)
play("percussion", 40, "49+81:3", 99)
play("timpani", 40, "D3:2", 110)
play("timpani", 42, "D3:2", 94)
play("percussion", 42, "54+81", 90)
for m, line in enumerate(("G6:2 - B5 Eb6 G6", "F6:2 - B5 Eb6 G6", "D4+D5:2"), 40):
    play("harp", m, line, 89)
for voice, lines in {
    "flute": ["Bb5+F6:3.5 C6:.5 Bb5+F6:2", "Bb5+F6:1.5 C6:.5 Bb5+F6:3.5 C6:.5",
              "E5+E6:2 Eb5+Eb6:2 D5+D6:2", "C#5+C#6:2 C5+C6:2 B4+B5:2", "A4+A5:2"],
    "oboe": ["F5+Bb5:3.5 C6:.5 F5+Bb5:2", "F5+Bb5:1.5 C6:.5 F5+Bb5:3.5 C6:.5",
             "E5+C6:2 Eb5:2 D5:2", "C#5+F#5:2 C5:2 B4:2", "A4+A5:2"],
    "clarinet": ["F5+Bb5:4 F5+Bb5:2", "F5+Bb5:2 F5+Bb5:4", "F#5:2 F5:2 E5:2",
                 "D#5:2 D5:2 C5:2", "A4+F#5:2"],
    "bassoon": ["G4:4 G4:2", "G4:2 G4:4", "E4+F#4:6", "D#4+F#4:6", "D3+F#4:2"],
    "horn": ["D4+F4+G4+Bb4:4 D4+F4+G4+Bb4:2", "D4+F4+G4+Bb4:2 D4+F4+G4+Bb4:4",
             "E4+G#4:6", "C#4+G4:6", "A3+F#4:2"],
    "trumpet": ["G4+Bb4+D5:4 G4+Bb4+D5:2", "G4+Bb4+D5:2 G4+Bb4+D5:4", "G4+Bb4+D5:2"],
    "violins": ["E6+G6:2", "F4+D5+Bb5+F5+F6:2", "B4+G#5+E5+E6:2"],
    "viola": ["Bb5:3.5 C6:.5 Bb5:2", "Bb5:1.5 C6:.5 Bb5:3.5 C6:.5", "C6:2"],
    "cello": ["-", "E4:2", "C4:2"],
}.items():
    for m, line in enumerate(lines, 40):
        play(voice, m, line, [103, 101, 90, 76, 63][m-40])
play("harp", 44, "D3+A3+D4+A4:2", 60)


# Tied notes cross the bar without a second attack. Both meters occupy
# three quarters, so the resulting sustain is already in MIDI units.
def tie(voice, bar, note):
    notes = parts[voice]["notes"]
    key = pitch(note)
    start = next(n for n in notes if n[0] == bar and n[1] == 1 and n[3] == key)
    prev = max((n for n in notes if n[0] == bar-1 and n[3] == key), key=lambda n: n[1])
    notes[notes.index(prev)] = (*prev[:2], 4-prev[1]+start[2], *prev[3:])
    notes.remove(start)


for voice, shift in (("flute", 0), ("clarinet", -12), ("bassoon", -24)):
    tie(voice, 12, str(pitch("E6")+shift))
for voice, shift in (("flute", 0), ("clarinet", -12), ("violins", 0)):
    if voice != "violins":
        tie(voice, 7, str(pitch("D6")+shift))
    tie(voice, 8, str(pitch("E5")+shift))
for n, note in ((21, "D5"), (23, "E5"), (25, "D5"), (31, "B4")):
    tie("oboe", n, note)
for voice in ("flute", "clarinet", "oboe"):
    tie(voice, 36, "G6" if voice == "flute" else "G5")
    tie(voice, 39, "B5" if voice == "flute" else "B4")
for voice in ("trumpet", "horn", "bassoon"):
    for note in {"trumpet": ["G4", "B4"], "horn": ["B3", "D4", "G4"], "bassoon": ["D4"]}[voice]:
        tie(voice, 39, note)


def add_note(audio, offset, font, bank, program, key, velocity, duration):
    # Follow the loop markers through the release, including for short grace
    # notes. Band-limited resampling keeps high strings free of folded partials.
    zones = font.zones(bank, program, key, velocity)
    if not zones:
        raise ValueError(f"Missing sample {bank}:{program}/{key}")
    for z in zones:
        release = max(.08, min(z.release, 1.8 if program in (46, 47) or bank else .48))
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


def mix_part(name, part, frames, font, rng):
    bank = 128 if name == "percussion" else 0
    program = part["gm_program"]
    if not font.has_preset(bank, program):
        raise ValueError("Use the full FluidR3_GM.sf2 bank")
    audio = np.zeros(frames)
    strings = program in (40, 41, 42, 43)
    section = np.zeros(frames) if strings else None
    for bar, beat, length, key, vel in part['notes']:
        offset = round(((bar-1)*6 + (beat-1)*2) * RATE * EIGHTH)
        duration = length * EIGHTH * 2
        if name == "harp":
            duration = max(.48, duration)
        add_note(audio, offset, font, bank, program, key, vel, duration)
        if strings:
            # Keep the solo attack; allow section bows to enter just behind it.
            add_note(section, offset+round(rng.uniform(.006, .016)*RATE), font, 0, 48, key, vel, duration)
    if strings:
        audio += section * (.86*np.linalg.norm(audio)/np.linalg.norm(section))
    cutoff = 8200 if strings or program in (56, 57, 60) else 16000
    audio = signal.sosfilt(signal.butter(2, [32, cutoff], fs=RATE, btype='bandpass', output='sos'), audio)
    rms = np.sqrt(np.mean(audio.reshape(-1, RATE//10)**2, axis=1))
    audio *= VOICES[name][1]/np.percentile(rms[rms > 1e-5], 94)
    eighths = np.arange(frames)/RATE/EIGHTH
    audio *= np.interp(eighths, [0, 48, 54, 84, 89, 92, 101, 114, 156, 185, 186, 198, 246, 258, 260],
                       [1, .92, 1, .94, 1.1, 1, .82, 1.06, 1, .91, .72, 1.05, 1, .68, .6])
    if name == "oboe":
        audio *= np.interp(eighths, [110, 114, 142, 148], [1, 1.28, 1.28, 1])
    audio += signal.oaconvolve(audio, room_response(rng))[:frames]
    return audio * np.clip((264-eighths)/2, 0, 1)


def render(soundfont):
    OUT.mkdir(exist_ok=True)
    grid = [dict(start_q=3*i, change=i < 5, beats_per_bar=6 if i in (1,3) else 3,
                 beat_unit=8 if i in (1,3) else 4) for i in range(BARS)]
    # Keep note lengths in quarters for synthesis. Convert only at the MIDI boundary.
    tracks = []
    for part in parts.values():
        notes = []
        for bar, beat, length, key, velocity in part["notes"]:
            scale = grid[bar-1]["beat_unit"]/4
            notes.append([bar, (beat-1)*scale+1, length*scale, key, velocity])
        tracks.append(dict(part, notes=notes))
    midi = midi_out.build_midi(tracks, bpm=BPM, beats_per_bar=3, end_beats=BARS*3, bar_grid=grid)
    (OUT/"triana.mid").write_bytes(midi)
    font = sf2.load(soundfont)
    frames = round(BARS*6*EIGHTH*RATE)
    rng = np.random.default_rng(1913)
    stems = {name: mix_part(name, part, frames, font, rng) for name, part in parts.items()}
    scale = .88 / np.max(np.abs(sum(stems.values())))
    for name, audio in stems.items():
        assert np.max(abs(audio*scale)) < 1
        sf.write(OUT/f"{name}.flac", audio*scale, RATE, subtype='PCM_16')
    manifest = dict(bpm=BPM, bars=BARS,
                    meters={i+1: f"{r['beats_per_bar']}/{r['beat_unit']}" for i, r in enumerate(grid) if r['change']},
                    voices=[dict(id=k, name=n, role=r, pan=p) for k, (_, _, n, r, p) in VOICES.items()])
    (ROOT/"frontend/src/lib/triana.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2)+"\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("soundfont", type=Path, help="Full FluidR3_GM.sf2")
    render(parser.parse_args().soundfont)
