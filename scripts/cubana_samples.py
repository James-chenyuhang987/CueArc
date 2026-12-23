"""Offline sampler for Cubana. VSCO 2 Community Edition (CC0), WAV master branch."""
from fractions import Fraction
from functools import lru_cache
import re

import numpy as np
from scipy import signal
import soundfile as sf

# Path, release in seconds. Keep the actual attack and vibrato, never loop a short fragment.
DESKS = {
    'harp': ('Strings/Harp', .76),
    'cello': ('Strings/Cello Section/pizzT', .32),
    'pizzicato': ('Strings/Solo Contrabass/Pizz', .39),
    'violin': ('Strings/Violin Section/susVib', .14),
    'viola': ('Strings/Viola Section/susvib', .15),
    'flute': ('Woodwinds/Flute/susNV', .084),
    'oboe': ('Woodwinds/Oboe/Vib', .088),
    'clarinet': ('Woodwinds/Clarinet/susLong', .096),
    'bassoon': ('Woodwinds/Bassoon/sus', .092),
    'horn': ('Brass/F Horn/mute', .16),
    'percussion': ('Percussion', .13),
    'timpani': ('Percussion/Timpani', .72),
}


def zone(name, path):
    # A4=440 is named A3 in the orchestral sessions, A4 on the harp.
    if name == 'timpani':
        m = re.match(r'Timpani([12])_Hit_v1_rr1_', path.name)
        if m:
            return (41.43 if m[1] == '1' else 46.72, 1, path)
    elif name == 'percussion':
        if path.name in ('Tamb1-Hit_v1_rr1_Sum.wav', 'Tamb1-Hit_v1_rr2_Sum.wav', 'Tamb1-Roll_v1_rr1_Sum.wav'):
            return (54, 1, path)
    else:
        m = re.search(r'_([A-G])(#?)(\d)_(mf|mp|f|v1|v2)(?:_(?:1|[rR][rR]1|Main)(?:_sum)?)?\.wav$', path.name)
        if m:
            note, sharp, octave, layer = m.groups()
            key = 12*(int(octave)+(1 if name == 'harp' else 2)) + 'C D EF G A B'.index(note) + len(sharp)
            return (key, 2 if layer == 'v2' else 1, path)


class Orchestra:
    def __init__(self, library, rate):
        self.rate = rate
        self.samples = {}
        self.hit = 0
        for name, (directory, _) in DESKS.items():
            rows = [z for p in sorted((library/directory).glob('*.wav')) if (z := zone(name, p))]
            if not rows:
                raise ValueError(f"Missing VSCO samples for {name} in {directory}")
            self.samples[name] = rows

    @lru_cache(maxsize=128)
    def waveform(self, path, semitones, bowed):
        pcm, sr = sf.read(path, frames=240000, always_2d=True)
        x = pcm.mean(axis=1)
        # Remove recording lead-in. Locate the first sustained energy, not an isolated click.
        hop = sr//1000
        rms = np.sqrt(np.mean(x[:len(x)//hop*hop].reshape(-1, hop)**2, axis=1))
        envelope = np.convolve(rms, np.ones(8)/8, mode="same")
        start = np.flatnonzero(envelope > (.22 if bowed else .06)*envelope.max())[0]
        x = x[max(0, start-2)*hop:]
        ratio = Fraction(self.rate/sr * 2**(semitones/12)).limit_denominator(512)
        y = signal.resample_poly(x, ratio.numerator, ratio.denominator)
        # Level-match desks over a sounding 60 ms window. Leave the note's internal dynamics intact.
        size = round(.060*self.rate)
        blocks = y[:len(y)//size*size].reshape(-1, size)
        return y / np.sqrt(np.max(np.mean(blocks**2, axis=1)))

    def add(self, audio, offset, name, key, velocity, duration):
        rows = self.samples[name]
        if name == 'percussion':
            roll = duration > .4
            self.hit += not roll
            articulation = 'Roll' if roll else f'Hit_v1_rr{1+self.hit%2}'
            rows = [r for r in rows if articulation in r[2].name]
        layer = 2 if velocity >= 69 else 1
        root, _, path = min(rows, key=lambda r: (abs(r[0]-key), r[1] != layer))
        bowed = name in ('violin', 'viola')
        x = self.waveform(path, root-key, bowed)
        release = DESKS[name][1]
        n = min(len(x), len(audio)-offset, round((duration+release)*self.rate))
        t = np.arange(n)/self.rate
        # Slur adjacent bowed/wind notes, damp plucked notes more slowly.
        fade = min(release, .5*duration) if bowed else release
        tail = np.clip((n/self.rate-t)/fade, 0, 1)
        curve = np.sin(.5*np.pi*tail)**2
        curve *= np.sin(.5*np.pi*np.minimum(1, t/(.012 if bowed else .003)))**2
        if name in ('flute', 'oboe', 'clarinet', 'bassoon', 'horn', 'violin', 'viola'):
            u = np.minimum(1, t/duration)
            curve *= .87 + .18*np.sin(np.pi*u) - .04*u
        # Slow bow attacks would otherwise vanish on the triplets. Preserve the attack
        # shape and compensate only the energy lost to the short gate.
        note = x[:n] * curve
        if bowed or name == "percussion":
            target = .58 if bowed else .39
            note *= np.clip(target / np.sqrt(np.mean(note**2)), 1, 1.8 if bowed else 4)
        audio[offset:offset+n] += note * (velocity/75)**1.42
