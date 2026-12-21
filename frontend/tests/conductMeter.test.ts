import assert from "node:assert/strict";
import test from "node:test";
import { createMeterTimeline, matchesTempo, measureProgress, meterInfo, meterPlan, meterPosition, METER_OPTIONS } from "../src/lib/meter";
import type { Project, Take } from "../src/lib/api";
import { ConductJudge, ExpressionJudge, performanceFeedback, windows } from "../src/lib/conductJudge";
import { ConductingModel } from "../src/lib/camera/conductingModel";
import { liveIctus } from "../src/lib/camera/ictusDetector";
import { PlaybackClock } from "../src/lib/playbackClock";
import { meterSummary } from "../src/lib/duration";
import { guidePointAt, lessonPointAt } from "../src/lib/teaching/wristPatterns";

const change = (at = 10, time_signature = "3/4") => ({ at, time_signature });
const timeline = createMeterTimeline(120, "4/4", [change()], 48);
const frame = (seconds: number, rate = 1, x?: number) => ({ t: seconds * 1000 / rate, seconds, rate, x });
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-7, a + " ≠ " + b);

test("现场变拍照常计分，曲末不提示回到开头，提前挥拍和漏拍都不跨局", () => {
  for (const duration of [5.5, 16, 48, 120, 180]) {
    const song = createMeterTimeline(120, "4/4", [change(2)], duration, "once");
    assert.equal(meterPosition(song, 1.9).next?.signature, "3/4");
    for (const at of [duration - .01, duration, duration + .25]) {
      const end = meterPosition(song, at);
      assert.equal(end.next, null);
      assert.equal(end.landingMeter, undefined);
      assert.equal(end.span.timeSignature, "3/4");
      assert.equal(end.seconds, Math.min(duration, at));
      assert.equal(end.serial, song.pulses.length - 1);
    }
    for (const rate of [.7, 1, 1.3]) {
      const judge = new ConductJudge(song, false);
      const hit = (s: number) => judge.sample(frame(s, rate), frame(s, rate));
      assert.equal(hit(1.95)[0].signature, "3/4");
      assert.equal(hit(duration - .5)[0].grade, "perfect");
      assert.deepEqual(hit(duration - .05), []);
      for (let i = 0; i <= 6; i++) assert.deepEqual(judge.sample(frame(duration + i * .1, rate)), []);
      assert.deepEqual(hit(duration + .65), []);
    }
  }
});

test("short meter plans show transition times, long ones keep the stage header compact", () => {
  const single = { time_signature: "4/4" };
  assert.equal(meterSummary(single), "4/4");
  assert.equal(meterSummary({ ...single, meter_changes: [change()] }), "4/4 · 0:10 转 3/4");
  const meter_changes = [change(), change(26, "6/8"), change(35, "2/2"), change(45, "3/8")];
  assert.equal(meterSummary({ ...single, meter_changes }), "4/4 起 · 4 次换拍");
});

test("48 seconds: the first ten are 4/4, then 38 seconds in 3/4 and a clean restart", () => {
  assert.equal(timeline.pulses.length, 96);
  assert.equal(meterPosition(timeline, 9.999999).pulse.inBar, 4);
  assert.equal(meterPosition(timeline, 9).next?.signature, "3/4");
  assert.equal(meterPosition(timeline, 10).span.timeSignature, "3/4");
  assert.equal(meterPosition(timeline, 10).beat, 0);
  assert.equal(meterPosition(timeline, 10).next?.remaining, 38);
  assert.equal(meterPosition(timeline, 10).next?.at, 0);
  assert.equal(meterPosition(timeline, 10).next?.restart, true);
  assert.equal(meterPosition(timeline, 11.5).pulse.inBar, 1);
  assert.equal(meterPosition(timeline, 48).span.timeSignature, "4/4");
  assert.equal(meterPosition(timeline, 48).serial, 96);
  assert.equal(meterPosition(timeline, 48 * 5 + 10).beat, 0);
  assert.equal(meterPosition(timeline, -1).seconds, 0);
});

test("emotion boundaries and repeated meters never restart the bar, the same signature at loop end does restart", () => {
  const changes = [change(1, "4/4"), change(10, "3/3"), change(10.5), change(20, "6/8"), change(20, "4/4"), change(48)];
  const plan = meterPlan("4/4", changes, 48);
  assert.deepEqual(plan, [change(0, "4/4"), change(), change(20, "4/4")]);
  const song = createMeterTimeline(120, "4/4", changes, 48);
  assert.equal(meterPosition(song, 1).pulse.inBar, 3);
  assert.equal(meterPosition(song, 10.5).pulse.inBar, 2);
  assert.equal(meterPosition(song, 44).next?.remaining, 14);
  assert.equal(meterPosition(song, 44).next?.signature, "3/4");
  assert.equal(meterPosition(song, 44).next?.at, 10);
  assert.equal(meterPosition(song, 44).next?.nextLoop, true);
  assert.equal(meterPosition(song, 48).next?.nextLoop, false);
  assert.equal(meterPosition(createMeterTimeline(120, "3/4", [], 16), 14).next, null);
});

