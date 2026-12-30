import assert from "node:assert/strict";
import test from "node:test";
import type { HandFrame, HandPoint } from "../src/lib/camera/handTracker";
import {
  cameraFrameTime, createLevel, levelActionAt, levelBarAt, levelBeatAt, musicEndBeat, LEVELS,
  type ConductingLevel, type LevelAction,
} from "../src/lib/gestureMusic/levelChart";
import { LevelJudgment, levelProgress, type LevelGrade, type LevelUpdate } from "../src/lib/gestureMusic/levelJudgment";
import { motionPattern } from "../src/lib/teaching/motionTemplate";
import { LESSON_PATTERNS, lessonPointAt } from "../src/lib/teaching/wristPatterns";
import { outputLatency } from "../src/lib/teaching/metronome";
import { PATTERNS, patternPointAt, type Point } from "../src/lib/teaching/patterns";

test("all three games are playable and the Sousa cue chart uses two large beats", () => {
  const concert = createLevel("concert", 4);
  assert.equal(concert.meter, 2);
  assert.equal(concert.signature, "6/8 · 每小节两大拍");
  assert.ok(concert.recording?.url.endsWith(".mp3"));
  for (const mode of ["patterns", "rehearsal", "concert"] as const) {
    const level = createLevel(mode, 3);
    assert.equal(new Set(level.actions.map((action) => action.id)).size, level.actions.length);
    assert.ok(level.actions.every((action) => action.from < action.at && action.at < level.totalBeats));
  }
  assert.deepEqual(createLevel("rehearsal", 4).actions.map((action) => action.kind),
    ["pattern", "pattern", "entrance", "entrance", "crescendo", "diminuendo", "cutoff"]);
});

test("scoring grace does not delay the next cue or create an extra bar", () => {
  for (const [mode, count] of [["patterns", 4], ["concert", 32], ["rehearsal", 8]] as const) {
    const level = createLevel(mode, 3);
    assert.equal(musicEndBeat(level), count * level.meter);
    assert.equal(levelBarAt(level, level.totalBeats), count);
    assert.equal(levelActionAt(level, level.meter - 0.01).id, "bar-1");
    assert.equal(levelActionAt(level, level.meter).id, "bar-2");
    assert.equal(levelActionAt(level, level.totalBeats), level.actions.at(-1));
  }
});

test("左手四拍进入、八拍渐变，保留双手排练和右手单练各自的节奏", () => {
  const windows = (level: ConductingLevel) => level.actions.filter(action => action.kind !== "pattern")
    .map(({ id, from, at }) => [id, from, at]);
  assert.deepEqual(windows(createLevel("concert", 2)), [
    ["entry", 12, 16], ["crescendo", 20, 28], ["diminuendo", 32, 40], ["return", 44, 48], ["cutoff", 63, 64],
  ]);
  const pair = createLevel("rehearsal", 4);
  assert.deepEqual(windows(pair), [
    ["woodwind", 8, 12], ["brass", 12, 16], ["crescendo", 16, 24], ["diminuendo", 24, 32], ["cutoff", 31, 32],
  ]);
  assert.deepEqual([11.99, 12, 16, 24, 29.99, 30].map(beat => levelActionAt(pair, beat).id),
    ["woodwind", "brass", "crescendo", "diminuendo", "diminuendo", "cutoff"]);
  const single = createLevel("rehearsal", 4, true);
  assert.ok(single.actions.every(action => action.hand === "right"));
  assert.deepEqual(windows(single), [
    ["woodwind", 11, 12], ["brass", 15, 16], ["crescendo", 20, 24], ["diminuendo", 24, 28], ["cutoff", 31, 32],
  ]);
});

test("camera timestamps fall back to receipt time when unavailable or invalid", () => {
  assert.equal(cameraFrameTime(500, 465), 465);
  for (const missing of [undefined, 0, -1, NaN, Infinity, 1000]) {
    assert.equal(cameraFrameTime(500, missing), 500);
  }
});

test("beat clock accounts for signed audio offset and caps camera delay compensation", () => {
  assert.equal(levelBeatAt(2.25, 0.50, 250), 4);
  assert.equal(levelBeatAt(2.25, 0.50, 200, 50), 4);
  assert.equal(levelBeatAt(1.875, 0.50, -125), 4);
  assert.equal(levelBeatAt(2.24, 0.50, 120, 999), 4);
});

