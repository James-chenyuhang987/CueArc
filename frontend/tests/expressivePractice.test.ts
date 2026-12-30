import assert from "node:assert/strict";
import { test } from "node:test";
import type { ConductSample } from "../src/lib/camera/cameraIntentSource";
import { ExpressivePractice, expressiveRubric } from "../src/lib/teaching/expressivePractice";
import { leftMotion } from "../src/lib/teaching/lessonGuide";
import { leftHandCue } from "../src/lib/teaching/leftHandCue";
import { findLesson } from "../src/lib/teaching/curriculum";
import { beatTimePerf } from "../src/lib/teaching/metronome";

const grid = { bpm: 76, meter: 4, originPerf: 4000 };
const time = (b: number) => beatTimePerf(grid, b);
const rest = { x: .35, y: .36 };
const beat = { x: .7, y: .5 };
type Point = typeof rest;

const clamp = (t: number) => Math.max(0, Math.min(1, t));
function cue(t: number, hold = false) {
  const prep = clamp((t - 3) / .52);
  const send = clamp((t - 3.52) / .48);
  const recover = hold ? clamp(t - 6) : clamp(t - 4);
  return { x: .35 - .065 * (send - recover), y: .36 + .12 * prep - .055 * send - .065 * recover };
}

function run(id: string, hand: (t: number) => Point | null, {
  active = (_: number) => true, right = !id.startsWith("left-"), length = 8, rate = 20,
} = {}) {
  const runner = new ExpressivePractice(id, grid);
  const feedback = new Set<string>();
  for (let i = -rate; i < rate * length; i++) {
    const t = i / rate;
    // 右手落点的确认延迟约四分之一拍。
    const at = t - Math.floor(rate * .25) / rate;
    const hit = right && Math.abs(at - Math.round(at)) < .001 && active(Math.round(at));
    runner.push({ t: time(t), expr: hand(t), beat: right ? beat : null, ictus: hit,
      ictusAt: hit ? time(at) : null } as ConductSample);
    if (runner.status) feedback.add(runner.status);
  }
  runner.stop();
  runner.stop();
  return { result: runner.score(), feedback: [...feedback] };
}

test("a small lift and send enters once without right-hand data, a held palm or one noisy frame never enters", () => {
  for (const rate of [8, 20, 40]) {
    const { result, feedback } = run("left-hand", t => cue(t), { rate });
    assert.deepEqual(feedback, ["弦乐等待进入", "弦乐已进入"]);
    assert.ok(result!.total >= 90);
  }
  for (const gesture of [
    () => rest,
    (t: number) => ({ ...rest, y: .3 + clamp(t - 3) * .12 }),
    (t: number) => t === 3.6 ? { ...rest, y: .6 } : rest,
    (t: number) => ({ ...rest, y: .4 + .1 * Math.cos(2 * Math.PI * t) }),
  ]) {
    const { result, feedback } = run("left-hand", gesture);
    assert.deepEqual(feedback, ["弦乐等待进入"]);
    assert.equal(result?.total, 0);
  }
});

test("unobserved phrases are excluded, brief gaps and all count-in motion are harmless", () => {
  assert.equal(run("left-hand", () => null).result, null);
  assert.equal(run("duet-cue", t => cue(t), { right: false }).result, null);
  assert.equal(run("left-hand", t => cue(t), { length: 5 }).result, null);
  const { result } = run("left-hand", t => t > 3 && t < 5 || t > 11 && t < 11.2 ? null : cue(t % 8), { length: 16 });
  assert.match(result!.evidence, /1 个乐句/);
  assert.equal(result?.complete, false);
  assert.ok(result!.total >= 90);
});

test("missing a whole phrase cannot turn a high partial score into a course record", () => {
  for (const id of ["left-hand", "duet-cue"]) {
    const full = run(id, t => cue(t % 8), { length: 32 }).result!;
    const interrupted = run(id, t => t >= 8 && t < 16 ? null : cue(t % 8), { length: 32 }).result!;
    assert.equal(full.complete, true);
    assert.equal(interrupted.complete, false);
    assert.ok(interrupted.total >= 90);
    assert.match(interrupted.evidence, /6 \/ 8 小节/);
  }
});

