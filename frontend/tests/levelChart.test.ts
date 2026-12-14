import assert from "node:assert/strict";
import test from "node:test";
import type { HandFrame, HandPoint } from "../src/lib/camera/handTracker";
import {
  cameraFrameTime, createLevel, levelActionAt, levelBarAt, levelBeatAt, musicEndBeat,
  type ConductingLevel, type LevelAction,
} from "../src/lib/gestureMusic/levelChart";
import { LevelJudgment, type LevelUpdate } from "../src/lib/gestureMusic/levelJudgment";
import { motionPattern } from "../src/lib/teaching/motionTemplate";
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
  for (const [mode, count] of [["patterns", 4], ["concert", 8], ["rehearsal", 7]] as const) {
    const level = createLevel(mode, 3);
    assert.equal(musicEndBeat(level), count * level.meter);
    assert.equal(levelBarAt(level, level.totalBeats), count);
    assert.equal(levelActionAt(level, level.meter - 0.01).id, "bar-1");
    assert.equal(levelActionAt(level, level.meter).id, "bar-2");
    assert.equal(levelActionAt(level, level.totalBeats), level.actions.at(-1));
  }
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
    for (const template of [PATTERNS[meter], motionPattern(meter)]) {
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

test("repositioning the hand during a pause cannot supply a missing entrance landing", () => {
  const level = createLevel("rehearsal", 4);
  const action = level.actions.find(a => a.id === "woodwind")!;
  const judge = new LevelJudgment({ ...level, actions: [action] });
  const emit = (phase: number, y: number) => {
    const beat = action.from + phase;
    return judge.update(input({ left: { x: 0.25, y } }, beat), beat);
  };
  emit(0, 0.3);
  emit(0.30, 0.5);
  emit(0.6, 0.75);
  emit(0.85, 0.72);
  judge.interrupt();
  assert.deepEqual(emit(0.91, 0.3), []);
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

test("entrances require a lift and landing in the indicated half of the mirrored camera", () => {
  const level = createLevel("rehearsal", 4);
  for (const action of level.actions.filter(a => a.kind === "entrance")) {
    const position = action.region === "left" ? 0.32 : 0.68;
    const lift = (beat: number) => Math.max(0, 1 - Math.abs(beat - (action.from + 0.55)) / 0.47);
    const prep = (beat: number) => ({ x: position, y: 0.40 + lift(beat) * 0.22 });
    assert.equal(trial(level, action, prep).grade, "standard");
    assert.equal(trial(level, action, beat => ({ ...prep(beat), x: 1 - position })).grade, "miss");
    assert.equal(trial(level, action, () => ({ x: position, y: 0.65 })).grade, "miss");
  }
});

test("height drives dynamics and a lift followed by an inward movement releases the ensemble", () => {
  const level = createLevel("rehearsal", 4);
  const rising = level.actions.find(a => a.kind === "crescendo")!;
  const falling = level.actions.find(a => a.kind === "diminuendo")!;
  const travel = (action: LevelAction, sign: number) => (beat: number) => ({
    x: 0.32, y: 0.50 + sign * (beat - action.from) * 0.07,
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

test("a distinct four-frame prep and landing can still score at a low frame rate", () => {
  const level = createLevel("rehearsal", 4);
  const action = level.actions.find(a => a.id === "woodwind")!;
  const judge = new LevelJudgment({ ...level, actions: [action] });
  const samples = [[0, 0.42], [0.30, 0.53], [0.58, 0.66], [0.95, 0.42]];
  const grades = samples.flatMap(([phase, y]) =>
    judge.update(input({ left: { x: 0.32, y } }, action.from + phase), action.from + phase),
  );
  assert.deepEqual(grades, [{ action, grade: "standard" }]);
});