function input(points: Partial<Record<"left" | "right", Point>>, beat: number): HandFrame {
  const convert = (point: Point | undefined): HandPoint | null => point ? {
    x: 1 - point.x, y: 1 - point.y, score: 1, spread: 0,
  } : null;
  return { t: beat * 700, left: convert(points.left), right: convert(points.right) };
}

function trial(level: ConductingLevel, action: LevelAction, path: (beat: number) => Point | null, hand = action.hand) {
  const judge = new LevelJudgment({ ...level, actions: [action] });
  const results: LevelUpdate[] = [];
  let motion = null;
  for (let beat = action.from - 0.20; beat < action.at + 0.35; beat += 1 / 24) {
    const point = path(beat);
    results.push(...judge.update(input(point ? { [hand]: point } : {}, beat), beat));
    if (judge.dynamics !== null) motion = judge.dynamics.progress;
  }
  results.push(...judge.expire(action.at + 0.40));
  assert.equal(results.length, 1);
  return { grade: results[0].grade, motion };
}

function cuePhase(action: LevelAction, beat: number) {
  return Math.max(0, Math.min(1, (beat - action.from) / (action.at - action.from)));
}

function liftHeight(action: LevelAction, beat: number) {
  return 1 - 2 * Math.abs(cuePhase(action, beat) - .5);
}

test("a temporary zero device delay on resume does not jump forward or drop a 144 BPM bar", () => {
  const ctx = (delay: number) => ({ outputLatency: delay, baseLatency: .0058 }) as AudioContext;
  const level = createLevel("patterns", 2);
  const judge = new LevelJudgment(level);
  const seconds = 60 / 144;
  let delay = 0;
  const results: LevelUpdate[] = [];
  for (let i = -4; i <= 31; i++) {
    if (i === 9) judge.interrupt();
    const b = i * .08;
    delay = outputLatency(ctx(i === 9 ? 0 : .16), delay);
    const clock = levelBeatAt(b * seconds + .16, seconds, delay * 1000);
    assert.ok(Math.abs(clock - b) < 1e-6);
    results.push(...judge.update(input({ right: lessonPointAt(2, b) }, b), clock), ...judge.expire(clock));
  }
  assert.deepEqual(results.map(result => result.grade), ["standard"]);
  assert.equal(outputLatency(ctx(NaN), delay), .16);
  assert.equal(outputLatency(ctx(.035), delay), .035);
  assert.equal(outputLatency(ctx(0)), .0058);
});

test("timed pattern accepts both textbook and physical forms for every meter", () => {
  for (const meter of [2, 3, 4] as const) {
    const level = createLevel("patterns", meter);
    for (const template of [motionPattern(meter), PATTERNS[meter]]) {
      const follow = (beat: number) => {
        const p = patternPointAt(template, beat);
        return { x: 0.51 + p.x * 0.34, y: 0.21 + p.y * 0.28 };
      };
      assert.notEqual(trial(level, level.actions[0], follow).grade, "miss");
    }
  }
});

test("precise loops stay standard across a mid-bar pause at different speeds and frame rates", () => {
  for (const meter of [2, 3, 4] as const) {
    const level = createLevel("patterns", meter);
    for (const template of [PATTERNS[meter], motionPattern(meter), LESSON_PATTERNS[meter]]) {
      for (const bpm of [60, 76, 84, 119, 144]) {
        for (const fps of [12, 15, 24, 30, 60]) {
          const judge = new LevelJudgment(level);
          const results: LevelUpdate[] = [];
          let paused = false;
          for (let beat = -0.21; beat < level.totalBeats; beat += bpm / 60 / fps) {
            if (!paused && beat > meter / 2) {
              judge.interrupt();
              paused = true;
            }
            const p = patternPointAt(template, beat);
            const right = { x: 0.35 + p.x * 0.35, y: 0.35 + p.y * 0.35 };
            results.push(...judge.update(input({ right }, beat), beat), ...judge.expire(beat));
          }
          results.push(...judge.expire(Infinity));
          assert.deepEqual(results.map(r => r.grade), Array(4).fill("standard"), `${meter}/4 ${bpm} BPM ${fps} fps`);
        }
      }
    }
  }
});

