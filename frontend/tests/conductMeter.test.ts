import assert from "node:assert/strict";
import test from "node:test";
import { createMeterTimeline, matchesTempo, meterInfo, meterPlan, meterPosition, METER_OPTIONS } from "../src/lib/meter";
import type { Project, Take } from "../src/lib/api";
import { ConductJudge, ExpressionJudge, windows } from "../src/lib/conductJudge";
import { ConductingModel } from "../src/lib/camera/conductingModel";
import { PlaybackClock } from "../src/lib/playbackClock";
import { meterSummary } from "../src/lib/duration";
import { lessonPointAt } from "../src/lib/teaching/wristPatterns";

const change = (at = 10, time_signature = "3/4") => ({ at, time_signature });
const timeline = createMeterTimeline(120, "4/4", [change()], 48);
const frame = (seconds: number, rate = 1, x?: number) => ({ t: seconds * 1000 / rate, seconds, rate, x });
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-7, a + " ≠ " + b);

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
