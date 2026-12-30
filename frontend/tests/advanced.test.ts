import { test } from "node:test";
import assert from "node:assert/strict";
import type { ConductSample } from "../src/lib/camera/cameraIntentSource";
import { ConductingModel } from "../src/lib/camera/conductingModel";
import { ADVANCED_LESSONS, studyLength, studyPosition, studyTargets, type StudyKind } from "../src/lib/teaching/advanced";
import { studyGesture } from "../src/lib/teaching/advancedGesture";
import { StudyPractice } from "../src/lib/teaching/advancedPractice";
import { LESSONS, findLesson, rubricInfo } from "../src/lib/teaching/curriculum";
import { LessonTimeline, studyPulse } from "../src/lib/teaching/lessonAudio";
import { leftMotion, lessonGuide } from "../src/lib/teaching/lessonGuide";
import { filmBuffered, filmCue, lessonFilm } from "../src/lib/teaching/lessonVideos";
import { beatTimePerf } from "../src/lib/teaching/metronome";
import { readScores, recordScore } from "../src/lib/teaching/progress";

const get = (kind: StudyKind) => ADVANCED_LESSONS.find(l => l.study.kind === kind)!;
const targets = {
  compound: [0, 1], regroup: [0, 1.5, 3, 4, 5], five: [0, 1, 2.5, 4],
  seven: [0, 1, 2, 3.5, 5, 6], offbeat: [0, 1, 2, 3, 4, 5, 6, 7],
  fermata: [0, 1, 2, 6, 7, 8, 9], suite: [0, 1.5, 3, 4, 5.5, 6.5, 7.5, 9, 10, 11],
};

test("advanced lessons are independent of the 15 basic lessons and contain 35 replayable steps", () => {
  assert.equal(LESSONS.length, 15);
  assert.equal(ADVANCED_LESSONS.length, 7);
  assert.equal(ADVANCED_LESSONS.flatMap(l => l.study.steps).length, 35);
  for (const l of ADVANCED_LESSONS) {
    assert.equal(findLesson(l.id), l);
    assert.equal(lessonFilm(l.id, l.meters[0]), null);
    const { steps, why } = lessonGuide(l, l.meters[0]);
    assert.equal(why, l.standard);
    assert.equal(steps[0].title, "手型准备");
    assert.equal(steps[0].from, steps[0].to);
    assert.equal(steps.at(-1)!.to * l.study.division, l.study.pulses);
    for (const { dimension } of l.rubric) assert.ok(rubricInfo(l, dimension).label);
    for (const step of steps) {
      assert.ok(step.instruction && step.to >= step.from && step.from >= 0);
      for (let i = 0; i <= 20; i++) {
        const t = step.from + (step.to - step.from) * i / 20;
        const { wrist, fraction } = studyPosition(l.study, t, step);
        assert.ok(fraction >= 0 && fraction < 1);
        assert.ok(wrist.x > 0 && wrist.x < 1 && wrist.y > 0 && wrist.y < 1);
        for (const side of ["left", "right"] as const) {
          if (l.hands === "right" && side === "left") continue;
          const pose = studyGesture(l.study, side, t, i / 20, step);
          assert.ok(pose.curl >= 0 && pose.curl <= 1 && pose.spread >= 0 && pose.spread <= 1);
          assert.ok(pose.notes[pose.focus] && pose.cue);
        }
      }
    }
  }
});

test("group lengths, downbeats and continuous wrists stay in sync through changing signatures", () => {
  const lengths = [16, 24, 20, 28, 32, 40, 24];
  for (const [i, l] of ADVANCED_LESSONS.entries()) {
    const s = l.study;
    assert.deepEqual(studyTargets(s), targets[s.kind]);
    assert.equal(studyLength(s, 8), lengths[i]);
    for (let bar = 0; bar <= 8; bar++) {
      const beat = studyLength(s, bar);
      assert.equal(studyPosition(s, beat).absoluteBar, bar);
      assert.equal(studyPosition(s, beat).local, 0);
    }
    for (let pulse = 1; pulse <= s.pulses; pulse++) {
      const a = studyPosition(s, pulse / s.division - 1e-6).wrist;
      const b = studyPosition(s, pulse / s.division).wrist;
      assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < .001, l.id + " " + pulse);
    }
    for (const bpm of [48, l.bpm, 144]) {
      const table = new LessonTimeline(l.id, l.meters[0], bpm, 8, s);
      assert.equal(table.seconds.length, lengths[i] * s.division + 1);
      assert.equal(table.seconds.at(-1), lengths[i] * 60 / bpm);
    }
  }
});