test("the two-beat swing taught in class also lands in the 6/8 concert", () => {
  const level = createLevel("concert", 2);
  const bars = level.actions.filter(a => a.kind === "pattern");
  assert.equal(bars.length, 31);
  for (const action of bars) {
    const play = (beat: number) => lessonPointAt(2, beat - action.from);
    assert.equal(trial(level, action, play).grade, "standard");
    assert.equal(trial(level, action, play, "left").grade, "miss");
    assert.equal(trial(level, action, b => play(-b)).grade, "miss");
  }
});

test("repositioning the hand during a pause cannot supply a missing entrance landing", () => {
  const level = createLevel("rehearsal", 4);
  const action = level.actions.find(a => a.id === "woodwind")!;
  const judge = new LevelJudgment({ ...level, actions: [action] });
  const emit = (phase: number, y: number) => {
    const beat = action.from + phase;
    return judge.update(input({ left: { x: 0.25, y } }, beat), beat);
  };
  for (let i = 0; i <= 38; i++) emit(i / 10, .3 + .45 * Math.min(i / 20, 1));
  judge.interrupt();
  assert.deepEqual(emit(3.91, 0.3), []);
  assert.deepEqual(judge.expire(Infinity), [{ action, grade: "miss" }]);
});

test("static poses, a wrong meter, and matching movement on the wrong hand miss", () => {
  const level = createLevel("patterns", 4);
  const action = level.actions[0];
  const triple = (beat: number) => patternPointAt(motionPattern(3), beat * 3 / 4);
  const four = (beat: number) => patternPointAt(motionPattern(4), beat);
  assert.equal(trial(level, action, () => ({ x: 0.6, y: 0.5 })).grade, "miss");
  assert.equal(trial(level, action, triple).grade, "miss");
  assert.equal(trial(level, action, four, "left").grade, "miss");
});

test("entrances need a lift and a timed landing, without crossing to a screen target", () => {
  const level = createLevel("rehearsal", 4);
  for (const action of level.actions.filter(a => a.kind === "entrance")) {
    const position = .32;
    const prep = (beat: number) => ({ x: position, y: 0.40 + liftHeight(action, beat) * 0.22 });
    assert.equal(trial(level, action, prep).grade, "standard");
    assert.equal(trial(level, action, beat => ({ ...prep(beat), x: 1 - position })).grade, "standard");
    assert.equal(trial(level, action, () => ({ x: position, y: 0.65 })).grade, "miss");
  }
});

test("height drives dynamics and a lift followed by an inward movement releases the ensemble", () => {
  const level = createLevel("rehearsal", 4);
  const rising = level.actions.find(a => a.kind === "crescendo")!;
  const falling = level.actions.find(a => a.kind === "diminuendo")!;
  const travel = (action: LevelAction, sign: number) => (beat: number) => ({
    x: 0.32, y: 0.50 + sign * cuePhase(action, beat) * 0.28,
  });
  assert.ok(trial(level, rising, travel(rising, 1)).motion! > 0.8);
  assert.ok(trial(level, falling, travel(falling, -1)).motion! > 0.7);
  assert.equal(trial(level, rising, travel(rising, -1)).grade, "miss");

  const cutoff = level.actions.find(a => a.kind === "cutoff")!;
  const closing = (beat: number) => {
    const phase = Math.min(1, Math.max(0, beat - cutoff.from));
    return phase < 0.5 ? { x: 0.70, y: 0.35 + 0.45 * phase }
      : { x: 0.70 - 0.52 * (phase - 0.5), y: 0.575 - 0.40 * (phase - 0.5) };
  };
  assert.equal(trial(level, cutoff, closing).grade, "standard");
  assert.equal(trial(level, cutoff, beat => ({ ...closing(beat), x: 0.70 })).grade, "miss");
});

test("a distinct four-frame prep and landing can still score in right-only rehearsal at a low frame rate", () => {
  const level = createLevel("rehearsal", 4, true);
  const action = level.actions.find(a => a.id === "woodwind")!;
  const judge = new LevelJudgment({ ...level, actions: [action] });
  const samples = [[0, 0.42], [0.30, 0.53], [0.58, 0.66], [0.95, 0.42]];
  const grades = samples.flatMap(([phase, y]) =>
    judge.update(input({ right: { x: 0.68, y } }, action.from + phase), action.from + phase),
  );
  assert.deepEqual(grades, [{ action, grade: "standard" }]);
});

