"""Build one small PCM sample bank per web instrument from the bundled FluidR3 soundfont."""
import json
from pathlib import Path
import sys
import wave

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from backend import config, sf2

RATE = 32_000
FRAMES = RATE * 2


def sample(font, bank, program, pitch):
    # Bake loops at the original SF2 loop points. The browser only needs to shift
    # an anchor by at most two semitones and apply the score's note envelopes.
    raw = np.frombuffer(font._smpl, dtype="<i2")
    out = np.zeros(FRAMES)
    for zone in font.zones(bank, program, pitch, 96):
        cents = (pitch - zone.root_key) * zone.scale_tuning + zone.tune_cents
        step = (zone.sample_rate / RATE) * 2 ** (cents / 1200)
        pos = np.arange(FRAMES) * step + zone.start
        if zone.loop and zone.loop_end > zone.loop_start:
            wrap = pos >= zone.loop_end
            pos[wrap] = zone.loop_start + (pos[wrap] - zone.loop_start) % (zone.loop_end - zone.loop_start)
        inside = pos < zone.end - 1
        lo = pos[inside].astype(int)
        fraction = pos[inside] - lo
        out[inside] += zone.mono_gain * (raw[lo] * (1 - fraction) + raw[lo + 1] * fraction)

    # Balance the anchor notes before applying velocity and dynamics in the mix.
    peak = np.max(np.abs(out))
    if peak < 1:
        raise ValueError(f"Silent sample at {bank}:{program}, note {pitch}")
    rms = np.sqrt(np.mean(out[:RATE // 2] ** 2))
    out *= min(29_000 / peak, 5_000 / max(1, rms))
    return np.rint(out).astype("<i2").tobytes()


def main(site):
    instruments = json.loads((ROOT / "frontend/src/lib/webInstruments.json").read_text())
    if set(instruments) != set(config.INSTRUMENT_LIBRARY):
        raise ValueError("Update the web instrument list to match INSTRUMENT_LIBRARY")
    font = sf2.load(ROOT / "backend/soundfonts/orchestral.sf2")
    dest = site / "samples"
    dest.mkdir(parents=True, exist_ok=True)
    for key, instrument in instruments.items():
        spec = config.INSTRUMENT_LIBRARY[key]
        bank = sf2.DRUM_BANK if spec.get("percussion") else 0
        program = spec["gm_program"]
        if instrument["program"] != program or not font.has_preset(bank, program):
            raise ValueError(f"Missing or mismatched program for {key}")
        with wave.open(str(dest / (key + ".wav")), "wb") as output:
            output.setparams((1, 2, RATE, 0, "NONE", ""))
            for pitch in instrument["pitches"]:
                if not spec["range"][0] <= pitch <= spec["range"][1]:
                    raise ValueError(f"Note {pitch} out of range for {key}")
                output.writeframesraw(sample(font, bank, program, pitch))
    print(f"{len(instruments)} web instrument banks in {dest}")


if __name__ == "__main__":
    main(Path(sys.argv[1]))
