import assert from "node:assert/strict";
import { test } from "node:test";
import type { HandPoint } from "../src/lib/camera/handTracker";
import { HAND_GAP_MS, PlayingHandTracker } from "../src/lib/gestureMusic/playingHand";
import { PATTERNS, patternPointAt } from "../src/lib/teaching/patterns";

const palm = (x: number, y = 0.5): HandPoint => ({ x, y, score: 0.94, spread: 0.5 });

test("a single hand starts immediately under either label", () => {
  for (const side of ["left", "right"] as const) {
    const tracker = new PlayingHandTracker();
    const p = palm(0.4);
    assert.deepEqual(tracker.update({ t: 0, left: null, right: null, [side]: p }),
      { beat: p, restart: false });
  }
});

test("two hands keep their roles when labels flip or a second palm enters", () => {
  const tracker = new PlayingHandTracker();
  const beat = palm(0.22), support = palm(0.68);
  assert.deepEqual(tracker.update({ t: 0, left: support, right: beat }), { beat, restart: false });
  const next = palm(0.24), lifted = palm(0.67, 0.29);
  assert.deepEqual(tracker.update({ t: 30, left: next, right: lifted }),
    { beat: next, restart: false });
  assert.deepEqual(tracker.update({ t: 60, left: lifted, right: next }),
    { beat: next, restart: false });
  tracker.reset();
  tracker.update({ t: 0, left: beat, right: null });
  assert.deepEqual(tracker.update({ t: 60, left: next, right: support }), { beat: next, restart: false });
});

test("a short occlusion can resume at a nearby palm but never stitches a distant hand into the stroke", () => {
  const tracker = new PlayingHandTracker();
  tracker.update({ t: 0, left: null, right: palm(0.22) });
  const none = { beat: null, restart: false };
  assert.deepEqual(tracker.update({ t: 70, left: null, right: null }), none);
  assert.deepEqual(tracker.update({ t: 150, left: null, right: palm(0.76) }), none);
  const nearby = palm(0.24);
  assert.deepEqual(tracker.update({ t: 305, left: nearby, right: null }), { beat: nearby, restart: false });
  const distant = palm(0.88);
  assert.deepEqual(tracker.update({ t: 305 + HAND_GAP_MS + 1, left: null, right: distant }),
    { beat: distant, restart: true });
});

test("a missing lead cannot hand an unfinished stroke to the other hand", () => {
  const tracker = new PlayingHandTracker();
  const beat = palm(0.35), support = palm(0.45);
  tracker.update({ t: 0, left: support, right: beat });
  assert.deepEqual(tracker.update({ t: 80, left: support, right: null }), { beat: null, restart: false });
  assert.deepEqual(tracker.update({ t: HAND_GAP_MS + 10, left: support, right: null }),
    { beat: support, restart: true });
});

test("an empty frame after the grace period expires the stroke once, and the next beat starts cleanly", () => {
  const tracker = new PlayingHandTracker();
  tracker.update({ t: 0, left: null, right: palm(0.25) });
  assert.deepEqual(tracker.update({ t: HAND_GAP_MS + 1, left: null, right: null }),
    { beat: null, restart: true });
  assert.deepEqual(tracker.update({ t: HAND_GAP_MS + 55, left: null, right: null }),
    { beat: null, restart: false });
  const next = palm(0.85);
  assert.deepEqual(tracker.update({ t: 850, left: next, right: null }), { beat: next, restart: false });
});

test("a moving or overlapping second hand does not interrupt the beat", () => {
  const tracker = new PlayingHandTracker();
  const beat = palm(0.15);
  tracker.update({ t: 0, left: palm(0.7, 0.85), right: beat });
  assert.equal(tracker.update({ t: 50, left: palm(0.7, 0.1), right: beat }).beat, beat);
  assert.equal(tracker.update({ t: 127, left: palm(0.18), right: beat }).beat, beat);
});

test("broad conducting strokes stay connected at low camera frame rates and fast tempos", () => {
  for (const meter of [2, 3, 4] as const) {
    for (const bpm of [76, 92, 124, 150, 168]) {
      for (const fps of [10, 15, 30, 60]) {
        const tracker = new PlayingHandTracker();
        const frames = Math.ceil(meter * 60 / bpm * fps);
        for (let i = 0; i <= frames; i++) {
          const point = patternPointAt(PATTERNS[meter], meter * i / frames);
          const hand = palm(0.1 + 0.72 * point.x, 0.85 - 0.72 * point.y);
          const sample = tracker.update({ right: hand, left: null, t: i * 1000 / fps });
          assert.equal(sample.beat, hand, `${meter} beats at ${bpm} BPM and ${fps} fps, frame ${i}`);
          assert.equal(sample.restart, false);
        }
      }
    }
  }
});