test("simple, compound and irregular meters drive the wrist pattern at their own pulse lengths", () => {
  const expected = {
    "1/4": [1], "2/2": [1,1], "3/8": [3], "5/8": [2,3], "6/8": [3,3],
    "7/8": [2,2,3], "9/8": [3,3,3], "12/8": [3,3,3,3], "5/4": [3,2],
  };
  for (const [signature, groups] of Object.entries(expected)) assert.deepEqual(meterInfo(signature, 120).groups, groups);
  for (const signature of METER_OPTIONS) {
    const m = meterInfo(signature, 97);
    const song = createMeterTimeline(97, signature, [], 180);
    assert.equal(meterPosition(song, 2 * m.barSeconds).pulse.inBar, 1);
    close(meterPosition(song, m.barSeconds).beat, m.meter);
    assert.equal(meterPosition(song, 180).beat, 0);
  }
  const song = createMeterTimeline(120, "3/4", [change(2.1, "5/8"), change(4.6, "7/8")], 16);
  close(meterPosition(song, 2.1).beat, 0);
  close(meterPosition(song, 2.35).beat, .5);
  close(meterPosition(song, 2.975).beat, 1.5);
  close(meterPosition(song, 3.35).beat, 2);
  close(meterPosition(song, 4.6).beat, 0);
  close(meterPosition(song, 5.975).beat, 2.5);
});

test("fixed-meter takes are not used as the guide for a new meter plan", () => {
  const project = { bpm: 120, time_signature: "4/4", meter_changes: [change()] } as Project;
  const take = (params: object) => ({ params } as Take);
  assert.equal(matchesTempo(project, take({})), false);
  assert.equal(matchesTempo(project, take({ meter_changes: [change(10.1)] })), false);
  assert.equal(matchesTempo(project, take({ meter_changes: [change()] })), true);
  assert.equal(matchesTempo(project, take({ meter_changes: [change()], bpm: 100 })), false);
  assert.equal(matchesTempo({ ...project, meter_changes: [] }, take({})), true);
});

test("the measure indicator follows real stroke lengths, including a pickup and the next loop", () => {
  const song = createMeterTimeline(120, "7/8", [change(3.5, "6/8")], 6.6);
  const at = (s: number) => measureProgress(song, meterPosition(song, s));
  assert.deepEqual(at(1.375), [
    { length: .5, current: false, progress: 1 },
    { length: .5, current: false, progress: 1 },
    { length: .75, current: true, progress: .5 },
  ]);
  assert.deepEqual(at(1.75), at(0));
  assert.deepEqual(at(3.5).map(s => s.length), [.75, .75]);
  const tail = at(6.55);
  assert.equal(tail.length, 2);
  close(tail[1].length, .85);
  close(tail[1].progress, .8 / .85);
  assert.equal(tail[1].current, true);
  assert.deepEqual(at(6.6), at(0));
  const slow = createMeterTimeline(80, "4/4", [change()], 48);
  assert.deepEqual(measureProgress(slow, meterPosition(slow, 9.875)), [
    { length: 1, current: true, progress: .875 },
  ]);
  assert.deepEqual(measureProgress(slow, meterPosition(slow, 10)).map(s => s.length), [.75, .75, .75]);
});

test("all meters show only the current bar and never show a target that the judge would skip", () => {
  for (const sig of METER_OPTIONS) {
    const song = createMeterTimeline(97, sig, [change(4.9, "7/8"), change(12.01, "2/2")], 15.35);
    for (let i = 0; i < 620; i++) {
      const position = meterPosition(song, i * .051);
      const segments = measureProgress(song, position);
      assert.equal(segments.filter(s => s.current).length, 1);
      assert.ok(segments.length <= position.span.meter);
      assert.ok(segments.every(s => s.length > 0 && s.progress >= 0 && s.progress <= 1));
      if (position.pulse.gradeable) assert.equal(segments.findIndex(s => s.current), position.pulse.inBar - 1);
      else assert.ok(segments.at(-1)?.current);
    }
  }
});

test("grade the real wrist turn, not the late camera confirmation; no double hit within a beat", () => {
  const judge = new ConductJudge(timeline, true);
  let [v] = judge.sample(frame(.73), frame(.51));
  assert.equal(v.grade, "perfect");
  assert.equal(v.offsetMs, 10);
  assert.deepEqual(judge.sample(frame(.78), frame(.51)), []);
  assert.deepEqual(judge.sample(frame(.9), frame(.63)), []);
  [v] = judge.sample(frame(1.01), frame(.87));
  assert.deepEqual([v.grade, v.combo, v.hint], ["hit", 2, "偏早"]);
  judge.sample(frame(1.29));
  judge.sample(frame(1.54));
  [v] = judge.sample(frame(1.82), frame(1.71));
  assert.deepEqual([v.grade, v.combo, v.best, v.hint], ["miss", 0, 2, "偏晚"]);
  assert.deepEqual(v.counts, { perfect: 1, hit: 1, miss: 1 });
});

