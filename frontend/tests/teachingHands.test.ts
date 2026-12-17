import assert from "node:assert/strict";
import test from "node:test";
import { CameraIntentSource, type ConductSample, type TeachingHands } from "../src/lib/camera/cameraIntentSource";
import { TeachingHandTracker } from "../src/lib/camera/teachingHands";
import type { HandFrame, HandPoint } from "../src/lib/camera/handTracker";

const point = (x: number, y = .5, score = .95): HandPoint => ({ x, y, score, spread: .5 });
const left = point(.75, .625);
const right = point(.25, .375);

async function simulated(teachingHands?: TeachingHands) {
  const src = new CameraIntentSource({ teachingHands });
  let emit!: (frame: HandFrame) => void;
  src.tracker.onFrame = cb => { emit = cb; };
  src.tracker.start = async () => {};
  let t = 1000;
  let sample: ConductSample | undefined;
  src.onSample(s => { sample = s; });
  await src.start();
  const feed = (left: HandPoint | null, right: HandPoint | null, duplicate?: HandPoint) => {
    sample = undefined;
    emit({ t: t += 40, left, right, duplicate });
    return sample as ConductSample | undefined;
  };
  const hold = (left: HandPoint | null, right: HandPoint | null, duplicate?: HandPoint) => {
    for (let i = 0; i < 11; ++i) feed(left, right, duplicate);
  };
  return { src, feed, hold };
}

test("calibration requires two distinct, stable hands and corrects reversed labels", async () => {
  const { src, feed, hold } = await simulated("both");
  assert.equal(src.calibration, "right");
  hold(left, right);
  hold(left, null, right);
  hold(null, point(.8, .5, .52));
  assert.equal(src.calibration, "right");
  feed(right, null);
  feed(right, null);
  assert.ok(src.calibrationProgress > 0);
  feed(null, null);
  assert.equal(src.calibrationProgress, 0);
  hold(right, null);
  assert.equal(src.calibration, "left");
  hold(right, null);
  assert.equal(src.calibration, "left");
  hold(null, left);
  assert.equal(src.calibration, "ready");
  const sample = feed(right, left)!;
  assert.deepEqual(sample.beat, { x: .75, y: .625 });
  assert.deepEqual(sample.expr, { x: .25, y: .375 });
  assert.equal(src.lastFrame?.left, left);
  assert.equal(src.lastFrame?.right, right);
  src.restartCalibration();
  assert.equal(src.calibration, "right");
  assert.equal(src.lastFrame, null);
  assert.equal(feed(null, left), undefined);
  src.skipCalibration();
  assert.equal(src.calibration, "ready");
  assert.deepEqual(feed(null, left)?.expr, sample.expr);
  src.stop();
});

test("a left hand already visible when the camera opens cannot reverse a lesson", async () => {
  for (const mode of ["left", "both"] as const) {
    const { src, feed, hold } = await simulated(mode);
    hold(left, null);
    assert.equal(src.calibrationProgress, 0);
    assert.equal(src.calibration, "right");
    hold(null, right);
    assert.equal(src.calibration, "left");
    // The same hand changing labels on the right cannot complete the second step.
    hold(right, null);
    assert.equal(src.calibration, "left");
    hold(left, null);
    assert.equal(src.calibration, "ready");
    assert.deepEqual(feed(left, null)?.expr, { x: .25, y: .375 });
    assert.equal(feed(null, right)?.expr, null);
    assert.equal(src.lastFrame?.right, right);
    src.stop();
  }
});

test("the centre can confirm a normal label but cannot establish an inverted camera", async () => {
  const { src, feed, hold } = await simulated("both");
  hold(point(.5), null);
  assert.equal(src.calibration, "right");
  feed(right, null);
  feed(right, null);
  assert.ok(src.calibrationProgress > 0);
  feed(left, null);
  assert.equal(src.calibrationProgress, 0);
  hold(null, point(.49));
  assert.equal(src.calibration, "left");
  hold(point(.52), null);
  assert.equal(src.calibration, "ready");
  assert.equal(feed(left, right)?.expr?.x, .25);
  src.stop();
});

