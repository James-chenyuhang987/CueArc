import assert from "node:assert/strict";
import test from "node:test";
import { CameraIntentSource, type ConductSample, type TeachingHands } from "../src/lib/camera/cameraIntentSource";
import { calibratedFrame, TeachingHandTracker } from "../src/lib/camera/teachingHands";
import type { HandFrame, HandPoint } from "../src/lib/camera/handTracker";

const point = (x: number, y = .5, score = .95): HandPoint => ({ x, y, score, spread: .5 });
const left = point(.75, .625);
const right = point(.25, .375);

async function simulated(teachingHands?: TeachingHands, deviceId?: string, liveScoring = false) {
  const src = new CameraIntentSource({ teachingHands, liveScoring });
  if (deviceId) Object.defineProperty(src.tracker, "deviceId", { value: deviceId });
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

test("one calibration applies to the same camera in play, composition and free conducting", async () => {
  const id = "reversed camera";
  const lesson = await simulated("both", id);
  lesson.hold(right, null);
  lesson.hold(null, left);
  assert.equal(lesson.src.calibration, "ready");
  lesson.src.stop();
  const input = { t: 1000, left: right, right: left, capturedAt: 976 };
  const game = new TeachingHandTracker("both");
  game.useCamera(id, "ready");
  const expected = { ...input, left, right };
  assert.deepEqual(game.resolve(input), expected);
  assert.deepEqual(calibratedFrame(input, id), expected);
  assert.equal(calibratedFrame(input, "a different camera"), input);
  assert.equal(calibratedFrame(input), input);
  const free = await simulated(undefined, id);
  assert.equal(free.feed(right, left)?.beat?.x, .75);
  free.src.setOptions({ swapHands: true });
  assert.equal(free.feed(right, left)?.beat?.x, .25);
  free.src.setRegion("right");
  assert.equal(free.feed(right, left)?.beat?.x, .75);
  free.src.stop();
  const correction = await simulated("left", id);
  correction.src.skipCalibration();
  correction.src.swapCalibration();
  assert.equal(calibratedFrame(input, id), input);
  correction.src.stop();
});

test("preview markers survive brief gaps without entering the beat or expression samples", async () => {
  for (const mode of ["both", "left"] as const) {
    const { src, feed } = await simulated(mode);
    src.skipCalibration();
    feed(left, right);
    const time = src.lastFrame!.t;
    const lost = feed(null, null)!;
    assert.equal(lost.beat, null);
    assert.equal(lost.expr, null);
    assert.equal(lost.ictus, false);
    assert.equal(src.lastFrame?.left, null);
    assert.equal(src.previewFrame(time + 110)?.left, left);
    assert.equal(src.previewFrame(time + 110)?.right, mode === "both" ? right : null);
    assert.equal(src.previewFrame(time + 141)?.left, null);
    assert.equal(src.previewFrame(time + 400), null);
    feed(left, right);
    src.swapCalibration();
    feed(null, null);
    assert.equal(src.previewFrame(src.lastFrame!.t)?.left, null);
    src.stop();
  }
});

test("a briefly held marker cannot cross into the inactive half of a preview", async () => {
  const { src, feed } = await simulated("both");
  src.skipCalibration();
  feed(left, right);
  src.setRegion("right");
  feed(left, right);
  const shown = src.previewFrame(src.lastFrame!.t);
  assert.equal(shown?.left, null);
  assert.equal(shown?.right, right);
  src.stop();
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

test("one tracked palm anchors a new or returning hand even when both labels match", () => {
  for (const [first, second] of [[left, right], [right, left]]) {
    const tracker = new TeachingHandTracker("both");
    tracker.reset("ready");
    tracker.resolve({ t: 0, left: null, right: point(.25, .39) });
    const joined = tracker.resolve({ t: 40, capturedAt: 20, left: null, right: first, duplicate: second });
    assert.deepEqual(joined, { t: 40, capturedAt: 20, left, right });

    // After a manual correction the raw labels are reversed. Only the left track survives.
    tracker.swapDirection();
    tracker.resolve({ t: 80, left: right, right: left });
    tracker.resolve({ t: 440, left: null, right: point(.75, .61) });
    const returned = tracker.resolve({ t: 480, capturedAt: 460, left: null, right: first, duplicate: second });
    assert.deepEqual(returned, { t: 480, capturedAt: 460, left, right });
  }
});

test("duplicate labels need a recent unambiguous match to two distinct palms", () => {
  for (const [t, a, b] of [
    [40, point(.26, .38), point(.29, .46)], // two detections of the same palm
    [40, point(.17, .375), point(.33, .375)], // equally likely matches
    [40, point(.48, .375), left], // neither close to the last position
    [400, right, left], // expired
  ] as const) {
    const tracker = new TeachingHandTracker("both");
    tracker.reset("ready");
    tracker.resolve({ t: 0, left: null, right });
    const frame = tracker.resolve({ t, capturedAt: t - 15, left: null, right: a, duplicate: b });
    assert.deepEqual(frame, { t, capturedAt: t - 15, left: null, right: null });
  }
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

test("live single-hand guidance mirrors the active hand, dual roles stay fixed through occlusion", async () => {
  const { src, feed, hold } = await simulated(undefined, undefined, true);
  assert.equal(feed(left, null)?.beatSide, "left");
  assert.equal(src.conductingLeft, true);
  hold(left, right);
  assert.equal(src.requiresBeatHand, true);
  assert.equal(src.conductingLeft, false);
  for (let i = 0; i < 110; i++) {
    assert.equal(feed(point(.75, .5 + .15 * Math.cos(i * .45)), null), undefined);
  }
  assert.equal(src.model.lastIctusAt, 0);
  assert.equal(feed(left, right)?.beatSide, "right");
  src.setOptions({ swapHands: true });
  assert.equal(src.conductingLeft, true);
  assert.equal(feed(null, right), undefined);
  assert.equal(feed(left, null)?.beatSide, "left");
  src.stop();
});

test("the live stage does not exchange the hands when two labels flip mid-gesture", async () => {
  const { src, feed, hold } = await simulated(undefined, undefined, true);
  hold(left, right);
  const reversed = feed(right, left);
  assert.deepEqual(reversed?.beat, { x: .75, y: .625 });
  assert.deepEqual(reversed?.expr, { x: .25, y: .375 });
  assert.equal(feed(left, null), undefined);
  src.stop();
});

test("changing the active half keeps both hand roles, including when beating with the left", async () => {
  const { src, feed, hold } = await simulated(undefined, undefined, true);
  hold(left, right);
  src.setRegion("left");
  assert.equal(feed(left, right), undefined);
  assert.equal(src.conductingLeft, false);
  assert.equal(src.lastFrame?.left, left);
  assert.equal(src.lastFrame?.right, null);
  src.setRegion("right");
  assert.equal(feed(left, right)?.beatSide, "right");
  src.setOptions({ swapHands: true });
  assert.equal(feed(left, right), undefined);
  src.setRegion("left");
  assert.equal(feed(left, right)?.beatSide, "left");
  src.setRegion("full");
  assert.equal(feed(left, right)?.bothVisible, true);
  src.stop();
});

test("the live score updates before the same frame is mixed", async () => {
  const { src, feed } = await simulated(undefined, undefined, true);
  const order: string[] = [];
  src.onSample(() => order.push("judge"));
  src.onIntent(() => order.push("mix"));
  feed(left, right);
  assert.deepEqual(order, ["judge", "mix"]);
  src.stop();
});

test("overlapping duplicate detections cannot erase a single palm or start a false duet", async () => {
  const { src, feed, hold } = await simulated(undefined, undefined, true);
  feed(null, right);
  for (const shadow of [point(.26, .36), point(.25, .425), point(.26, .38)]) {
    assert.equal(feed(shadow, right)?.beatSide, "right");
    assert.equal(feed(null, right, shadow)?.bothVisible, false);
    assert.equal(src.requiresBeatHand, false);
  }
  hold(left, right);
  assert.equal(src.requiresBeatHand, true);
  assert.equal(feed(point(.51), point(.49)), undefined);
  assert.equal(feed(left, null), undefined);
  src.stop();
});

test("widening the region at the bottom of a stroke preserves its rebound", async () => {
  const { src, feed } = await simulated(undefined, undefined, true);
  src.setBaseBpm(120);
  src.setRegion("right");
  const actions = [];
  src.onSample(s => { if (s.ictus) actions.push(s.ictusAt); });
  for (const h of [.35, .38, .43, .5, .58, .63, .65]) feed(null, point(.25, h));
  src.setRegion("full");
  for (const h of [.6, .55, .48, .39]) feed(null, point(.25, h));
  assert.equal(actions.length, 1);
  src.stop();
});

test("only a real handoff or loss of the active region clears pending feedback", async () => {
  const { src, feed, hold } = await simulated(undefined, undefined, true);
  let resets = 0;
  src.onTrackingReset(() => { resets++; });
  hold(left, right);
  src.setRegion("right");
  src.setRegion("full");
  assert.equal(resets, 0);
  src.setOptions({ swapHands: true });
  assert.equal(resets, 1);
  hold(left, right);
  src.setOptions({ swapHands: true });
  src.setRegion("left");
  assert.equal(resets, 1);
  src.setRegion("right");
  assert.equal(resets, 2);
  src.setRegion("full");
  feed(left, right);
  src.stop();
  assert.equal(resets, 2);
});

test("two beat hands capture distinct corners, with one mix per frame and no expression hand", async () => {
  const { src, feed } = await simulated(undefined, undefined, true);
  src.setBaseBpm(120);
  src.setOptions({ swapHands: true });
  src.setDualBeat(true);
  const leftTimes: number[] = [], rightTimes: number[] = [];
  let mixes = 0;
  src.onIntent(() => mixes++);
  const ys = [.35, .38, .43, .5, .58, .63, .65, .6, .55, .48, .39, .37, .35, .32, .3];
  for (let i = 0; i < ys.length; i++) {
    const sample = feed(point(.75, ys[Math.max(0, i - 3)]), point(.25, ys[i]))!;
    assert.equal(sample.expr, null);
    assert.equal(sample.beat, null);
    if (sample.dual?.left?.ictusAt) leftTimes.push(sample.dual.left.ictusAt);
    if (sample.dual?.right?.ictusAt) rightTimes.push(sample.dual.right.ictusAt);
  }
  assert.equal(mixes, ys.length);
  assert.equal(leftTimes.length, 1);
  assert.equal(rightTimes.length, 1);
  assert.equal(leftTimes[0] - rightTimes[0], 120);
  assert.equal(src.beatTime("left"), leftTimes[0]);
  src.setDualBeat(false);
  assert.equal(src.conductingLeft, true);
  assert.equal(feed(null, right), undefined);
  assert.equal(feed(left, right)?.beatSide, "left");
  src.stop();
});

test("two-hand mode never borrows a missing palm and resets only the side leaving the region", async () => {
  const { src, feed, hold } = await simulated(undefined, undefined, true);
  src.setDualBeat(true);
  const lost: unknown[] = [];
  src.onTrackingReset(side => lost.push(side));
  assert.equal(feed(null, right)?.dual?.left, null);
  assert.equal(feed(null, right, point(.25, .435)), undefined);
  assert.equal(feed(point(.25, .435), right), undefined);
  assert.equal(feed(left, null)?.dual?.right, null);
  hold(left, right);
  src.setRegion("right");
  assert.deepEqual(lost, ["left"]);
  assert.equal(feed(left, right)?.dual?.left, null);
  assert.ok(feed(left, right)?.dual?.right);
  src.setRegion("full");
  hold(left, right);
  hold(left, null);
  assert.deepEqual(lost, ["left", "right"]);
  assert.equal(feed(point(.51), point(.49)), undefined);
  src.stop();
});

test("dual mode cannot replace a classroom calibration or a single gesture game", async () => {
  for (const teaching of ["both", undefined] as const) {
    const { src } = await simulated(teaching);
    src.setDualBeat(true);
    assert.equal(src.dualBeat, false);
    src.stop();
  }
});