test("a step holds its own group except when its purpose is to land, enter, release or restart", () => {
  const held = (kind: StudyKind, step: number) => {
    const s = get(kind).study;
    return studyPosition(s, s.steps[step].to, s.steps[step]);
  };
  assert.equal(held("compound", 1).spot, 2);
  assert.equal(held("five", 1).index, 0);
  assert.equal(held("five", 2).index, 1);
  assert.equal(held("offbeat", 2).pulse, 8);
  assert.equal(held("offbeat", 3).pulse, 9);
  assert.equal(held("fermata", 1).holding, true);
  assert.equal(held("fermata", 3).breath, true);
  assert.equal(held("fermata", 4).pulse, 12);
  assert.equal(held("suite", 4).index, 3);
});

test("the backing plays a bass on each intended landing and leaves the fermata and pickup clear", () => {
  const attacks: number[] = [];
  const node = {
    gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} },
    frequency: { value: 0 }, connect() { return this; }, start(t: number) { attacks.push(t); }, stop() {},
  };
  const ctx = { createOscillator: () => node, createGain: () => node, addEventListener() {} } as unknown as AudioContext;
  for (const { study: s, hands } of ADVANCED_LESSONS) {
    const strong = [], silent = [];
    for (let i = 0; i < s.pulses; i++) {
      attacks.length = 0;
      studyPulse(ctx, 1 + i / 4, s, i, .25);
      assert.ok(attacks.every(t => t === 1 + i / 4));
      if (!attacks.length) silent.push(i);
      else if (attacks.length === 6) strong.push(i / s.division);
      else assert.equal(attacks.length, 3);
    }
    assert.deepEqual(strong, targets[s.kind]);
    if (hands === "right") assert.deepEqual(silent, []);
    if (s.kind === "fermata") assert.deepEqual(silent, [1, 3, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19]);
    if (s.kind === "offbeat") assert.ok(silent.includes(9));
  }
});

function run(kind: StudyKind, opts: {
  hits?: number[]; end?: number; fps?: number; bpm?: number; leftDelay?: number; confirmation?: number;
  rest?: boolean; hideRight?: (b: number) => boolean; hideLeft?: (b: number) => boolean;
} = {}) {
  const { study: s, meters, bpm } = get(kind);
  const grid = { bpm: opts.bpm ?? bpm, meter: meters[0], originPerf: 2000 };
  const session = new StudyPractice(s, grid, 8);
  const length = s.pulses / s.division;
  const time = (b: number) => beatTimePerf(grid, b);
  const end = opts.end ?? studyLength(s, 8);
  const events = Array.from({length: 8 / s.cycle.length}, (_, i) =>
    (opts.hits ?? targets[kind]).map(n => i * length + n)).flat().sort((a,b) => a-b);
  const states = new Set<string>();
  const dt = grid.bpm / (60 * (opts.fps ?? 30));
  for (let n = -3; n * dt < end; n++) {
    const b = n * dt;
    const at = b % length - (opts.leftDelay ?? 0);
    const pose = studyGesture(s, "left", Math.max(0, at));
    const leftX = kind === "offbeat" ? leftMotion("left-hand", Math.max(0, at - .5)).x : .5;
    const hit = events[0] <= b - (opts.confirmation ?? .21) ? time(events.shift()!) : null;
    const sample = { t: time(b), beat: opts.hideRight?.(b) ? null : { x: .7, y: .3 },
      expr: opts.hideLeft?.(b) ? null : opts.rest ? { x: .28, y: .3 } : { x: .12 + .2 * leftX, y: .21 + .24 * pose.lift },
      ictus: hit !== null, ictusAt: hit } as ConductSample;
    session.push(sample);
    if (session.status) states.add(session.status);
  }
  session.stop();
  session.stop();
  return { result: session.score(time(end)), states };
}