test("real-time windows respect speed, including offsets centered on a new downbeat", () => {
  for (const rate of [.7, 1, 1.3]) {
    const judge = new ConductJudge(timeline, true);
    const stroke = frame(10 + .072 * rate, rate);
    const [v] = judge.sample(frame(stroke.seconds + .22 * rate, rate), stroke);
    assert.equal(v.offsetMs, 72);
    assert.deepEqual([v.grade, v.inBar, v.signature], ["perfect", 1, "3/4"]);
    const [next] = judge.sample(frame(48 + .15 * rate, rate), frame(48 - .12 * rate, rate));
    assert.deepEqual([next.grade, next.inBar, next.signature], ["hit", 1, "4/4"]);
  }
  assert.ok(windows(.3, 1.3).hit < 100);
});

test("wait for the first gesture; allow camera processing then count each tracked omission once", () => {
  const judge = new ConductJudge(timeline, true);
  for (let i = 0; i < 20; i++) assert.deepEqual(judge.sample(frame(i / 10)), []);
  judge.sample(frame(2.18), frame(2));
  for (const time of [2.35, 2.65, 2.99]) assert.deepEqual(judge.sample(frame(time)), []);
  const [miss] = judge.sample(frame(3.025));
  assert.deepEqual([miss.hint, miss.inBar, miss.counts.miss], ["漏拍", 2, 1]);
  assert.deepEqual(judge.sample(frame(3.1)), []);
  assert.deepEqual(judge.sample(frame(8.5)), []);
  assert.deepEqual(judge.sample(frame(8.8)), []);
  const [returned] = judge.sample(frame(9.1), frame(9));
  assert.equal(returned.counts.miss, 1);
  judge.pause();
  assert.deepEqual(judge.sample(frame(9.4)), []);
  assert.deepEqual(judge.sample(frame(9.7)), []);
  assert.deepEqual(judge.sample(frame(10)), []);
});

test("skip an unplayably short last partial pulse before a change; IMU still grades the new downbeat", () => {
  const song = createMeterTimeline(120, "4/4", [change(1.08)], 48);
  const judge = new ConductJudge(song, false);
  assert.equal(meterPosition(song, 1).pulse.gradeable, false);
  judge.sample(frame(.5), frame(.5));
  judge.sample(frame(.8));
  const [v] = judge.sample(frame(1.07), frame(1.07));
  assert.deepEqual([v.inBar, v.signature, v.counts.miss], [1, "3/4", 0]);
  const early = new ConductJudge(song, true);
  const [downbeat] = early.sample(frame(1.18), frame(.98));
  assert.deepEqual([downbeat.signature, downbeat.offsetMs, downbeat.grade], ["3/4", -100, "hit"]);
});

test("after two omissions wait for movement, then resume without repeated penalties", () => {
  const judge = new ConductJudge(timeline, true);
  judge.sample(frame(.1), frame(0));
  const missed = Array.from({ length: 64 }, (_, i) => judge.sample(frame(.2 + i / 10))).flat();
  assert.equal(missed.length, 2);
  const [v] = judge.sample(frame(6.6), frame(6.5));
  assert.deepEqual(v.recent, ["perfect", "miss", "miss", "perfect"]);
  assert.equal(v.combo, 1);
  assert.equal(v.counts.miss, 2);
});

test("timing windows include both exact edges at every beat, not just the first bar", () => {
  for (const [offset, grade] of [[90, "perfect"], [90.01, "hit"], [190, "hit"], [190.01, "miss"]] as const) {
    for (const sign of [-1, 1]) for (let i = 1; i <= 96; i++) {
      const judge = new ConductJudge(timeline, true);
      const at = i * .5 + sign * offset / 1000;
      const [v] = judge.sample(frame(at + .1), frame(at));
      assert.equal(v.grade, grade, [i, offset, sign].join(" "));
    }
  }
});