test("duet cue grades the independent right beat and penalizes a right-hand stop around an otherwise good cue", () => {
  const good = run("duet-cue", t => cue(t)).result!;
  const stopped = run("duet-cue", t => cue(t), { active: i => i < 3 || i > 5 }).result!;
  assert.deepEqual(expressiveRubric("duet-cue").map(r => r.weight), [.4, .25, .2, .15]);
  assert.equal(good.total, 100);
  assert.ok(stopped.total < 85);
  assert.equal(stopped.measures[0].score, good.measures[0].score);
  assert.equal(stopped.measures[3].score, 0);
  assert.equal(run("independence", () => rest).result?.total, 100);
  assert.ok(run("independence", t => ({ ...rest, y: .45 + .15 * Math.sin(2 * Math.PI * t) })).result!.total < 75);
});

test("left crescendo, diminuendo and controlled cutoffs are evaluated separately", () => {
  for (const id of ["left-dynamics", "dynamics"]) {
    const { result, feedback } = run(id, t => ({ x: .3, y: .67 + .18 * (1 - Math.abs(t - 4) / 4) }));
    assert.ok(result!.total >= 90);
    assert.ok(feedback.length > 10);
    assert.equal(run(id, () => rest).result!.measures[0].score, 0);
  }
  const held = run("left-release", () => rest);
  assert.deepEqual(held.feedback, ["弦乐延续"]);
  assert.equal(held.result?.total, 40);
  const released = run("left-release", t => ({ ...rest, y: .48 - .1 * clamp(t - 6) }));
  assert.deepEqual(released.feedback, ["弦乐延续", "弦乐已收束"]);
  assert.ok(released.result!.total >= 90);
});

test("full performance responds to lift, hold and release, scores all 16 bars", () => {
  for (const [id, length] of [["ensemble", 32], ["finale", 64]] as const) {
    const { result, feedback } = run(id, t => cue(t % 8, true), { length });
    assert.ok(feedback.some(item => item.startsWith("弦乐力度")));
    assert.ok(feedback.includes("弦乐已收束"));
    assert.ok(result!.total >= 90);
    assert.ok(result!.evidence.includes(String(length / 8)));
    assert.equal(result?.complete, true);
  }
});

test("following all eight animated examples in a small area earns a reliable score", () => {
  for (const id of ["left-hand", "duet-cue", "left-dynamics", "dynamics", "left-release", "independence", "ensemble", "finale"]) {
    const lesson = findLesson(id)!;
    const { result } = run(id, t => {
      const { x, pose } = leftHandCue(lesson, t < 0 ? null : t);
      return { x: .15 + .18 * x, y: .22 + .22 * pose.lift };
    }, { length: lesson.music.bars * 4 });
    assert.equal(result?.complete, true, id);
    assert.ok(result!.total > 90, `${id}: ${result?.total}`);
  }
});

test("the audio voice enters after the gesture, follows the lifted left hand, then stops on release", () => {
  const targets: number[] = [];
  let stops = 0;
  let gains = 0;
  const node = {
    connect() { return this; }, disconnect() {}, start() {}, stop() { stops++; },
    setPeriodicWave() {}, frequency: { value: 0, setTargetAtTime() {} }, detune: {},
  };
  const audio = {
    currentTime: 0,
    addEventListener() {},
    createOscillator() { return node; },
    createPeriodicWave() {},
    createGain() {
      const audible = gains++ === 0;
      return { ...node, gain: {
        value: 0,
        cancelScheduledValues() {},
        setTargetAtTime(value: number, when: number) {
          if (audible && when === audio.currentTime) targets.push(value);
        },
      } };
    },
  };
  const session = new ExpressivePractice("ensemble", grid, audio as unknown as AudioContext);
  const push = (i: number) => {
    const { x, y } = leftMotion("ensemble", i / 20);
    const t = time(i / 20);
    audio.currentTime = t / 1000;
    session.push({ t, expr: { x: x * .25, y: y * .25 } } as ConductSample);
  };
  for (let i = 0; i < 70; i++) push(i);
  assert.equal(targets.length, 0);
  for (let i = 70; i < 95; i++) push(i);
  const entered = targets.at(-1)!;
  assert.ok(entered > 0);
  for (let i = 95; i < 120; i++) push(i);
  assert.ok(targets.at(-1)! > entered);
  for (let i = 120; i < 160; i++) push(i);
  assert.equal(targets.at(-1), 0);
  session.stop();
  session.stop();
  assert.equal(stops, 2);
});