test("grading uses the actual landing instead of the delayed confirmation across all seven courses", () => {
  for (const { study: { kind } } of ADVANCED_LESSONS) {
    for (const bpm of [48, 88, 144]) {
      const { result } = run(kind, { bpm });
      assert.equal(result?.complete, true, kind);
      assert.equal(result?.measures[0].score, 100);
      assert.ok(result!.total >= 90, kind + " " + bpm + " " + result?.total);
    }
  }
});

test("following the displayed wrists through the camera model never adds a beat on the silent prep", () => {
  for (const { study: s, meters, bpm: original, hands } of ADVANCED_LESSONS) {
    for (const bpm of [48, original, 144]) for (const fps of [15, 30]) {
      const grid = { bpm, meter: meters[0], originPerf: 2000 };
      const model = new ConductingModel({ strictHands: true });
      model.setBaseBpm(bpm);
      const session = new StudyPractice(s, grid, 8);
      const end = beatTimePerf(grid, studyLength(s, 8));
      for (let t = 1000; t < end; t += 1000 / fps) {
        const beat = (t - grid.originPerf) * bpm / 60000;
        const right = studyPosition(s, beat + s.pulses / s.division).wrist;
        const left = hands === "both" && studyGesture(s, "left", Math.max(0, beat));
        const previous = model.lastIctusAt;
        const intent = model.read({ t,
          right: { x: .45 - right.x * .35, y: .7 - right.y * .35, score: 1, spread: .3 },
          left: left ? { x: .64, y: .7 - left.lift * .32, score: 1, spread: .3 } : null,
        });
        const ictus = previous !== model.lastIctusAt;
        session.push({ t, ...model.lastView, intent, ictus, ictusAt: ictus ? model.lastIctusAt : null });
      }
      session.stop();
      const result = session.score(end);
      const name = [s.kind, bpm, fps, JSON.stringify(result)].join(" ");
      assert.ok(result?.complete && result.total >= 95, name);
      assert.doesNotMatch(result.evidence, /额外/, name);
    }
  }
});

test("even beats, skipped landings, extra strokes and beating through a rest lose points", () => {
  assert.equal(run("five").result?.total, 100);
  assert.ok(run("five", {hits: [0, 1.25, 2.5, 3.75]}).result!.total < 75);
  assert.ok(run("five", {hits: [0, 1, 2.5]}).result!.total < 80);
  assert.ok(run("compound", {hits: [0, .5, 1, 1.5]}).result!.total <= 55);
  assert.match(run("compound", {hits: [0, 1, 1.65]}).result!.evidence, /额外 8 拍/);
  assert.ok(run("fermata", {hits: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]}).result!.total < 90);
  assert.equal(run("suite", {hits: []}).result, null);
});

test("the next downbeat anticipated just before a round ends does not count against the final phrase", () => {
  const hits = [...targets.seven, 6.894];
  // Eight bars contain four identical phrases. The first three extra strokes
  // duplicate the next phrase's first hit. The final one starts a new round.
  const result = run("seven", { hits, bpm: 144, fps: 60, confirmation: .04 }).result;
  assert.match(result!.evidence, /命中 24 \/ 24 拍 · 额外 3 拍/);
});

test("left cues need movement and respond to the actual half beat and release", () => {
  for (const kind of ["offbeat", "fermata"] as const) {
    const good = run(kind);
    assert.ok(good.states.has(kind === "offbeat" ? "弦乐已进入" : "弦乐已收束"));
    const wrong = run(kind, {leftDelay: -.5});
    assert.ok(wrong.result!.total < good.result!.total - 20);
    const still = run(kind, {rest: true});
    assert.equal(still.states.has(kind === "offbeat" ? "弦乐已进入" : "弦乐已收束"), false);
    assert.ok(still.result!.total < 75);
  }
});