test("a missed beat and a simultaneous hit both reach the display, without slowing the ensemble", () => {
  const judge = new ConductJudge(timeline, true);
  const skip = [5, 10, 16, 22, 28];
  const shown = new Set<number>();
  const observations = [];
  for (let i = 1; i <= 30; i++) {
    const at = i / 2;
    judge.sample(frame(at - .25));
    const results = judge.sample(frame(at + .05), skip.includes(i) ? undefined : frame(at));
    if (!results.length) continue;
    const v = results.at(-1)!;
    shown.add(v.serial);
    for (const m of v.previousMisses) shown.add(m.serial);
    if (skip.includes(i - 1)) assert.deepEqual(v.previousMisses.map(m => m.serial), [i - 1]);
    observations.push(v);
    close(judge.tempoRatio, 1);
  }
  assert.equal(shown.size, 30);
  assert.deepEqual(observations.at(-1)?.counts, { perfect: 25, hit: 0, miss: 5 });
  assert.equal(observations.at(-1)?.best, 5);
  const recap = performanceFeedback(observations.at(-1)!)!;
  assert.equal(recap.score, 83);
  assert.equal(recap.total, 30);
  assert.match(recap.advice, /5 次漏拍/);
  assert.equal(performanceFeedback(observations[0])?.score, 100);
  assert.equal(observations[0].reasons["漏拍"], 0);
});

test("recap advice reflects measured errors and the grade mix, not just the last attempt", () => {
  const judge = new ConductJudge(timeline, true);
  const play = (s: number) => {
    judge.pause();
    return judge.sample(frame(s + .06), frame(s))[0];
  };
  const first = play(.37);
  assert.equal(performanceFeedback(first)?.score, 70);
  assert.match(performanceFeedback(first)!.advice, /偏早/);
  assert.match(performanceFeedback(play(1.16))!.advice, /有早有晚/);
  play(1.7);
  const last = play(2);
  assert.equal(last.grade, "perfect");
  assert.deepEqual(last.counts, { perfect: 1, hit: 2, miss: 1 });
  const recap = performanceFeedback(last)!;
  assert.equal(recap.total, 4);
  assert.equal(recap.score, 60);
  assert.match(recap.advice, /2 次偏晚/);
  assert.equal(performanceFeedback({ ...last, counts: { perfect: 0, hit: 0, miss: 0 } }), null);
  assert.equal(performanceFeedback({ ...last, counts: { perfect: 999, hit: 1, miss: 0 } })?.score, 99);
  assert.equal(performanceFeedback({ ...last, counts: { perfect: 0, hit: 0, miss: 10 } })?.score, 0);
});

test("judgments retain the unit of their own target when the meter changes", () => {
  const song = createMeterTimeline(120, "6/8", [change(1.5, "3/4")], 16);
  const judge = new ConductJudge(song, true);
  const [first] = judge.sample(frame(.12), frame(0));
  assert.equal(first.unit, "大拍");
  for (const t of [.4, .7, 1]) judge.sample(frame(t));
  // 第二大拍在 1.26 秒后已超时，下一拍确认时仍须带出这条反馈。
  const [miss] = judge.sample(frame(1.28));
  const [hit] = judge.sample(frame(1.57), frame(1.5));
  assert.equal(miss.unit, "大拍");
  assert.equal(hit.unit, "拍");
  assert.equal(hit.previousMisses[0].unit, "大拍");
  assert.equal(hit.previousMisses[0].signature, "6/8");
});

test("tempo follows sustained changes but ignores gaps, unequal pulses and loop boundaries", () => {
  const song = createMeterTimeline(120, "5/8", [change(3.75, "7/8")], 9);
  for (const rate of [.8, 1.2]) {
    const judge = new ConductJudge(song, true);
    let previous = 0;
    for (let lap = 0; lap < 3; lap++) for (const pulse of song.pulses) {
      const at = lap * song.duration + pulse.at;
      for (let i = previous + .15; i < at; i += .15) judge.sample(frame(i, rate));
      const before = judge.tempoRatio;
      const [v] = judge.sample(frame(at, rate), frame(at, rate));
      assert.equal(v.grade, "perfect");
      if (!pulse.beat) close(before, judge.tempoRatio);
      previous = at;
    }
    assert.ok(Math.abs(judge.tempoRatio - rate) < .005);
    const before = judge.tempoRatio;
    judge.pause();
    judge.sample(frame(30), frame(30));
    close(judge.tempoRatio, before);
  }
});

test("changing the actual stroke interval brings both playback speed and beat phase back in sync", () => {
  const judge = new ConductJudge(timeline, true);
  const clock = new PlaybackClock();
  clock.reset(0);
  const sample = (at: number) => ({ ...clock.read(at, true), t: at * 1000 });
  let now = 0;
  for (let i = 1; i <= 56; i++) {
    // 先按 120 BPM 打拍，第 7 拍起提到 126，之后降至 114。输入不读取乐谱的播放位置。
    const when = (i <= 6 ? i / 2 : i <= 31 ? 3 + (i - 6) / 2.1 : 15 + (i - 31.2) / 1.9)
      + .016 + .012 * Math.sin(2 * i);
    const confirm = when + .095;
    for (now += .04; now < confirm; now += .04) assert.deepEqual(judge.sample(sample(now)), []);
    const [v] = judge.sample(sample(confirm), sample(when));
    assert.equal(v.serial, i);
    if ((i >= 21 && i <= 31) || i >= 46) {
      assert.equal(v.grade, "perfect", [i, v.offsetMs].join(" "));
      assert.ok(Math.abs(120 * judge.tempoRatio - (i <= 31 ? 126 : 114)) < 4);
    }
    clock.change(confirm, judge.tempoRatio);
    now = confirm;
  }
});

