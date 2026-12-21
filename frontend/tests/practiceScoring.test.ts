import assert from "node:assert/strict";
import { test } from "node:test";
import { lessonPointAt } from "../src/lib/teaching/wristPatterns";
import { SessionRecorder, splitBars, type RecordedFrame, type Recording } from "../src/lib/teaching/recorder";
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

function fullPhrase(meter: 2 | 3 | 4, bars: number): Recording {
  const frames = Array.from({ length: bars * meter * 32 }, (_, i) => {
    const t = grid.originPerf + i / 32 * beatMs;
    const ictus = i % 32 === 0;
    return { t, beat: lessonPointAt(meter, i / 32), expr: null, ictus, ictusAt: ictus ? t : null, effort: .4 };
  });
  return { frames, grid: { ...grid, meter }, startedAt: 0, endedAt: grid.originPerf + bars * meter * beatMs };
}

test("the exact classroom and exam guide earns full shape marks including the final bar", () => {
  for (const meter of [2, 3, 4] as const) {
    const rec = fullPhrase(meter, 8);
    const score = scoreSession(rec, { meter, totalBeats: meter * 8, rubric: [{ dimension: "patternShape", weight: 1 }] });
    assert.equal(score.total, 100);
    assert.equal(score.bars, 8);
    assert.equal(splitBars(rec).length, 8);
  }
});

test("a missed downbeat never merges adjacent bars or credits a partial final bar", () => {
  const rec = fullPhrase(2, 4);
  const downbeats = [0, 2, 3].map(bar => ({ bar, t: grid.originPerf + bar * 2 * beatMs }));
  const bars = splitBars(rec, downbeats);
  assert.deepEqual(bars.map(b => b.points.length), [64, 64, 64, 64]);
  rec.frames.splice(-16);
  assert.deepEqual(splitBars(rec, downbeats).map(b => b.index), [0, 1, 2]);
});

test("live exam counter ignores count-in gestures, accepts an early first beat and resets", () => {
  const recorder = new SessionRecorder();
  const intent = { effort: 1, beatPulse: 1, tempoRatio: 1, emphasis: { melody: 0, harmony: 0, bass: 0 },
    density: 1, stillness: 0, expression: null };
  recorder.start(grid);
  const beats = record([-3, -2, -1, -.15], 0).frames;
  for (const beat of beats.slice(0, -1)) recorder.push({ ...beat, intent });
  assert.equal(recorder.ictusCount, 0);
  assert.equal(recorder.lastIctusAt, null);
  recorder.push({ ...beats[3], intent });
  assert.equal(recorder.ictusCount, 1);
  assert.equal(recorder.lastIctusAt, beats[3].t);
  recorder.stop();
  recorder.start(grid);
  assert.equal(recorder.ictusCount, 0);
  assert.equal(recorder.lastIctusAt, null);
});