test("game timing accepts modest phase shifts and small loops but rejects another meter, reversal or a partial stroke", () => {
  const meters = [2, 3, 4] as const;
  for (const meter of meters) {
    const level = createLevel("patterns", meter);
    const action = level.actions[0];
    for (const samples of [6, 11, 20, 30]) {
      for (const shift of [-.30, -.15, 0, .15, .30]) {
        const run = (path: (beat: number) => Point, scale = .32) => {
          const judge = new LevelJudgment({ ...level, actions: [action] });
          const results: LevelUpdate[] = [];
          for (let beat = -.98; beat < meter + .36; beat += 1 / samples) {
            const p = path(beat - shift);
            const point = {
              x: .23 + scale * p.x + Math.cos(beat * 88) * .001,
              y: .37 + scale * p.y + Math.sin(beat * 15) * .001,
            };
            results.push(...judge.update(input({ right: point }, beat), beat));
          }
          results.push(...judge.expire(Infinity));
          assert.equal(results.length, 1);
          return results[0].grade;
        };
        const context = `meter ${meter}, samples per beat ${samples}, offset ${shift}`;
        for (const other of meters) {
          for (const template of [PATTERNS[other], motionPattern(other)]) {
            const movement = (beat: number) => patternPointAt(template, beat * other / meter);
            if (other === meter) {
              assert.notEqual(run(movement), "miss", context);
              assert.notEqual(run(movement, .069), "miss", context + " small");
              assert.equal(run(b => movement(-b)), "miss", context + " reversed");
            } else {
              assert.equal(run(movement), "miss", context + " played " + other);
            }
          }
        }
        for (const direction of [-1, 1]) {
          assert.equal(run(b => ({
            x: .5 + .42 * Math.sin(2 * Math.PI * b / meter),
            y: .5 + direction * .42 * Math.cos(2 * Math.PI * b / meter),
          })), "miss", context + " circle");
        }
        assert.equal(run(b => {
          const d = Math.sin(Math.PI * 2 * b / meter);
          return { x: .55 + .3 * d, y: .45 + .29 * d };
        }), "miss", context + " line");
        assert.equal(run(b => patternPointAt(PATTERNS[meter], Math.max(0, Math.min(b, meter * .65)))),
          "miss", context + " unfinished");
      }
    }
  }
});

test("small expressive gestures earn partial credit only in the intended direction", () => {
  const level = createLevel("rehearsal", 4);
  for (const action of level.actions.filter(a => a.kind === "crescendo" || a.kind === "diminuendo")) {
    const sign = action.kind === "crescendo" ? 1 : -1;
    const path = (direction: number) => (beat: number) => ({
      x: .32, y: .45 + direction * cuePhase(action, beat) * .10,
    });
    assert.equal(trial(level, action, path(sign)).grade, "close");
    assert.equal(trial(level, action, path(-sign)).grade, "miss");
  }
  const entry = level.actions.find(a => a.id === "woodwind")!;
  const small = (beat: number) => ({ x: .3, y: .4 + .052 * liftHeight(entry, beat) });
  assert.equal(trial(level, entry, small).grade, "close");
  assert.equal(trial(level, entry, b => ({ ...small(b), x: .8 })).grade, "close");
});

test("chart order determines score and streak, partial hits keep the streak and misses break it", () => {
  const level = createLevel("patterns", 4);
  const progress = (...grades: LevelGrade[]) =>
    levelProgress(level, Object.fromEntries(grades.map((grade, i) => [level.actions[i].id, grade]).reverse()));
  assert.deepEqual(progress(), { points: 0, hits: 0, combo: 0, bestCombo: 0, stars: 0 });
  assert.deepEqual(progress("standard", "close", "miss", "close"),
    { points: 240, hits: 3, combo: 1, bestCombo: 2, stars: 1 });
  assert.equal(progress("standard", "standard", "miss", "miss").stars, 1);
  assert.equal(progress("close", "close", "close", "close").stars, 2);
  assert.equal(progress("standard", "standard", "standard", "close").stars, 3);
});