test("a tracking pause cannot leave a one-beat phase adjustment running for an entire rest", () => {
  const judge = new ConductJudge(timeline, true);
  for (const at of [.5, 1.03, 1.6]) {
    judge.sample(frame(at - .25));
    judge.sample(frame(at), frame(at));
  }
  const temporary = judge.tempoRatio;
  judge.pause();
  assert.ok(temporary < judge.tempoRatio);
  assert.ok(judge.tempoRatio < 1);
  const steady = judge.tempoRatio;
  judge.sample(frame(7), frame(7));
  close(judge.tempoRatio, steady);
});

/** 让手跟随实际播放位置。任何误调都会影响下一挥，不能用固定间隔代替。 */
function followGuide(song: typeof timeline, delay: number, laps: number, offset: number, jitter: number, swing = 0) {
  const clock = new PlaybackClock();
  const judge = new ConductJudge(song, true);
  clock.reset(0);
  const sample = (at: number) => ({ ...clock.read(at - delay, true), t: at * 1000 });
  let now = 0, seed = 12, strokes = 0;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 31 - 1);
  for (let lap = 0; lap < laps; lap++) for (const [i, beat] of song.pulses.entries()) {
    const at = lap * song.duration + beat.at;
    if (!beat.gradeable || at === 0) continue;
    let lo = now, hi = now + 5;
    for (let i = 0; i < 16; i++) {
      const mid = (lo + hi) / 2;
      if (sample(mid).seconds < at) lo = mid;
      else hi = mid;
    }
    const turn = hi + offset + jitter * random() + (i % 2 ? swing : -swing);
    const confirm = turn + .095 + .018 * random();
    while (now + .06 < confirm) assert.deepEqual(judge.sample(sample(now += .06)), []);
    const [v] = judge.sample(sample(confirm), sample(turn));
    assert.equal(v.serial, lap * song.pulses.length + i);
    assert.equal(v.grade, "perfect");
    close(judge.tempoRatio, 1);
    clock.change(confirm + .018, judge.tempoRatio);
    now = confirm;
    strokes++;
  }
  return strokes;
}

test("following the moving guide with camera jitter keeps a steady tempo through all twelve meters", () => {
  const changes = METER_OPTIONS.slice(1).map((signature, i) => change(4 * (i + 1), signature));
  const song = createMeterTimeline(120, "4/4", changes, 48);
  assert.equal(followGuide(song, 0, 1, .04, .022), 71);
});

test("alternating camera timing errors on short and long pulses cannot push the guide off tempo", () => {
  // 280 ms 校准加 16 ms 输出延迟，连续三轮。长短拍交替偏移，另外叠加逐帧抖动。
  for (const signature of ["5/8", "7/8"]) {
    const song = createMeterTimeline(120, signature, [], 48);
    const expected = song.pulses.filter(p => p.gradeable).length * 3 - 1;
    assert.equal(followGuide(song, .296, 3, .035, .023, .014), expected);
  }
});

test("a single early or late stroke is graded without dragging the rest of the ensemble off tempo", () => {
  for (const error of [-.16, .16]) {
    const judge = new ConductJudge(timeline, true);
    // 在换拍前的最后一拍明显偏离。下一拍仍应在第 10 秒准时切换。
    let now = 0;
    for (let i = 1; i <= 26; i++) {
      const turn = .5 * i + (i === 19 ? error : 0);
      const confirm = turn + .095;
      while (now + .06 < confirm) assert.deepEqual(judge.sample(frame(now += .06)), []);
      const [v] = judge.sample(frame(confirm), frame(turn));
      assert.equal(v.serial, i);
      assert.equal(v.grade, i === 19 ? "hit" : "perfect");
      assert.equal(v.signature, i < 20 ? "4/4" : "3/4");
      close(judge.tempoRatio, 1);
      now = confirm;
    }
  }
});

test("a stable offset is graded as played without continually changing tempo", () => {
  for (const bias of [-.13, .13]) {
    const judge = new ConductJudge(timeline, true);
    for (let i = 1; i <= 90; i++) {
      const at = i / 2 + bias;
      judge.sample(frame(at - .2));
      const [v] = judge.sample(frame(at + .08), frame(at));
      assert.equal(v.grade, "hit");
      assert.equal(v.offsetMs, Math.round(bias * 1000));
      close(judge.tempoRatio, 1);
    }
  }
});

