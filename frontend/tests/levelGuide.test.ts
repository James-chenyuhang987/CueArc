import assert from "node:assert/strict";
import test from "node:test";
import { createLevel } from "../src/lib/gestureMusic/levelChart";
import { leftGuideText, levelGuides, rightGuideText } from "../src/lib/gestureMusic/levelGuide";

test("曲目挑战在左手等待和动作期间都保持右手当前小节", () => {
  const level = createLevel("concert", 4);
  for (let beat = 0; beat < 62; beat += .25) {
    const { dual, left, right, secondary, active } = levelGuides(level, beat);
    assert.ok(dual);
    assert.equal(right.id, `bar-${1 + Math.floor(beat / 2)}`);
    if (beat < 48) assert.equal(left?.hand, "left");
    if (active.hand === "left") assert.equal(secondary, right);
  }
  assert.equal(levelGuides(level, 50).left, undefined);
  assert.equal(levelGuides(level, 62).right.kind, "cutoff");
});

test("左手提前预告，提腕与落手各占两拍，渐强跨过四个二拍小节", () => {
  const level = createLevel("concert", 2);
  const instruction = (beat: number) => leftGuideText(level, levelGuides(level, beat).left!, beat, false);
  assert.match(instruction(0), /第 7 小节开始.*4 拍/);
  assert.equal(instruction(10), "2 拍后开始");
  assert.match(instruction(13.99), /轻提.*2 \/ 4/);
  assert.match(instruction(14), /落下.*3 \/ 4/);
  assert.equal(instruction(16), "落定");
  for (let i = 0; i < 8; i++) {
    const beat = 20 + i;
    const { right } = levelGuides(level, beat);
    assert.equal(instruction(beat), `托起 · 第 ${i + 1} / 8 拍`);
    assert.equal(rightGuideText(level, right, beat, false, true), i % 2 ? "向左回 · 第 2 / 2 拍" : "向右带 · 第 1 / 2 拍");
  }
});

test("双手排练的辅助拍型不增加计分项，收拍时仍能看到左手渐弱", () => {
  const level = createLevel("rehearsal", 4);
  for (const beat of [8, 12, 16, 24, 29.99]) {
    const { right, left, secondary } = levelGuides(level, beat);
    assert.equal(right.kind, "pattern");
    assert.equal(left?.hand, "left");
    assert.equal(secondary, undefined);
    assert.match(rightGuideText(level, right, beat, false, true), /辅助跟拍/);
  }
  const ending = levelGuides(level, 31.5);
  assert.equal(ending.left?.kind, "diminuendo");
  assert.equal(ending.right.kind, "cutoff");
  assert.equal(ending.secondary, ending.left);
  const preview = levelGuides(level, 0, ending.right);
  assert.equal(preview.left, ending.left);
  assert.equal(preview.right, ending.right);
  assert.equal(level.actions.length, 7);
});

test("预览左手时右侧仍示范拍型，单手模式只使用所选右手动作", () => {
  for (const mode of ["concert", "rehearsal"] as const) {
    const level = createLevel(mode, 4);
    for (const step of level.actions.filter(action => action.hand === "left")) {
      const { left, right } = levelGuides(level, 0, step);
      assert.equal(left, step);
      assert.equal(right.kind, "pattern");
    }
  }
  for (const mode of ["patterns", "rehearsal"] as const) {
    const level = createLevel(mode, 4, true);
    for (const step of level.actions) {
      const { dual, left, right } = levelGuides(level, 0, step);
      assert.equal(dual, false);
      assert.equal(left, undefined);
      assert.equal(right, step);
    }
  }
});