test("an interrupted or obscured exercise cannot become a new record", () => {
  assert.equal(run("suite", {end: 11.98}).result, null);
  assert.equal(run("suite", {end: 13}).result?.complete, false);
  assert.equal(run("five", {hideRight: () => true}).result, null);
  assert.equal(run("offbeat", {hideLeft: b => b % 8 >= 4 && b % 8 < 4.8}).result, null);
  const partial = run("fermata", {hideLeft: b => b >= 4.3 && b < 5.3});
  assert.match(partial.result!.evidence, /6 \/ 8 小节/);
  assert.equal(partial.result?.complete, false);
  assert.equal(run("seven", {hideRight: b => b > 4 && b < 4.1}).result?.complete, true);
});

test("a brief dropout at 144 BPM keeps an observed release but cannot create a cue", () => {
  const brief = { bpm: 144, fps: 30, hideLeft: (b: number) => b >= 4.39 && b < 4.59 };
  const clear = run("fermata", brief);
  assert.ok(clear.states.has("弦乐已收束"));
  assert.equal(clear.result?.complete, true);
  assert.match(clear.result!.evidence, /已评 8 \/ 8 小节/);
  for (const options of [{ ...brief, rest: true }, { ...brief, hideLeft: (b: number) => b >= 4.39 && b < 4.7 }]) {
    const { result } = run("fermata", options);
    assert.equal(result?.complete, false);
    assert.match(result!.evidence, /已评 6 \/ 8 小节.*第 1–2 小节左手画面不连续/);
  }
  const partial = run("fermata", { hideRight: b => b >= 10 && b < 30 });
  assert.match(partial.result!.evidence, /第 3–4 小节右手画面不连续（另有 1 处）/);
  assert.doesNotMatch(run("fermata", { end: 16 }).result!.evidence, /画面不连续/);
});

test("basic and advanced records never overwrite each other", () => {
  const values = new Map<string, string>();
  const prior = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: (key: string) => values.get(key), setItem: (key: string, value: string) => values.set(key, value),
  } });
  try {
    recordScore("patterns", 90);
    recordScore("advanced-five", 94);
    recordScore("advanced-five", 70);
    assert.deepEqual(readScores(), { patterns: 90 });
    assert.deepEqual(readScores(true), { "advanced-five": 94 });
    assert.equal(values.size, 2);
  } finally {
    if (prior) Object.defineProperty(globalThis, "localStorage", prior);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});

test("the larger duple framing uses three uninterrupted bars of the original, with a full buffer", () => {
  const normal = lessonFilm("two-beat", 2)!;
  const wide = lessonFilm("two-beat", 2, true)!;
  assert.equal(wide.src, normal.src);
  assert.deepEqual(wide.marks.map(m => m[1]), normal.marks.slice(4, 11).map(m => m[1]));
  assert.equal(lessonFilm("three-beat", 3, true), lessonFilm("three-beat", 3));
  const buffered = (spans: number[][]) => filmBuffered(wide, {
    length: spans.length, start: i => spans[i][0], end: i => spans[i][1],
  });
  assert.equal(buffered([[0, 5.28]]), false);
  assert.equal(buffered([[0, 5.28], [6, 8.15]]), false);
  assert.equal(buffered([[4.12, 8.15]]), true);
  for (const bpm of [48, 88, 144]) {
    const frame = (beat: number) => filmCue(wide, {beat, progress: 0, playing: true}, "two-beat", 2, bpm);
    for (let i = 0; i < 6; i++) {
      assert.equal(frame(i).time, wide.marks[i][1]);
      assert.ok(frame(i + .5).time > frame(i).time);
    }
    assert.equal(frame(6).time, frame(0).time);
    assert.equal(frame(6).loop, 1);
  }
});