test("left-only practice reports the visible right hand but never scores its motion", async () => {
  const { src, feed, hold } = await simulated("left");
  src.skipCalibration();
  for (let i = 0; i < 80; i++) {
    const hand = point(.25, .45 + .2 * Math.sin(i * .5));
    const sample = feed(null, hand)!;
    assert.equal(src.lastFrame?.right, hand);
    assert.equal(src.lastFrame?.left, null);
    assert.equal(sample.expr, null);
    assert.equal(sample.beat, null);
    assert.equal(sample.ictus, false);
  }
  hold(null, null);
  // Outside calibration, crossing the centre does not change hand identity.
  for (const x of [.8, .65, .5, .45, .33, .2]) {
    const sample = feed(point(x), null)!;
    assert.equal(sample.expr?.x, 1 - x);
    assert.equal(sample.beat, null);
  }
  const both = feed(left, right)!;
  assert.equal(both.beat, null);
  assert.equal(both.expr?.x, .25);
  src.stop();
});

test("manual direction correction takes effect on the next frame and clears old tracks", async () => {
  const { src, feed, hold } = await simulated("left");
  src.swapCalibration();
  assert.equal(src.calibration, "right");
  src.skipCalibration();
  assert.equal(feed(null, left)?.expr, null);
  src.swapCalibration();
  assert.equal(src.lastFrame, null);
  assert.equal(feed(null, left)?.expr?.x, .25);
  assert.equal(feed(right, null)?.expr, null);
  src.swapCalibration();
  assert.equal(feed(left, null)?.expr?.x, .25);
  src.restartCalibration();
  hold(null, right);
  hold(left, null);
  assert.equal(src.calibration, "ready");
  assert.equal(feed(left, right)?.expr?.x, .25);
  src.stop();
});

test("a confirmed direction only survives in memory for the same camera", () => {
  const a = new TeachingHandTracker("both");
  a.useCamera("a");
  for (let t = 0; t < 400; t += 40) a.resolve({ t, left: right, right: null });
  for (let t = 400; t < 800; t += 40) a.resolve({ t, left: null, right: left });
  const b = new TeachingHandTracker("left");
  b.useCamera("a");
  b.reset("ready");
  assert.equal(b.resolve({ t: 1010, left: null, right: left }).left, left);
  b.useCamera("b");
  b.reset("ready");
  assert.equal(b.resolve({ t: 1020, left: left, right: null }).left, left);
});

test("an expressive hand never produces a beat, even with a long right-hand occlusion", async () => {
  for (const mode of ["left", "both"] as const) {
    const { src, feed } = await simulated(mode);
    src.skipCalibration();
    const first = feed(left, right)!;
    assert.equal(!!first.beat, mode === "both");
    for (let f = 0; f < 100; ++f) {
      const y = .45 + .15 * Math.cos(f * .36);
      const frame = feed(point(.75, y), null)!;
      assert.equal(frame.beat, null);
      assert.equal(frame.ictus, false);
      assert.equal(frame.expr?.y, 1 - y);
    }
    const lost = feed(null, null)!;
    assert.equal(lost.beat, null);
    assert.equal(lost.expr, null);
    assert.equal(feed(left, right)?.expr?.x, .25);
    src.stop();
  }
});

test("brief label swaps, duplicate labels, crossing and occlusion retain hand roles", async () => {
  const { src, feed } = await simulated("both");
  src.skipCalibration();
  feed(left, right);
  assert.deepEqual(feed(right, left)?.beat, { x: .75, y: .625 });
  assert.deepEqual(feed(left, null, right)?.expr, { x: .25, y: .375 });
  assert.equal(feed(null, left)?.beat, null);
  feed(null, null);
  assert.equal(feed(left, right)?.beat?.x, .75);
  for (const x of [.7, .62, .55, .5, .44, .36]) {
    const sample = feed(point(x), point(1 - x))!;
    if (x === .5) {
      assert.equal(sample.beat, null);
      assert.equal(sample.expr, null);
    } else {
      assert.ok(Math.abs(sample.beat!.x - x) < 1e-6);
      assert.ok(Math.abs(sample.expr!.x - (1 - x)) < 1e-6);
    }
  }
  src.stop();
});

test("right-hand rhythm and free conducting still work with a single visible hand", async () => {
  for (const mode of ["right", undefined] as const) {
    const { src, feed } = await simulated(mode);
    assert.equal(src.calibration, "ready");
    assert.deepEqual(feed(left, null)?.beat, { x: .25, y: .375 });
    assert.deepEqual(feed(left, right)?.beat, { x: .75, y: .625 });
    assert.equal(feed(null, null), undefined);
    src.stop();
  }
});
