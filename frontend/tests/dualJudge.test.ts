import assert from "node:assert/strict";
import test from "node:test";
import { DualJudge } from "../src/lib/dualJudge";
import { gradeText, performanceFeedback } from "../src/lib/conductJudge";
import { createMeterTimeline } from "../src/lib/meter";
import { lessonPointAt } from "../src/lib/teaching/wristPatterns";

const timeline = createMeterTimeline(120, "4/4", [{ at: 10, time_signature: "3/4" }], 48);
const frame = (t: number) => ({ t, seconds: t / 1000, rate: 1 });
const hand = (ictusAt: number | null = null, x = .5) => ({ beat: { x, y: .5 }, ictusAt });

test("双手各自保留最后一拍，收拍不多计，新一局从第一拍开始", () => {
  const song = createMeterTimeline(120, "4/4", [], 16, "once");
  const play = (judge: DualJudge, t: number) =>
    judge.sample(frame(t + 40), { left: hand(t - 110), right: hand(t) }, frame);
  const first = new DualJudge(song);
  assert.equal(play(first, 15000), true);
  assert.equal(play(first, 15500), true);
  assert.equal(play(first, 15950), false);
  assert.equal(first.feedback.left.verdict!.counts.hit, 2);
  assert.equal(first.feedback.right.verdict!.counts.perfect, 2);
  const second = new DualJudge(song);
  assert.equal(play(second, 0), true);
  for (const side of ["left", "right"] as const) {
    const verdict = second.feedback[side].verdict!;
    assert.equal(verdict.serial, 0);
    assert.equal(verdict.best, 1);
    assert.equal(performanceFeedback(verdict)?.total, 1);
  }
});

test("one flash per shared beat, independent timing, missing strokes and scores", () => {
  const judge = new DualJudge(timeline);
  const sample = (now: number, left: number | null, right: number | null) =>
    judge.sample(frame(now), { left: hand(left), right: hand(right) }, frame);
  assert.equal(sample(9600, null, 9500), true);
  assert.equal(sample(9680, 9630, null), false);
  assert.equal(judge.feedback.right.verdict!.grade, "perfect");
  assert.equal(gradeText[judge.feedback.left.verdict!.grade], "命中");
  sample(9930, null, null);
  assert.equal(sample(10100, 10000, 10000), true);
  assert.equal(judge.feedback.left.verdict!.signature, "3/4");
  assert.equal(judge.feedback.right.verdict!.inBar, 1);
  for (const time of [10300, 10500, 10600, 10900, 11100]) {
    sample(time, null, time === 10600 ? 10500 : time === 11100 ? 11000 : null);
  }
  const { right, left } = judge.feedback;
  assert.equal(right.verdict!.combo, 4);
  assert.equal(performanceFeedback(right.verdict!)!.score, 100);
  assert.equal(left.verdict!.hint, "漏拍");
  assert.deepEqual(left.verdict!.counts, { perfect: 1, hit: 1, miss: 1 });
  assert.equal(performanceFeedback(left.verdict!)!.score, 57);
  assert.equal(judge.tempoRatio, 1);
});

test("both hands follow mirror paths, a reversed left motion does not affect the right", () => {
  for (const mirrored of [true, false]) {
    const judge = new DualJudge(timeline);
    for (let i = 1; i <= 25; i++) {
      const x = lessonPointAt(4, i / 25).x;
      const at = i === 25 ? 500 : null;
      judge.sample(frame(i * 20), { left: hand(at, mirrored ? 1 - x : x), right: hand(at, x) }, frame);
    }
    assert.equal(judge.feedback.right.verdict!.grade, "perfect");
    assert.equal(judge.feedback.left.verdict!.grade, mirrored ? "perfect" : "hit");
  }
});

test("occlusion suppresses only that hand's verdict without awarding or penalising it", () => {
  const judge = new DualJudge(timeline);
  judge.sample(frame(550), { left: hand(500), right: hand(500) }, frame);
  for (let t = 650; t < 2520; t += 100) {
    judge.sample(frame(t), { left: null, right: hand(t % 500 === 50 ? t - 50 : null) }, frame);
  }
  assert.equal(judge.feedback.left.tracked, false);
  assert.equal(judge.feedback.left.visible, false);
  assert.equal(judge.feedback.left.verdict!.counts.miss, 0);
  assert.equal(judge.feedback.right.verdict!.combo, 4);
  judge.sample(frame(2570), { left: hand(2500), right: hand(2500) }, frame);
  assert.equal(judge.feedback.left.verdict!.combo, 2);
  judge.pause();
  assert.equal(judge.feedback.right.visible, false);
  assert.equal(judge.feedback.right.verdict!.combo, 5);
});

test("staggered strokes share one tempo and the remaining hand takes over immediately", () => {
  const judge = new DualJudge(timeline);
  for (let beat = 1; beat <= 12; beat++) {
    const at = beat * 500;
    const delay = beat % 2 ? 100 : 130;
    judge.sample(frame(at + 45), { left: hand(), right: hand(at) }, frame);
    judge.sample(frame(at + delay + 45), { left: hand(at + delay), right: hand() }, frame);
    judge.sample(frame(at + 320), { left: hand(), right: hand() }, frame);
    assert.equal(judge.tempoRatio, 1);
  }
  assert.equal(judge.feedback.right.verdict!.counts.perfect, 12);
  assert.equal(judge.feedback.left.verdict!.counts.hit, 12);
  // 右手逐渐放慢，左手仍然保持原速。右手离开时不再沿用它的调速。
  for (let beat = 13; beat <= 15; beat++) {
    const at = beat * 500;
    const delay = (beat - 12) * 45;
    judge.sample(frame(at + 160), { left: hand(at + 120), right: hand(at + delay) }, frame);
    judge.sample(frame(at + 350), { left: hand(), right: hand() }, frame);
  }
  assert.ok(judge.tempoRatio < .98);
  judge.pause("right");
  assert.equal(judge.tempoRatio, 1);
  assert.ok(judge.sample(frame(8170), { left: hand(8120), right: null }, frame));
  assert.equal(judge.feedback.left.verdict!.combo, 16);
  assert.equal(judge.feedback.right.verdict!.combo, 15);
});