test("at 80 BPM a 250 ms fragment is a pickup and cannot consume the new 3/4 downbeat", () => {
  const song = createMeterTimeline(80, "4/4", [change()], 48);
  const before = meterPosition(song, 9.5);
  const pickup = meterPosition(song, 9.75);
  assert.equal(pickup.pulse.gradeable, false);
  assert.equal(pickup.motionSerial, before.motionSerial);
  assert.equal(pickup.landingMeter, 3);
  close(pickup.beat, 12.75);
  const judge = new ConductJudge(song, true);
  judge.sample(frame(9.15), frame(9));
  judge.sample(frame(9.45));
  judge.sample(frame(9.7));
  assert.deepEqual(judge.sample(frame(9.88), frame(9.75)), []);
  const [v] = judge.sample(frame(10.14), frame(10));
  assert.deepEqual([v.signature, v.inBar, v.grade, v.counts.miss], ["3/4", 1, "perfect", 0]);
  close(judge.tempoRatio, 1);
});

test("the last wrist arc lands on the next pattern's downbeat across 12 meters, including a partial loop", () => {
  for (const ts of METER_OPTIONS) for (const next of METER_OPTIONS) {
    const song = createMeterTimeline(80, ts, [change(10, next)], 16.3);
    for (const at of ts === next ? [16.3] : [10, 16.3]) {
      const a = meterPosition(song, at - 1e-6);
      const b = meterPosition(song, at);
      const end = guidePointAt(a.span.meter, a.beat, a.landingMeter);
      const start = lessonPointAt(b.span.meter, b.beat);
      assert.ok(Math.hypot(end.x - start.x, end.y - start.y) < .0001, [ts, next, at].join(" "));
    }
  }
});

test("the camera recognizes the guided switch even at slow, fast and fractional cutoffs", () => {
  for (const [first, second, bpm, rate] of [
    ["4/4", "3/4", 80, 1], ["4/4", "3/4", 199, 1], ["9/8", "5/4", 40, 1],
    ["2/2", "2/4", 43, 1], ["7/8", "5/8", 76, 1], ["4/4", "6/8", 110, 1],
    ["5/4", "9/8", 40, .7], ["9/8", "3/4", 40, .7], ["5/4", "1/4", 116, .7],
    ["1/4", "4/4", 200, 1.3], ["4/4", "1/4", 200, 1.3],
  ] as const) for (const fps of [15, 30]) {
    const song = createMeterTimeline(bpm, first, [change(10, second)], 48);
    const model = new ConductingModel({ liveScoring: true });
    const judge = new ConductJudge(song, true);
    let last = 0;
    const seen = new Set<number>();
    for (let i = 0; i <= 14 * fps / rate; i++) {
      const s = i * rate / fps;
      const { span, beat, landingMeter } = meterPosition(song, s);
      if (model.baseBpm !== span.pulseBpm) model.setBaseBpm(span.pulseBpm);
      const p = guidePointAt(span.meter, beat, landingMeter);
      const x = .6 + .4 * (p.x - .5);
      const t = 3000 + 1000 * i / fps;
      model.read({ t, left: null, right: { x: 1 - x, y: .5 - .4 * (p.y - .5), spread: .6, score: 1 } });
      const turn = model.lastIctusAt;
      const results = judge.sample({ t, seconds: s, x, rate },
        turn === last ? undefined : { t: turn, seconds: (turn - 3000) * rate / 1000, rate });
      for (const v of results) {
        assert.notEqual(v.grade, "miss", [first, second, bpm, fps, v.serial].join(" "));
        seen.add(v.serial);
      }
      last = turn;
    }
    for (const [i, pulse] of song.pulses.entries()) {
      if (pulse.at > 0 && pulse.at < 13.4 && pulse.gradeable) {
        assert.ok(seen.has(i), [first, second, bpm, fps, rate, pulse.at].join(" "));
      }
    }
  }
});

test("separate rising and falling gestures give one result per motion, including a retry and a natural return", () => {
  const judge = new ExpressionJudge();
  let t = 0;
  const move = (heights: number[], rising = true) => heights.flatMap(y => {
    const result = judge.sample(t += 50, y, rising ? "a" : "b", rising);
    return result ? [result.grade] : [];
  });
  assert.deepEqual(move([.4, .42, .48, .54, .6, .7, .7, .58, .4, .3, .3, .3]), ["perfect"]);
  assert.deepEqual(move([.34, .405, .43, .45, .45]), ["perfect"]);
  assert.deepEqual(move([.4, .44, .58, .6, .66, .68], false), ["miss"]);
  assert.deepEqual(move([.6, .54, .51, .5], false), ["perfect"]);
  judge.reset();
  assert.deepEqual(move([.4, ...Array(8).fill(.46)]), ["hit"]);
  t += 500;
  assert.deepEqual(move([.1, .11, .09, .1]), []);
});

