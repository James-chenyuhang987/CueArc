import assert from "node:assert/strict";
import { test } from "node:test";
import { ADVANCED_LESSONS } from "../src/lib/teaching/advanced";
import { findLesson, LESSONS } from "../src/lib/teaching/curriculum";
import { leftHandCue } from "../src/lib/teaching/leftHandCue";
import { lessonGuide } from "../src/lib/teaching/lessonGuide";

const at = (id: string, beat: number | null) => leftHandCue(findLesson(id)!, beat);

test("the left wrist opens on four, moves left into one and returns to chest height", () => {
  for (const id of ["left-hand", "duet-cue"]) {
    const rest = at(id, null);
    assert.equal(rest.direction, "stay");
    assert.deepEqual(at(id, 2.5).pose, rest.pose);
    assert.equal(at(id, 3.25).direction, "up");
    const lifted = at(id, 3.5);
    assert.ok(lifted.pose.lift > rest.pose.lift && lifted.pose.curl < rest.pose.curl);
    assert.ok(lifted.pose.spread > rest.pose.spread);
    assert.equal(lifted.x, rest.x);
    const landing = at(id, 4);
    assert.equal(landing.direction, "send");
    assert.ok(landing.x < lifted.x && landing.pose.lift < lifted.pose.lift);
    const back = at(id, 4.5);
    assert.equal(back.direction, "back");
    assert.ok(landing.x < back.x && back.x < rest.x);
    assert.equal(at(id, 5).x, rest.x);
    assert.equal(at(id, 5).pose.lift, rest.pose.lift);
  }
});

test("a side view turns palm down for the diminuendo and holds the correct pose at step boundaries", () => {
  for (const id of ["left-dynamics", "dynamics"]) {
    const [up, down] = [at(id, 1), at(id, 5)];
    assert.equal(up.view, "profile");
    assert.equal(down.view, "profile");
    assert.equal(up.direction, "up");
    assert.ok(up.pose.roll > 0 && up.pose.lift < down.pose.lift);
    assert.equal(down.direction, "down");
    assert.ok(down.pose.roll < 0);
    const lesson = findLesson(id)!;
    const [, rise, fall] = lessonGuide(lesson, 4).steps;
    assert.equal(leftHandCue(lesson, 4, 1, rise).pose.roll, 1);
    assert.equal(leftHandCue(lesson, 8, 1, fall).pose.roll, -1);
  }
});

test("cutoffs go inward and down, with closing fingers, while independence stays still", () => {
  for (const id of ["left-release", "ensemble", "finale", "advanced-fermata"]) {
    const end = id === "advanced-fermata" ? 5 : 7;
    const from = at(id, end - .5), to = at(id, end);
    assert.equal(from.view, id === "left-release" || id === "advanced-fermata" ? "cupped" : "palm");
    assert.equal(from.direction, "close");
    assert.ok(to.x > from.x && to.pose.lift < from.pose.lift, id);
    assert.ok(to.pose.curl > from.pose.curl && to.pose.spread < from.pose.spread, id);
  }
  for (const t of [0, 2, 3.5, 4, 6.75, 7.5]) {
    assert.deepEqual(at("independence", t), at("independence", null));
  }
});

test("a syncopated left hand waits on one and lands on its second eighth note", () => {
  const id = "advanced-offbeat";
  assert.equal(at(id, 3.25).direction, "stay");
  assert.equal(at(id, 3.75).direction, "up");
  assert.equal(at(id, 4).direction, "stay");
  assert.equal(at(id, 4.1).x, at(id, null).x);
  const land = at(id, 4.5);
  assert.equal(land.direction, "send");
  assert.equal(land.x, at("left-hand", 4).x);
  assert.equal(at(id, 5).direction, "back");
});

test("every left-hand cue loops smoothly and isolated steps never point to the next action", () => {
  for (const lesson of [...LESSONS, ...ADVANCED_LESSONS].filter(l => l.hands !== "right")) {
    const length = lesson.study ? lesson.study.pulses / lesson.study.division : 8;
    const start = leftHandCue(lesson, 0);
    const end = leftHandCue(lesson, length - .001);
    assert.equal(start.pose.side, "left");
    assert.equal(leftHandCue(lesson, null).direction, "stay");
    assert.deepEqual(leftHandCue(lesson, length), start);
    assert.ok(Math.abs(end.x - start.x) < .001, lesson.id);
    assert.ok(Math.abs(end.pose.lift - start.pose.lift) < .001, lesson.id);
    for (const step of lessonGuide(lesson, 4).steps) {
      const held = leftHandCue(lesson, step.to, 1, step);
      assert.equal(held.direction, "stay", lesson.id + " " + step.title);
      if (step.from !== step.to) assert.equal(held.title, step.title);
    }
  }
});
