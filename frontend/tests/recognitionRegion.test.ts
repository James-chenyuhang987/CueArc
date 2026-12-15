import assert from "node:assert/strict";
import test from "node:test";
import type { HandFrame } from "../src/lib/camera/handTracker";
import { isInRegion, visibleHands } from "../src/lib/camera/recognitionRegion";

const frame: HandFrame = {
  t: 10,
  left: { x: 0.18, y: 0.4, spread: 0.5, score: 0.9 },
  right: { x: 0.82, y: 0.5, spread: 0.5, score: 0.9 },
};

test("the centre line belongs to the right recognition half", () => {
  assert.equal(isInRegion(0.49, "left"), true);
  assert.equal(isInRegion(0.5, "left"), false);
  assert.equal(isInRegion(0.5, "right"), true);
  assert.equal(isInRegion(0.51, "right"), true);
});

test("region filtering uses the mirrored stage coordinates and keeps both hands together", () => {
  assert.deepEqual(visibleHands(frame, "full"), frame);
  assert.equal(visibleHands(frame, "left").left, null);
  assert.equal(visibleHands(frame, "left").right, frame.right);
  assert.equal(visibleHands(frame, "right").left, frame.left);
  assert.equal(visibleHands(frame, "right").right, null);
});

test("a hand outside a selected half is ignored even when the other hand is visible", () => {
  const leftSelected = { ...frame, left: { ...frame.left!, x: 0.1 }, right: { ...frame.right!, x: 0.9 } };
  assert.equal(visibleHands(leftSelected, "left").left, null);
  assert.equal(visibleHands(leftSelected, "left").right, leftSelected.right);
  assert.equal(visibleHands(leftSelected, "right").left, leftSelected.left);
  assert.equal(visibleHands(leftSelected, "right").right, null);
});

test("raw camera frames, the mirrored preview and the grading template use the same horizontal direction", async () => {
  const { CameraIntentSource } = await import("../src/lib/camera/cameraIntentSource");
  const { shapeDistance } = await import("../src/lib/camera/beatPattern");
  const { motionPattern } = await import("../src/lib/teaching/motionTemplate");
  const { samplePattern } = await import("../src/lib/teaching/patterns");
  for (const meter of [2, 3, 4] as const) {
    const camera = new CameraIntentSource();
    const expected = samplePattern(motionPattern(meter), 25);
    const view = expected.map(({ x, y }, i) => {
      camera.model.read({ t: 1000 + 24 * i, left: null, right: { x: 1 - x, y: 1 - y, spread: .6, score: 1 } });
      return camera.model.lastView.beat!;
    });
    assert.ok(shapeDistance(view, meter) < .01);
    assert.ok(shapeDistance(view.map(({ x, y }) => ({ x: 1 - x, y })), meter) > .1);
  }
});
