import assert from "node:assert/strict";
import test from "node:test";
import { findLesson, LESSONS } from "../src/lib/teaching/curriculum";
import { HAND_PARTS, handTechnique, practiceHand, type HandSide } from "../src/lib/teaching/handTechnique";
import { demoCount, lessonGuide, lessonPointAt } from "../src/lib/teaching/lessonGuide";

test("each meter begins with one hand setup and teaches all four parts for the correct hand", () => {
  assert.deepEqual(Object.values(HAND_PARTS), ["手指", "虎口", "掌心", "手腕"]);
  let total = 0;
  for (const lesson of LESSONS) for (const meter of lesson.meters) {
    const { steps } = lessonGuide(lesson, meter);
    const setup = steps[0];
    assert.equal(setup.title, "手型准备");
    assert.equal(setup.from, setup.to);
    assert.ok(steps.slice(1).every(s => s.from < s.to));
    total += steps.length;
    const sides: HandSide[] = lesson.hands === "both" ? ["left", "right"] : [lesson.hands];
    for (const side of sides) {
      for (const step of steps) for (const progress of [0, .25, .5, .75, 1]) {
        const t = step.from + (step.to - step.from) * progress;
        const pose = handTechnique(lesson.id, side, meter, t, progress, step);
        assert.equal(pose.side, side);
        assert.ok(pose.cue && pose.notes[pose.focus], lesson.id);
        assert.deepEqual(Object.keys(pose.notes), Object.keys(HAND_PARTS));
        for (const note of Object.values(pose.notes)) {
          assert.ok(note.length > 4 && note.length <= 28, note);
          assert.doesNotMatch(note, /棒|用力握|必须|错误|分数/);
        }
        assert.ok(pose.spread > 0 && pose.spread < 1 && pose.curl >= .15 && pose.curl <= .61);
        assert.ok(Math.abs(pose.roll) <= 1 && Math.abs(pose.tilt) < 18);
        assert.ok(pose.lift > .05 && pose.lift < .95);
      }
    }
  }
  assert.equal(total, 80);
});

test("forming the right hand closes the gap gently without changing the target beat", () => {
  const { steps } = lessonGuide(findLesson("patterns")!, 4);
  const at = (p: number) => handTechnique("patterns", "right", 4, steps[0].from, p, steps[0]);
  assert.ok(at(0).curl < at(.5).curl && at(.5).curl < at(1).curl);
  assert.ok(at(0).spread > at(1).spread && at(1).spread > .15);
  assert.ok(at(1).roll < 0);
  const focus = steps.slice(1).map((s, i) => {
    const pose = handTechnique("patterns", "right", 4, s.to, 1, s);
    assert.equal(demoCount(s.to, "patterns", 4, s).count, i % 4);
    assert.equal(pose.lift, lessonPointAt(4, s.to).y);
    return pose.focus;
  });
  assert.deepEqual(focus, ["wrist", "thumb", "palm", "wrist", "wrist"]);
});

test("left hand opens on the pickup and releases at the fourth beat while the right hand keeps time", () => {
  for (const id of ["duet-cue", "ensemble", "finale"]) {
    const left = (t: number) => handTechnique(id, "left", 4, t);
    assert.ok(left(3.5).spread > left(2).spread);
    assert.equal(left(3).focus, "thumb");
    assert.ok(left(4).roll > .5);
    if (id === "duet-cue") {
      assert.deepEqual(left(5).curl, left(0).curl);
      assert.equal(practiceHand(findLesson(id)!, 4, 5).label, "四指微曲");
    } else {
      assert.ok(left(6).roll > left(7).roll);
      assert.ok(left(7).curl > left(6).curl);
      assert.equal(left(7.9).cue, "指尖轻拢");
    }
    for (let i = 0; i < 8; i++) {
      const right = handTechnique(id, "right", 4, i);
      assert.ok(right.roll < 0);
      assert.equal(right.lift, lessonPointAt(4, i).y);
    }
  }
});

test("a crescendo and decrescendo hold opposite palms at their last frame", () => {
  for (const id of ["left-dynamics", "dynamics"]) {
    const lesson = findLesson(id)!;
    const [, up, down] = lessonGuide(lesson, 4).steps;
    const high = handTechnique(id, "left", 4, 4, 1, up);
    const low = handTechnique(id, "left", 4, 8, 1, down);
    assert.ok(high.lift > low.lift && high.curl < low.curl && high.roll > 0 && low.roll < 0);
    assert.match(low.notes.palm, /向下/);
    assert.equal(practiceHand(lesson, 4, 3).label, "掌心向上");
    assert.equal(practiceHand(lesson, 4, 4).label, "掌心向下");
  }
});

test("fingers and wrist change continuously across bar lines and loops", () => {
  for (const id of ["dynamics", "left-release", "ensemble", "left-hand", "articulation", "upbeat-start"]) {
    const lesson = findLesson(id)!;
    const side = lesson.hands === "right" ? "right" : "left";
    for (const meter of lesson.meters) for (const t of [3, 3.5, 4, 4.45, 6.45, 7, 7.65, 8]) {
      const before = handTechnique(id, side, meter, t - .00001);
      const after = handTechnique(id, side, meter, t + .00001);
      for (const field of ["roll", "curl", "tilt", "lift", "spread"] as const)
        assert.ok(Math.abs(before[field] - after[field]) < .002, [id, meter, t, field].join(" "));
    }
  }
});

test("the weak beat opens the fingers, a strong beat returns them to the starting shape", () => {
  for (const meter of [3, 4] as const) {
    const at = (t: number) => handTechnique("upbeat-start", "right", meter, t);
    assert.ok(at(meter - 1).curl < at(meter - 2).curl);
    assert.equal(at(meter).curl, at(meter - 2).curl);
    assert.equal(at(meter - 1).cue, "指尖轻送");
  }
});

test("legato and staccato retain distinct shapes on the final beat of the isolated step", () => {
  const [, legato, staccato] = lessonGuide(findLesson("articulation")!, 4).steps;
  const connected = handTechnique("articulation", "right", 4, legato.to, 1, legato);
  const short = handTechnique("articulation", "right", 4, staccato.to, 1, staccato);
  assert.ok(connected.curl < short.curl);
  assert.match(connected.notes.wrist, /连/);
  assert.match(short.notes.wrist, /回弹/);
  assert.ok(handTechnique("articulation", "right", 4, .5).lift > handTechnique("articulation", "right", 4, 4.5).lift);
});

test("guided hand references use the intended hand without touching grading weights", () => {
  for (const lesson of LESSONS) for (const meter of lesson.meters) {
    const before = JSON.stringify(lesson);
    for (const t of [null, 0, 3, 4, 6, 7, 8]) {
      const ref = practiceHand(lesson, meter, t);
      assert.ok(ref.label);
      assert.equal(ref.pose.side, lesson.hands === "right" ? "right" : "left");
    }
    assert.equal(JSON.stringify(lesson), before);
  }
});
