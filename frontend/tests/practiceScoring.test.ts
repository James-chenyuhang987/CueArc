import assert from "node:assert/strict";
import { test } from "node:test";
import type { RecordedFrame, Recording } from "../src/lib/teaching/recorder";
import { scoreSession } from "../src/lib/teaching/scoring";

const grid = { originPerf: 3000, bpm: 100, meter: 4 };
const beatMs = 60000 / grid.bpm;
const totalBeats = 80;
const options = { meter: 4 as const, totalBeats, rubric: [{ dimension: "ictusTiming" as const, weight: 1 }] };

function record(beats: number[], endBeat: number): Recording {
  const frames: RecordedFrame[] = beats.map(beat => {
    const t = grid.originPerf + beat * beatMs;
    return { t, ictusAt: t, ictus: true, beat: { x: 0.5, y: 0.5 }, expr: null, effort: 1 };
  });
  return { grid, frames, startedAt: 0, endedAt: grid.originPerf + endBeat * beatMs };
}

test("an 80-beat exam excludes the count-in and the beat after the score", () => {
  const beats = Array.from({ length: totalBeats + 5 }, (_, i) => i - 4);
  const score = scoreSession(record(beats, totalBeats + 0.1), options);
  assert.deepEqual(score.beats, { expected: 80, detected: 80, matched: 80 });
  assert.equal(score.total, 100);
});

test("early practice scores only beats reached and accepts a slightly early first beat", () => {
  const score = scoreSession(record([-2, -1, -0.1, 1, 2, 3], 3.8), options);
  assert.deepEqual(score.beats, { expected: 4, detected: 4, matched: 4 });
});
