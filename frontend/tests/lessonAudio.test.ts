import test from "node:test";
import assert from "node:assert/strict";
import { LessonTimeline } from "../src/lib/teaching/lessonAudio";
import { scoreSession } from "../src/lib/teaching/scoring";
import { lessonPointAt } from "../src/lib/teaching/wristPatterns";
import { findLesson } from "../src/lib/teaching/curriculum";

test("variable-tempo audio and grading use the same time grid", () => {
  for (const bpm of [48, 96, 144]) for (const meter of [3,4] as const) {
    const timeline = new LessonTimeline("tempo-change", meter, bpm, 8);
    const grid = {bpm, meter, originPerf:1450};
    const times = timeline.seconds.map(t => grid.originPerf + t * 1000);
    assert.ok(times[2*meter] - times[2*meter - 1] > times[1] - times[0]);
    const frames = times.slice(0,-1).flatMap((at,i) => Array.from({length:32}, (_,j) => ({
      t:at+(times[i+1]-at)*j/32, beat:lessonPointAt(meter,i+j/32), expr:null,
      ictus:j===0, ictusAt:j===0?at:null, effort:.4,
    })));
    const normalized = timeline.normalize({grid,frames,startedAt:0,endedAt:times.at(-1)!});
    const score = scoreSession(normalized, { meter, totalBeats:8*meter, rubric:findLesson("tempo-change")!.rubric, lessonId:"tempo-change" });
    assert.equal(score.beats.matched,8*meter);
    assert.ok(score.total >= 98);
  }
});

test("articulation feedback measures changing rebound size and excludes a stationary bar", () => {
  const grid = { bpm: 100, meter: 4, originPerf: 0 };
  const contrast = (ratio: number) => {
    const frames = Array.from({ length: 720 }, (_, i) => {
      const t = i * 80/3, beat = t / 600, point = lessonPointAt(4, beat);
      return { t, beat: { x: point.x, y: point.y * (beat % 8 < 4 ? 1 : ratio) }, expr: null,
        ictus: false, ictusAt: null, effort: .5 };
    });
    return scoreSession({grid, frames, startedAt:0, endedAt:19200},
      {meter:4, rubric:findLesson("articulation")!.rubric, totalBeats:32, lessonId:"articulation"}).dimensions[0].score!;
  };
  assert.ok(contrast(.76) >= 95);
  assert.ok(contrast(1) < 20);
  assert.equal(contrast(0),0);
});