test("fast games accept late complete loops through the last bar without granting precision", () => {
  for (const meter of [2, 3, 4] as const) {
    for (const bpm of [119, 144]) for (const fps of [15, 24, 30]) for (const delay of [150, 200]) {
      const level = createLevel("patterns", meter);
      const judge = new LevelJudgment(level, bpm);
      const grades: LevelGrade[] = [];
      // Follow the on-screen dot after a human reaction plus a display and camera frame.
      const lag = (delay + 55) * bpm / 60000;
      for (let beat = -.4; beat <= level.totalBeats + 1; beat += bpm / 60 / fps) {
        const p = lessonPointAt(meter, Math.max(0, Math.min(beat - lag, musicEndBeat(level))));
        const right = { x: .23 + p.x * .48, y: .30 + p.y * .40 };
        grades.push(...judge.update(input({ right }, beat), beat).map(u => u.grade),
          ...judge.expire(beat).map(u => u.grade));
      }
      assert.deepEqual(grades, Array(4).fill("close"), JSON.stringify({ meter, bpm, fps, delay }));
    }
  }
});

test("the late window cannot rescue a wrong hand, wrong meter, reversed swing or held pose", () => {
  for (const meter of [2, 3, 4] as const) {
    const level = createLevel("patterns", meter);
    for (const kind of ["wrongHand", "wrongMeter", "reverse", "still", "tooLate"]) {
      const judge = new LevelJudgment(level, 119);
      const hits = [];
      for (let beat = -.4; beat < meter + .85; beat += .06) {
        const phase = beat - (kind === "tooLate" ? 1.1 : .48);
        const other = meter === 2 ? 3 : 2;
        const point = kind === "wrongMeter" ? lessonPointAt(other, phase * other / meter)
          : lessonPointAt(meter, kind === "reverse" ? -phase : kind === "still" ? 0 : phase);
        hits.push(...judge.update(input({ [kind === "wrongHand" ? "left" : "right"]: point }, beat), beat));
      }
      assert.equal(hits.length, 0, meter + " " + kind);
      assert.equal(judge.expire(meter + .85)[0].grade, "miss");
    }
  }
});

test("replaying an interrupted bar preserves previous hits and misses exactly once", () => {
  const level = createLevel("patterns", 2);
  const previous = { "bar-1": "miss", "bar-2": "standard" } as const;
  const judge = new LevelJudgment(level, 119);
  judge.update(input({ right: lessonPointAt(2, 5.5) }, 5.5), 5.5);
  judge.reset(previous);
  const updates = [];
  for (let beat = 2; beat < 9; beat += .06) {
    const right = lessonPointAt(2, Math.max(4, beat));
    updates.push(...judge.update(input({ right }, beat), beat), ...judge.expire(beat));
  }
  assert.deepEqual(updates.map(u => [u.action.id, u.grade]), [["bar-3", "standard"], ["bar-4", "standard"]]);
});

test("the first game is a short single-hand round, with one score per completed bar", () => {
  const first = LEVELS[0];
  assert.equal(first.id, "patterns");
  assert.equal(first.bpm, 76);
  for (const meter of [2, 3, 4] as const) {
    const level = createLevel(first.id, meter);
    assert.equal(level.actions.length, 4);
    const judge = new LevelJudgment(level, first.bpm);
    const results: Record<string, LevelGrade> = {};
    for (let beat = -.25; beat < level.totalBeats; beat += first.bpm / 60 / 30) {
      const hand = beat > meter + .2 && beat < 2 * meter - .2 ? {} : { right: lessonPointAt(meter, beat) };
      const events = [...judge.update(input(hand, beat), beat), ...judge.expire(beat)];
      for (const { action, grade } of events) {
        assert.equal(results[action.id], undefined);
        results[action.id] = grade;
      }
    }
    assert.deepEqual(Object.values(results), ["standard", "miss", "standard", "standard"]);
    assert.deepEqual(levelProgress(level, results), { points: 300, hits: 3, combo: 2, bestCombo: 2, stars: 2 });
  }
});

