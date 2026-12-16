import assert from "node:assert/strict";
import test from "node:test";
import { LESSONS } from "../src/lib/teaching/curriculum";
import { ExpressivePractice } from "../src/lib/teaching/expressivePractice";
import { leftMotion } from "../src/lib/teaching/lessonGuide";
import { LESSON_PATTERNS, lessonPointAt } from "../src/lib/teaching/wristPatterns";
import { ConductingModel } from "../src/lib/camera/conductingModel";

test("timing of the left-hand tutorial can be played back into the real lesson scorer", () => {
  for (const lesson of LESSONS.filter(l => l.hands !== "right")) {
    const grid = { bpm: lesson.bpm, meter: 4, originPerf: 1000 };
    const round = new ExpressivePractice(lesson.id, grid);
    const model = new ConductingModel({ strictHands: true });
    model.setBaseBpm(grid.bpm);
    for (let t = 0; t < grid.originPerf + 8 * 60000 / grid.bpm; t += 1000 / 30) {
      const beat = (t - grid.originPerf) * grid.bpm / 60000;
      const right = lessonPointAt(4, beat);
      const left = leftMotion(lesson.id, Math.max(0, beat));
      const previous = model.lastIctusAt;
      const intent = model.read({ t, right: lesson.hands === "left" ? null :
        { x: .45 - right.x * .35, y: .7 - right.y * .35, score: 1, spread: .3 },
        left: { x: .8 - left.x * .32, y: .7 - left.y * .32, score: 1, spread: .3 } });
      const ictus = previous !== model.lastIctusAt;
      round.push({ t, ...model.lastView, intent, ictus, ictusAt: ictus ? model.lastIctusAt : null });
    }
    round.stop();
    const result = round.score();
    assert.ok(result && result.total >= 90, lesson.id + " " + JSON.stringify(result));
  }
});

test("the inset and demonstration hit the same numbered beats and wrist lifts", () => {
  for (const meter of [1, 2, 3, 4] as const) {
    const pattern = LESSON_PATTERNS[meter];
    for (let i = 0; i < meter; i++) {
      assert.deepEqual(lessonPointAt(meter, i), pattern.ictus[i]);
      const lift = lessonPointAt(meter, i + .5);
      assert.ok(Math.hypot(lift.x - pattern.rebound[i].x, lift.y - pattern.rebound[i].y) < 1e-6);
    }
  }
});
