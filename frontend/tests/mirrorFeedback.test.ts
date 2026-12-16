import assert from "node:assert/strict";
import test from "node:test";
import { MirrorTake, mirrorFeedback, type MirrorFrame } from "../src/lib/teaching/mirrorFeedback";

function frames(landings: number[], heights: number[], hand: MirrorFrame["hand"] = "right"): MirrorFrame[] {
  return Array.from({ length: (landings.at(-1)! + 120 - landings[0]) / 20 + 1 }, (_, index) => {
    const time = landings[0] + index * 20;
    const last = landings.findIndex(beat => beat >= time);
    const segment = last < 0 ? landings.length - 1 : Math.max(0, last - 1);
    const end = Math.min(segment + 1, landings.length - 1);
    const fraction = end === segment ? 0 : (time - landings[segment]) / (landings[end] - landings[segment]);
    const height = heights[segment] * (1 - fraction) + heights[end] * fraction + Math.sin(Math.PI * fraction) * .09;
    const ictus = landings.find(beat => time - beat === 120);
    return { t: time, hand, point: { x: .6, y: height }, ictusAt: ictus ?? null };
  });
}

test("mirror feedback looks up the actual landings instead of scoring the later confirmation frames", () => {
  const result = mirrorFeedback(frames([1000, 1500, 2000, 2500, 3000], [.28, .28, .28, .28, .28]));
  assert.ok(result);
  assert.equal(result.total, 100);
  assert.equal(result.beats, 5);
  assert.deepEqual(result.measures.map(m => m.score), [100, 100]);
});

test("mirror feedback separates rhythm from placement", () => {
  const uneven = [1000, 1300, 2200, 2560, 3320];
  const rhythm = mirrorFeedback(frames(uneven, [.32, .32, .32, .32, .32]))!;
  assert.ok(rhythm.measures[0].score < 75);
  assert.equal(rhythm.measures[1].score, 100);
  const height = mirrorFeedback(frames([1000, 1500, 2000, 2500, 3000], [.22, .34, .21, .35, .23]))!;
  assert.equal(height.measures[0].score, 100);
  assert.ok(height.measures[1].score < 75);
  assert.equal(height.total, Math.round((height.measures[0].score + height.measures[1].score) / 2));
});

test("mirror feedback needs four connected beats and discards unmeasured rounds", () => {
  const short = frames([1000, 1500, 2000], [.25, .25, .25]);
  assert.equal(mirrorFeedback([]), null);
  assert.equal(mirrorFeedback(short), null);
  assert.equal(mirrorFeedback([...short, ...frames([3500, 4000, 4500], [.25, .25, .25])]), null);
  assert.equal(mirrorFeedback([...short, ...frames([2140, 2640, 3140], [.25, .25, .25], "left")]), null);
  assert.equal(mirrorFeedback(short.map(f => ({ ...f, ictusAt: null }))), null);
});

test("the live counter and final rating agree through interruptions, repeated frames and hand changes", () => {
  const take = new MirrorTake();
  const record = (start: number, count: number, side: MirrorFrame["hand"] = "right") => {
    const beats = Array.from({length: count}, (_, i) => start + i * 500);
    for (const frame of frames(beats, beats.map(() => .25), side)) {
      take.push(frame);
      take.push(frame);
    }
  };
  record(1000, 3);
  assert.equal(take.beats, 3);
  assert.equal(take.finish(), null);
  record(3000, 2);
  assert.equal(take.beats, 2);
  record(3700, 5, "left");
  assert.equal(take.beats, 5);
  record(6100, 3);
  assert.equal(take.beats, 5);
  record(7800, 4);
  assert.equal(take.beats, 9);
  assert.equal(take.finish()?.beats, take.beats);
  assert.equal(take.finish()?.total, 100);
});