test("曲目挑战中普通命中得 80 分，按全曲动作总数评星", () => {
  const level = createLevel("concert", 2);
  const partial = levelProgress(level, {
    "bar-1": "miss", "bar-2": "close", "bar-3": "close", "bar-4": "close",
    "bar-5": "miss", "bar-6": "miss", "bar-7": "miss", "bar-8": "close",
  });
  assert.deepEqual(partial, { points: 320, hits: 4, combo: 1, bestCombo: 3, stars: 0 });
  const score = (grades: LevelGrade[]) =>
    levelProgress(level, Object.fromEntries(grades.map((grade, i) => [level.actions[i].id, grade])));
  assert.equal(score(["standard", "standard", "standard"]).stars, 0);
  assert.equal(score(Array(18).fill("close")).stars, 1);
  assert.equal(score(Array(31).fill("standard")).stars, 2);
  assert.equal(score(Array(36).fill("standard")).stars, 3);
  assert.equal(levelProgress(createLevel("rehearsal", 4), { "bar-1": "close" }).points, 70);
});

test("119 BPM 的曲目挑战接受小幅回弹、轻微延迟和短暂掉帧，整段右手拍型逐一计分", () => {
  const level = createLevel("concert", 2);
  for (const fps of [12, 15, 24, 30]) for (const move of ["small", "shallow", "dropped", "late", "steady"]) {
    const judge = new LevelJudgment(level, 119);
    const updates: LevelUpdate[] = [];
    const lag = (move === "late" ? .22 : .09) * 119 / 60;
    for (let beat = -.7; beat < level.totalBeats + .5; beat += 119 / 60 / fps) {
      const p = lessonPointAt(2, beat - lag);
      const right = {
        x: .4 + p.x * (move === "small" ? .076 : .28) + .003 * Math.sin(beat * 19),
        y: .4 + p.y * (move === "small" || move === "shallow" ? .07 : .28) + .002 * Math.cos(beat * 17),
      };
      const hidden = move === "dropped" && beat % 2 > .55 && beat % 2 < .78;
      updates.push(...judge.update(input(hidden ? {} : { right }, beat), beat), ...judge.expire(beat));
    }
    assert.equal(updates.length, level.actions.length);
    const bars = updates.filter(u => u.action.kind === "pattern");
    assert.deepEqual(bars.map(u => u.action.id), level.actions.filter(a => a.kind === "pattern").map(a => a.id));
    assert.ok(bars.every(u => u.grade !== "miss"), fps + " " + move);
    if (move === "steady") assert.ok(bars.every(u => u.grade === "standard"), String(fps));
    assert.ok(updates.filter(u => u.action.hand === "left").every(u => u.grade === "miss"));
  }
});

test("曲目挑战仍拒绝微抖、半圈、反向、错误拍型、画圈和漏掉整拍", () => {
  const level = createLevel("concert", 2);
  const action = level.actions[0];
  for (const path of [
    (b: number) => ({ x: .5 + .006 * Math.sin(b * 17), y: .5 + .005 * Math.cos(b * 19) }),
    (b: number) => lessonPointAt(2, Math.min(b, 1)),
    (b: number) => lessonPointAt(2, -b),
    (b: number) => lessonPointAt(3, b * 1.5),
    (b: number) => lessonPointAt(4, b * 2),
    (b: number) => ({ x: .5 + .3 * Math.sin(b * Math.PI), y: .5 + .3 * Math.cos(b * Math.PI) }),
    (b: number) => b > .45 && b < 1.45 ? null : lessonPointAt(2, b),
  ]) assert.equal(trial(level, action, path).grade, "miss");
});

test("双手配合与右手单练使用同一拍点，所有提示都能在胸前完成", () => {
  for (const single of [true, false]) {
    const level = createLevel("rehearsal", 4, single);
    for (const action of level.actions.filter(a => a.kind === "entrance")) {
      assert.equal(action.hand, single ? "right" : "left");
      assert.equal(action.at % 4, 0);
      const path = (beat: number) => ({
        x: single ? .67 : .32, y: .38 + .09 * liftHeight(action, beat),
      });
      assert.equal(trial(level, action, path).grade, "standard");
      assert.equal(trial(level, action, path, single ? "left" : "right").grade, "miss");
    }
    for (const a of level.actions.filter(a => a.kind === "crescendo" || a.kind === "diminuendo")) {
      const sign = a.kind === "crescendo" ? 1 : -1;
      assert.equal(trial(level, a, b => ({ x: .48, y: .5 + (b > a.at - .3 ? sign * .2 : 0) })).grade, "miss");
    }
  }
});

