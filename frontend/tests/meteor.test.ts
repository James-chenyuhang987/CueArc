import assert from "node:assert/strict";
import test from "node:test";
import { drawMeteor, DEFAULT_TRAIL, pushTrail, TRAIL_STYLES, type TrailPoint, type TrailStyle } from "../src/lib/camera/meteor";
import { poseLabel, postureCaption } from "../src/lib/camera/handPosture";

test("trail history is bounded, deduplicated and restarts after frame gaps, time reversal or a large jump", () => {
  const points: TrailPoint[] = [];
  const push = (t: number, x = .25) => pushTrail(points, { t, x, y: .3 });
  for (let i = 0; i < 240; i++) push(i);
  assert.equal(points.length, 64);
  push(239, .26);
  assert.equal(points.length, 64);
  assert.equal(points.at(-1)?.x, .26);
  push(241, NaN);
  push(NaN);
  assert.equal(points.at(-1)?.t, 239);
  push(242, .77);
  assert.equal(points.length, 1);
  push(249, .78);
  push(500, .75);
  assert.equal(points.length, 1);
  push(510, .75);
  push(109, .74);
  assert.equal(points.length, 1);
  for (let i = 0; i < 3000; i += 24) push(110 + i, .74);
  assert.ok(points.at(-1)!.t - points[0].t <= 440);
});

test("each trail emits short-lived particles, reduced motion keeps only the current location", () => {
  assert.equal(DEFAULT_TRAIL, "comet");
  assert.equal(Object.keys(TRAIL_STYLES).length, 4);
  const points = [{ x: .25, y: .2, t: 90 }, { x: .5, y: .4, t: 140 }];
  const dots: number[][] = [];
  const ctx = {
    save() {}, restore() {}, beginPath() {}, fill() {}, stroke() {}, fillRect() {},
    createRadialGradient() { return { addColorStop() {} }; },
    arc(x: number, y: number, radius: number) {
      assert.ok(Number.isFinite(x) && Number.isFinite(y) && radius > 0);
      dots.push([x, y]);
    },
  } as unknown as CanvasRenderingContext2D;
  for (const style of Object.keys(TRAIL_STYLES) as TrailStyle[]) {
    const render = (now: number, reduced: boolean) => {
      dots.length = 0;
      drawMeteor(ctx, points, now, 480, 300, style, reduced);
    };
    render(160, false);
    assert.ok(dots.some(([x, y]) => x < 238 && y < 119));
    render(160, true);
    assert.ok(dots.length > 0 && dots.every(([x, y]) => x === 240 && y === 120));
    render(140 + TRAIL_STYLES[style].life, false);
    assert.equal(dots.length, 0);
  }
});

test("hand labels describe fingers immediately without assigning a musical command", () => {
  assert.deepEqual([poseLabel("张掌"), poseLabel("半握"), poseLabel("握拳")], ["手指舒展", "手指微曲", "五指收拢"]);
});

test("the mirror caption ignores a flicker but follows sustained changes and clears a missing hand", () => {
  const left = postureCaption(), right = postureCaption();
  assert.equal(left("张掌", 0), "手指舒展");
  assert.equal(right("半握", 0), "手指微曲");
  assert.equal(left("握拳", 30), "手指舒展");
  assert.equal(left("张掌", 60), "手指舒展");
  assert.equal(left("半握", 90), "手指舒展");
  assert.equal(left("半握", 210), "手指微曲");
  assert.equal(left(undefined, 220), undefined);
  assert.equal(left("握拳", 245), "五指收拢");
  assert.equal(right("半握", 245), "手指微曲");
});
