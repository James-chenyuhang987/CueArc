import assert from "node:assert/strict";
import test from "node:test";
import { isInRegion, type RecognitionRegion } from "../src/lib/camera/recognitionRegion";
import { ConductingModel } from "../src/lib/camera/conductingModel";
import { guideAnchor, guideProjection, GUIDE_HEIGHT, GUIDE_SIZE } from "../src/lib/gestureMusic/guideLayout";
import { GestureRecognizer } from "../src/lib/gestureMusic/recognition";
import { PATTERNS, patternPointAt, samplePattern } from "../src/lib/teaching/patterns";
import { LESSON_PATTERNS, WRIST_PATTERNS } from "../src/lib/teaching/wristPatterns";
import { LESSONS } from "../src/lib/teaching/curriculum";
import { scoreSession } from "../src/lib/teaching/scoring";

const meters = [2, 3, 4] as const;
const ratios = [16 / 9, 4 / 3, 1, 9 / 16];
const regions: RecognitionRegion[] = ["left", "right", "full"];
const templates = [["classroom", LESSON_PATTERNS], ["legacy", WRIST_PATTERNS]] as const;

for (const [label, patterns] of templates) {
  test(`consecutive small camera bars keep the requested pace without skipping the trigger (${label})`, () => {
    const width = GUIDE_HEIGHT * 16 / 9;
    const bpm = 96;
    const beatMs = 60000 / bpm;
    const recognizer = new GestureRecognizer(undefined, "camera");
    const pattern = patterns[2];
    const project = guideProjection(pattern, width, "full", { size: GUIDE_SIZE.default, anchor: null });
    const matched: { bpm: number; t: number }[] = [];
    for (let t = 0; t <= 12 * beatMs + 450; t += 1000 / 30) {
      const p = project(patternPointAt(pattern, Math.min(12, t / beatMs)));
      const match = recognizer.add({ x: p.x / width, y: (GUIDE_HEIGHT - p.y) / width }, t);
      if (match) {
        assert.equal(match.meter, 2);
        matched.push({ bpm: match.bpm, t });
      }
    }
    assert.equal(matched.length, 6);
    for (const [i, match] of matched.entries()) {
      assert.ok(Math.abs(match.t - (i + 1) * 2 * beatMs) < 180);
      if (i) assert.ok(Math.abs(match.bpm - bpm) <= 4);
    }
  });

  test(`the camera guide starts at chest height and stays inside the chosen region, including rebounds (${label})`, () => {
    for (const meter of meters) for (const ratio of ratios) for (const region of regions) {
      const pattern = patterns[meter];
      const width = GUIDE_HEIGHT * ratio;
      const samples = samplePattern(pattern, 120);
      for (const size of [GUIDE_SIZE.min, GUIDE_SIZE.default, GUIDE_SIZE.max]) {
        for (const anchor of [null, { x: 0, y: 0 }, { x: 1, y: 1 }, { x: .3, y: .68 }]) {
          const project = guideProjection(pattern, width, region, { size, anchor });
          const screen = samples.map(project);
          const ys = screen.map(p => p.y / GUIDE_HEIGHT);
          assert.ok(screen.every(p => isInRegion(p.x / width, region)));
          assert.ok(Math.min(...ys) > .06 && Math.max(...ys) < .94);
          assert.ok(Math.max(...ys) - Math.min(...ys) <= size / 100 + .001);
          if (!anchor && size === GUIDE_SIZE.default) {
            assert.ok(Math.min(...ys) > .57);
            assert.ok(Math.abs(ys[0] - .82) < .001);
          }
        }
      }
    }
  });

  test(`a mirrored hand can position the first beat in either half, without affecting the drawing board (${label})`, () => {
    const width = 480;
    for (const region of regions) for (const meter of meters) {
      const hand = { x: region === "left" ? .25 : region === "right" ? .75 : .5, y: .73 };
      const anchor = guideAnchor(hand, region);
      const pattern = patterns[meter];
      const project = guideProjection(pattern, width, region, { size: 24, anchor });
      const origin = project(pattern.ictus[0]);
      assert.equal(origin.x, hand.x * width);
      assert.equal(origin.y, hand.y * GUIDE_HEIGHT);
      const paper = guideProjection(PATTERNS[meter], width, region);
      const expected = Math.min(region === "full" ? width : width / 2, GUIDE_HEIGHT) * .82;
      assert.ok(Math.abs(paper({x: 0, y: 0}).y - paper({x: 0, y: 1}).y - expected) < 1e-9);
    }
  });

  function play(meter: typeof meters[number], ratio: number, size: number, region: RecognitionRegion,
    bpm: number, fps: number, noise = 0) {
    const pattern = patterns[meter];
    const project = guideProjection(pattern, GUIDE_HEIGHT * ratio, region, { size, anchor: null });
    const recognizer = new GestureRecognizer(undefined, "camera");
    const matches = [];
    const duration = 60000 * meter / bpm;
    for (let t = 0; t < duration + 650; t += 1000 / fps) {
      const beat = Math.min(meter, t * bpm / 60000);
      const p = project(patternPointAt(pattern, beat));
      const norm = GUIDE_HEIGHT * Math.max(1, ratio);
      const match = recognizer.add({
        x: p.x / norm + noise * Math.sin(.032 * t),
        y: (GUIDE_HEIGHT - p.y) / norm + noise * Math.cos(.028 * t),
      }, t, Math.round(t / 33) % 2 ? "半握" : "张掌");
      if (match) matches.push(match);
    }
    return matches;
  }

  test(`small wrist motions on the actual guide play once for every meter, ratio and recognition half (${label})`, () => {
    for (const meter of meters) for (const ratio of ratios) for (const region of regions) {
      for (const size of [GUIDE_SIZE.min, GUIDE_SIZE.default, GUIDE_SIZE.max]) {
        const hits = play(meter, ratio, size, region, 96, 30);
        assert.deepEqual(hits.map(h => h.meter), [meter], JSON.stringify({ meter, ratio, region, size, hits }));
      }
    }
  });

  test(`relaxed fingers, slight jitter and changes of speed keep the default guide playable (${label})`, () => {
    for (const meter of meters) for (const ratio of [16 / 9, 4 / 3]) {
      for (const bpm of [60, 96, 144]) for (const fps of [20, 30]) {
        const hits = play(meter, ratio, GUIDE_SIZE.default, "full", bpm, fps, .0018);
        assert.deepEqual(hits.map(h => h.meter), [meter], JSON.stringify({ meter, ratio, bpm, fps, hits }));
      }
      const [match] = play(meter, ratio, GUIDE_SIZE.default, "full", 96, 30);
      assert.equal(match.grade, "标准");
      assert.ok(Math.abs(match.bpm - 96) <= 8);
    }
  });

  test(`the smallest guide still produces matching beats in the teaching recorder (${label})`, () => {
    const bpm = 88;
    const originPerf = 3000;
    for (const meter of meters) for (const ratio of [16 / 9, 4 / 3]) {
      const lesson = LESSONS.find(l => l.unit === 1 && l.meters[0] === meter)!;
      const model = new ConductingModel();
      model.setBaseBpm(bpm);
      const pattern = patterns[meter];
      const width = GUIDE_HEIGHT * ratio;
      const project = guideProjection(pattern, width, "full", { size: GUIDE_SIZE.min, anchor: null });
      const frames = [];
      const totalBeats = 8 * meter;
      for (let t = 1000; t < originPerf + (totalBeats + .5) * 60000 / bpm; t += 1000 / 30) {
        const p = project(patternPointAt(pattern, (t - originPerf) * bpm / 60000));
        const previous = model.lastIctusAt;
        const intent = model.read({ t, left: null, right: {
          x: 1 - p.x / width + .0025 * Math.sin(.04 * t),
          y: p.y / GUIDE_HEIGHT + .0025 * Math.cos(.053 * t),
          score: 1, spread: .3,
        } });
        const ictus = model.lastIctusAt !== previous;
        frames.push({ t, beat: model.lastView.beat, expr: null, ictus,
          ictusAt: ictus ? model.lastIctusAt : null, effort: intent.effort });
      }
      const result = scoreSession({
        grid: { originPerf, bpm, meter }, frames, startedAt: 1000, endedAt: frames[frames.length - 1].t,
      }, { totalBeats, meter, rubric: lesson.rubric, lessonId: patterns === LESSON_PATTERNS ? lesson.id : undefined });
      assert.equal(result.beats.matched, totalBeats);
      assert.ok(result.total >= 90, JSON.stringify({ meter, ratio, total: result.total, dimensions: result.dimensions }));
    }
  });
}