test("continuous slow crescendos and diminuendos never settle as a partial gesture mid-phrase", () => {
  for (const fps of [15, 30, 60]) for (const duration of [2, 7.5, 16, 36]) for (const rising of [true, false]) {
    const judge = new ExpressionJudge();
    const grades = [];
    for (let i = 0; i <= (duration + 1) * fps; i++) {
      const phase = Math.min(1, i / fps / duration);
      const y = .5 + (rising ? .12 : -.12) * phase + .002 * Math.sin(i / 4);
      const v = judge.sample(i * 1000 / fps, y, "phrase", rising);
      if (v) grades.push([v.grade, v.cue, v.phase]);
    }
    assert.deepEqual(grades, [["perfect", rising ? "渐强" : "渐弱", "phrase"]], [fps, duration, rising].join(" "));
  }
});

test("a short lift is graded at the turn or on settling, and the return is not a second gesture", () => {
  const judge = new ExpressionJudge();
  let t = 0;
  const move = (heights: number[], phase = "a") => heights.flatMap(y => {
    const result = judge.sample(t += 50, y, phase, true);
    return result ? [result.grade] : [];
  });
  assert.deepEqual(move([.4, .44, .48, .48]), []);
  assert.deepEqual(move([.435, .4, .4, .4, .4]), ["hit"]);
  assert.deepEqual(move([.435, .46, ...Array.from({ length: 10 }, (_, i) => .46 + .004 * Math.sin(i))]), ["hit"]);
  assert.deepEqual(move([.5, .52, .53], "b"), []);
  assert.deepEqual(move([.63, .66], "b"), ["perfect"]);
});

test("all twelve patterns can be played at 15 and 30 fps, including long 5/4 downstrokes", () => {
  for (const signature of METER_OPTIONS) for (const bpm of [40, 60, 120, 200]) for (const fps of [15, 30]) {
    const song = createMeterTimeline(bpm, signature, [], 22);
    const model = new ConductingModel({ liveScoring: true });
    model.setBaseBpm(song.spans[0].pulseBpm);
    const judge = new ConductJudge(song, true);
    const seen = new Set<number>();
    let last = 0;
    for (let i = 0; i <= 20 * fps; i++) {
      const time = i / fps;
      const { beat, span } = meterPosition(song, time);
      const p = lessonPointAt(span.meter, beat);
      const x = .6 + .4 * (p.x - .5), y = .5 + .4 * (p.y - .5);
      const t = 3000 + time * 1000;
      model.read({ t, left: null, right: { x: 1 - x, y: 1 - y, spread: .6, score: 1 } });
      const turn = model.lastIctusAt;
      const results = judge.sample({ t, seconds: time, x, rate: 1 }, turn === last ? undefined
        : { t: turn, seconds: (turn - 3000) / 1000, rate: 1 });
      for (const verdict of results) {
        assert.notEqual(verdict.grade, "miss", [signature, bpm, fps, verdict.serial, verdict.hint].join(" "));
        assert.equal(seen.has(verdict.serial), false);
        seen.add(verdict.serial);
      }
      last = turn;
    }
    const expected = song.pulses.filter(p => p.at > 0 && p.at < 19.5);
    assert.ok(expected.every((_, i) => seen.has(i + 1)), [signature, bpm, fps].join(" "));
  }
});

test("a quick drop and slower rebound use the measured wrist turn without waiting an extra frame", () => {
  // 最低点在 0.37 附近。平滑后的最低帧在 0.375，此时腕部已回升。
  // 转折从前后帧估计，提前约 100 ms 的挥拍不应被平滑成完美。
  const path = [.70, .61, .56, .49, .433, .37, .375, .428].map((y, i) =>
    ({ t: 885 + (i - 5) * 33, x: .62, y }));
  const turn = liveIctus(path, 500, 500)!;
  assert.ok(turn > 885 && turn < 900, String(turn));
  const [v] = new ConductJudge(timeline, true).sample(frame(.951), frame(turn / 1000));
  assert.deepEqual([v.serial, v.grade, v.hint], [2, "hit", "偏早"]);
  assert.equal(liveIctus(path, 500, turn), null);
});

test("a brief tracking gap can confirm a measured low point, not a stationary hand or a re-entry", () => {
  const path = [.59, .55, .51, .44, .36].map((y, i) => ({ t: 1000 + 45 * i, x: .68, y }));
  const read = (gap: number, x = .65, y = .49) =>
    liveIctus([...path, { t: 1180 + gap, x, y }], 500, 720);
  for (const gap of [200.01, 216.7, 233, 250]) assert.equal(read(gap), 1180);
  assert.equal(read(250, .68, .37), null);
  assert.equal(read(250, .2), null);
  assert.equal(read(400), null);
  assert.equal(liveIctus([...path.map(p => ({ ...p, y: .36 })), { t: 1405, x: .68, y: .49 }], 500, 0), null);
});