test("左手一拍急提、半途突变或整拍出镜不能代替慢动作", () => {
  const level = createLevel("concert", 2);
  const entry = level.actions.find(a => a.kind === "entrance")!;
  for (const center of [.5, 2, 3.5]) {
    const flick = (beat: number) => ({ x: .3, y: .35 + .2 * Math.max(0, 1 - 2 * Math.abs(beat - entry.from - center)) });
    assert.equal(trial(level, entry, flick).grade, "miss");
  }
  const repeated = (beat: number) => ({ x: .3, y: .35 + lessonPointAt(2, beat).y * (.20 + .04 * liftHeight(entry, beat)) });
  assert.equal(trial(level, entry, repeated).grade, "miss");
  const swell = level.actions.find(a => a.kind === "crescendo")!;
  assert.equal(trial(level, swell, b => ({ x: .3, y: .35 + .2 * Math.min(1, Math.max(0, b - swell.from - 3.5)) })).grade, "miss");
  assert.equal(trial(level, swell, b => b > swell.from + 2 && b < swell.from + 3 ? null
    : { x: .3, y: .35 + .2 * cuePhase(swell, b) }).grade, "miss");
});

test("双手排练接受左手轻微滞后与短暂漏帧，最后渐弱与收拍独立计分", () => {
  const level = createLevel("rehearsal", 4);
  const [woodwind, brass, swell, fade] = level.actions.filter(action => action.hand === "left");
  for (const bpm of [60, 84, 119, 144]) for (const fps of [12, 30]) for (const lag of [0, .22]) {
    const judge = new LevelJudgment(level, bpm);
    const updates: LevelUpdate[] = [];
    const step = bpm / 60 / fps;
    for (let beat = -.5; beat < level.totalBeats; beat += step) {
      let right = lessonPointAt(4, beat);
      if (beat >= 31) {
        const phase = Math.min(1, beat - 31);
        right = { x: .71 - .17 * Math.max(0, 2 * phase - 1), y: .35 + .16 * Math.sin(phase * Math.PI) };
      }
      const b = beat - lag * bpm / 60;
      const hidden = beat >= 13 && beat < 13 + step * 2;
      const left = hidden ? undefined : { x: .3, y: .35 + .16 * (liftHeight(woodwind, b) + liftHeight(brass, b)
        + cuePhase(swell, b) - cuePhase(fade, b)) + .002 * Math.sin(beat * 19) };
      updates.push(...judge.update(input({ left, right }, beat), beat), ...judge.expire(beat));
    }
    assert.equal(updates.length, 7);
    assert.deepEqual(updates.filter(u => u.grade === "miss").map(u => u.action.id), [], JSON.stringify({ bpm, fps, lag }));
  }
});

test("进行曲全段双手独立判定，按乐句预告并以收拍替换最后一圈", () => {
  const level = createLevel("concert", 2);
  const cues = level.actions.filter(a => a.kind !== "pattern");
  assert.deepEqual(cues.map(a => a.kind), ["entrance", "crescendo", "diminuendo", "entrance", "cutoff"]);
  for (const cue of cues) assert.equal(levelActionAt(level, cue.from - .6).id, cue.id);
  for (const fps of [12, 24, 30]) {
    const judge = new LevelJudgment(level, 119);
    const updates: LevelUpdate[] = [];
    for (let beat = -.5; beat < level.totalBeats + .5; beat += 119 / 60 / fps) {
      const point = lessonPointAt(2, beat);
      let right = { x: .54 + .3 * point.x, y: .28 + .3 * point.y };
      if (beat >= 63) {
        const phase = Math.min(1, beat - 63);
        right = { x: .71 - .17 * Math.max(0, 2 * phase - 1), y: .35 + .16 * Math.sin(phase * Math.PI) };
      }
      const left = { x: .3, y: .36 + .16 * (liftHeight(cues[0], beat) + liftHeight(cues[3], beat)
        + cuePhase(cues[1], beat) - cuePhase(cues[2], beat)) };
      updates.push(...judge.update(input({ left, right }, beat), beat), ...judge.expire(beat));
    }
    assert.equal(new Set(updates.map(u => u.action.id)).size, 36);
    assert.equal(updates.length, 36);
    assert.deepEqual(updates.filter(u => u.grade === "miss").map(u => u.action.id), [], fps + " fps");
  }
});