test("a quick short group can land three frames after the previous beat at 15 fps", () => {
  const heights = [.59, .42, .34, .48, .45, .32, .44];
  const path = heights.map((y, i) => ({ t: 3000 + i * 1000 / 15, x: .62, y }));
  const previous = path[2].t;
  const turn = liveIctus(path, 420, previous);
  assert.equal(turn, path[5].t);
  assert.equal(liveIctus(path, 420, turn!), null);
});

test("horizontal sweeps with vertical tracking jitter do not score even at low frame rates", () => {
  let seed = 91;
  const noise = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32 - .5) * .028;
  for (const fps of [15, 30]) for (const bpm of [40, 120, 200]) {
    const model = new ConductingModel({ liveScoring: true });
    model.setBaseBpm(bpm);
    for (let i = 0; i < 10 * fps; i++) {
      const s = i / fps;
      model.read({ t: 1000 + s * 1000, left: null,
        right: { x: .4 + .15 * Math.cos(s * 2 * Math.PI) + noise(), y: .5 + noise(), score: 1, spread: .6 } });
    }
    assert.equal(model.lastIctusAt, 0);
  }
});

test("stationary jitter and lateral moves are not beats, a slower meter accepts its first stroke", () => {
  const model = new ConductingModel({ liveScoring: true });
  model.setBaseBpm(120);
  const read = (t: number, x: number, y: number) =>
    model.read({ t, left: null, right: { x, y, score: .98, spread: .6 } });
  for (let i = 0; i < 160; i++) read(1000 + i * 30, .5 + .18 * Math.sin(i / 6), .42 + .009 * Math.cos(3 * i));
  assert.equal(model.lastIctusAt, 0);
  for (let i = 0; i <= 26; i++) {
    if (i === 22) model.setBaseBpm(48);
    read(6000 + i * 40, .47, .5 + .12 * Math.cos((i - 10) * Math.PI / 6));
  }
  assert.ok(Math.abs(model.lastIctusAt - 6880) <= 40);
});

test("camera accepts small movements, clearly reversed direction only costs one grade", () => {
  function second(scale: number) {
    const judge = new ConductJudge(timeline, true);
    for (let i = 1; i < 25; i++) {
      const beat = i / 25;
      judge.sample(frame(beat * .5, 1, .5 + scale * (lessonPointAt(4, beat).x - .5)));
    }
    const [verdict] = judge.sample(frame(.5, 1, .5 + scale * (lessonPointAt(4, 1).x - .5)), frame(.5));
    return verdict;
  }
  assert.equal(second(1).grade, "perfect");
  assert.equal(second(.08).grade, "perfect");
  assert.equal(second(-1).grade, "hit");
  assert.equal(second(-1).hint, "向内收");
  assert.match(performanceFeedback(second(-1))!.advice, /中线轻收/);
});

test("the last three-beat return stroke checks a clear reversal, including after a change", () => {
  const judge = new ConductJudge(timeline, true);
  for (let i = 1; i < 25; i++) {
    const beat = 1 + i / 25;
    judge.sample(frame(10 + beat * .5, 1, 1 - lessonPointAt(3, beat).x));
  }
  const [v] = judge.sample(frame(11, 1, 1 - lessonPointAt(3, 2).x), frame(11));
  assert.deepEqual([v.signature, v.inBar, v.grade, v.hint], ["3/4", 3, "hit", "向内收"]);
});

test("Web Audio linear ramps integrate without changing the past or accumulating pre-roll", () => {
  const clock = new PlaybackClock();
  clock.reset(2);
  close(clock.read(1.98).seconds, -.02);
  const ramp = clock.change(1.98, 1.2);
  assert.equal(ramp?.at, 2);
  close(clock.read(2.05).seconds, .0525);
  close(clock.read(2.1).seconds, .11);
  close(clock.read(3.1).seconds, 1.31);
  assert.equal(clock.change(2.03, 1.2), null);
  clock.change(2.05, .7);
  close(clock.read(2.04).seconds, .0416);
  close(clock.read(2.15).seconds, .1425);
  close(clock.read(3.15).seconds, .8425);
  close(clock.read(2.05).rate, 1.1);
  clock.reset(10);
  close(clock.read(10.1).seconds, .1);
});

test("pitch compensation never reverses a meter transition, even during interrupted ramps", () => {
  const clock = new PlaybackClock();
  clock.reset(0);
  let previous = 0, changes = 0;
  for (let i = 9750; i <= 10450; i++) {
    if (i >= 9950 && i <= 10250 && i % 25 === 0) clock.change(i / 1000, i % 50 ? .85 : 1);
    const heard = clock.read(i / 1000, true).seconds;
    if (previous < 10 && heard >= 10) changes++;
    assert.ok(heard > previous);
    previous = heard;
  }
  assert.equal(changes, 1);
  close(previous, clock.read(10.45).seconds);
});
