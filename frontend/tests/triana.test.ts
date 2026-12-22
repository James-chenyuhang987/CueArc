import assert from "node:assert/strict";
import test from "node:test";
import { CameraIntentSource, type ConductSample } from "../src/lib/camera/cameraIntentSource";
import { ConductingModel } from "../src/lib/camera/conductingModel";
import { ConductJudge } from "../src/lib/conductJudge";
import { sectionPosition } from "../src/lib/formation";
import { matchesTempo, measureProgress } from "../src/lib/meter";
import { guideFrame, scoreSections } from "../src/lib/repertoireGuide";
import { guidePointAt } from "../src/lib/teaching/wristPatterns";
import { triana, trianaTimeline as timeline, TrianaDynamics } from "../src/lib/triana";

const bar = 180 / triana.bpm;
const start = 31 * bar;

test("图里纳前五小节交替拍号，八分音符等长，预备与余音在评分范围外", () => {
  assert.equal(triana.instruments.length, 14);
  assert.ok(triana.instruments.every(part => matchesTempo(triana, part.takes[0])));
  assert.equal(triana.bpm, 144);
  assert.equal(timeline.duration, 55);
  assert.equal(guideFrame(timeline, -bar).remaining, 3);
  for (let i = 0; i < 44; i++) {
    const two = i === 1 || i === 3;
    const meter = two ? 2 : 3;
    const frame = guideFrame(timeline, i * bar);
    assert.equal(frame.bar, i + 1);
    assert.equal(frame.position.span.timeSignature, two ? "6/8" : "3/4");
    assert.equal(frame.position.pulse.inBar, 1);
    assert.equal(frame.position.span.meter, meter);
    assert.equal(Math.round(frame.position.span.pulseBpm), two ? 96 : 144);
    const strokes = measureProgress(timeline, frame.position);
    assert.equal(strokes.length, meter);
    for (const stroke of strokes) assert.ok(Math.abs(stroke.length / (two ? 3 : 2) - 30 / triana.bpm) < 1e-7);
    const before = guideFrame(timeline, (i + 1) * bar - .001);
    if (i < 4) assert.equal(before.position.landingMeter, two ? 3 : 2);
  }
  assert.equal(guideFrame(timeline, 43 * bar).last, true);
  assert.equal(guideFrame(timeline, 43 * bar + 60 / triana.bpm).phase, "release");
  const sections = scoreSections(timeline)!;
  assert.equal(sectionPosition(sections, start - .01)?.section.label, "预备渐强");
  assert.equal(sectionPosition(sections, start)?.direction, "rise");
  assert.equal(sectionPosition(sections, 33 * bar)?.section.label, "乐团齐奏");
});

test("跟随实际三拍与两拍光点，整段 128 挥且换拍不带动变速", () => {
  for (const fps of [15, 30]) {
    const judge = new ConductJudge(timeline, true);
    const model = new ConductingModel({ liveScoring: true });
    let previous = 0;
    const results = [];
    for (let i = 0; i < (timeline.duration + bar) * fps; i++) {
      const seconds = i / fps - bar;
      const { position, beat } = guideFrame(timeline, seconds);
      const t = 3000 + i * 1000 / fps;
      if (i === 0 || position.span.pulseBpm !== guideFrame(timeline, seconds - 1 / fps).position.span.pulseBpm)
        model.setBaseBpm(position.span.pulseBpm);
      const p = guidePointAt(position.span.meter, beat, seconds < 0 ? undefined : position.landingMeter);
      const x = .65 + .4 * (p.x - .5);
      model.read({ t, left: null, right: { x: 1 - x, y: .5 - .4 * (p.y - .5), spread: .6, score: 1 } });
      const turn = model.lastIctusAt;
      results.push(...judge.sample({ t, seconds, x, rate: 1 }, previous === turn ? undefined
        : { t: turn, seconds: (turn - 3000) / 1000 - bar, rate: 1 }));
      previous = turn;
      assert.equal(judge.tempoRatio, 1);
    }
    const report = judge.live!.result(timeline.duration, null);
    assert.ok(report.right! >= 96, JSON.stringify(report));
    assert.equal(report.switches, 10);
    assert.equal(report.lost, 0);
    assert.equal(results.length, 128);
    assert.ok(results.filter(r => r.grade === "miss").length <= 2);
  }
});

test("现场只允许右手记拍，左掌开度独立，校正只改变识别标签", () => {
  const cam = new CameraIntentSource({ liveScoring: true, fixedRoles: true });
  const samples: ConductSample[] = [];
  cam.onSample(s => samples.push(s));
  const left = { x: .73, y: .7, spread: .3, score: 1 };
  const right = { x: .28, y: .4, spread: .9, score: 1 };
  cam["readFrame"]({ t: 100, left, right: null });
  assert.equal(samples.length, 1);
  assert.equal(samples[0].beat, null);
  assert.equal(samples[0].exprSpread, left.spread);
  cam["readFrame"]({ t: 160, left, right });
  assert.equal(samples.at(-1)?.beatSide, "right");
  assert.equal(samples.at(-1)?.exprSpread, left.spread);
  cam.correctLabels();
  cam["readFrame"]({ t: 220, left: right, right: left });
  assert.equal(samples.at(-1)?.exprSpread, left.spread);
  cam.stop();
});

test("渐强需要持续抬高和展开，静止、突然跳高、反向、遮挡分别处理", () => {
  for (const fps of [12, 30, 60]) {
    const progress = (fn: (x: number) => number, expand = true) => {
      const control = new TrianaDynamics();
      for (let i = 0; i < fps * bar * 2; i++) {
        const u = i / (fps * bar * 2);
        if (u > .4 && u < .48) continue;
        const level = fn(u);
        control.sample(start + i / fps, { x: .3, y: .33 + .28 * level, spread: .35 + (expand ? .5 * level : 0) });
      }
      assert.equal(control.result(start + bar), null);
      return control.result(33 * bar)!.score;
    };
    assert.equal(progress(x => x), 100);
    assert.equal(progress(x => x, false), 80);
    assert.equal(progress(() => .8), 0);
    assert.equal(progress(x => 1 - x), 0);
    assert.ok(progress(x => Number(x > .5)) < 55);
  }
  const control = new TrianaDynamics();
  assert.equal(control.result(33 * bar)?.tracked, false);
  control.sample(1, { x: .4, y: .2, spread: .12 });
  const low = control.gain(1);
  control.sample(1.1, { x: .2, y: .8, spread: 1 });
  const rising = control.gain(1.11);
  assert.ok(rising > low && rising < .8);
  assert.ok(control.gain(1.45) > .9);
  assert.ok(control.gain(1.52) > .86);
  assert.ok(Math.abs(control.gain(5) - .78) < .01);
});

// 右手按摄像头帧到达，落点在回弹后 90ms 才能确认。
function replay(turns: number[], until = timeline.duration, trackedUntil = until, vertical = false) {
  const judge = new ConductJudge(timeline, true);
  const events = [...turns].sort((a, b) => a - b);
  for (let i = -30; i <= 30 * trackedUntil; i++) {
    const seconds = i / 30;
    const t = 2000 + seconds * 1000;
    const at = events[0];
    const turn = seconds >= at + .09 ? { seconds: events.shift()!, t: 2000 + at * 1000, rate: 1 } : undefined;
    judge.sample({ seconds, t, rate: 1, x: vertical ? .65 : undefined }, turn);
  }
  return judge.live!.result(until, null);
}

const beats = timeline.pulses.slice(0, timeline.excerpt!.last + 1).map(p => p.at);
test("右手按实际追踪打分，静止、停手、丢失追踪和主动提前结束分开处理", () => {
  assert.equal(replay([]).omitted, 128);
  assert.equal(replay([]).score, 0);
  const stopped = replay(beats.slice(0, 4));
  assert.equal(stopped.omitted, 124);
  assert.ok(stopped.score! < 5);
  const lost = replay(beats, timeline.duration, 8);
  assert.equal(lost.score, null);
  assert.equal(lost.omitted, 0);
  assert.ok(lost.lost > 100);
  assert.equal(replay(beats, 2).score, null);
  const partial = replay(beats, 8);
  assert.equal(partial.complete, false);
  assert.equal(partial.score, 100);
  assert.equal(partial.omitted, 0);
});

test("区分稳定落点、持续偏早偏晚、错拍、垂直挥和多挥", () => {
  const precise = replay(beats);
  assert.equal(precise.score, 100);
  assert.equal(precise.switched, 10);
  for (const sign of [-1, 1]) {
    const shifted = replay(beats.map(t => t + sign * .13));
    assert.equal(shifted.score, 75);
    assert.equal(shifted.typical, 130);
    assert.match(shifted.advice, sign < 0 ? /偏早/ : /偏晚/);
  }
  const one = replay(beats.map((t, i) => t + (i === 8 ? .13 : 0)));
  assert.equal(one.score, 99);
  assert.doesNotMatch(one.advice, /偏早|偏晚/);
  assert.ok(replay(beats.map(t => t + .19)).score! < 10);
  const vertical = replay(beats, timeline.duration, timeline.duration, true);
  assert.match(vertical.advice, /横向/);
  assert.ok(vertical.score! <= 85);
  const doubled = replay(beats.flatMap(t => [t - .1, t + .1]));
  assert.equal(doubled.extra, 128);
  assert.ok(doubled.score! < 60);
  const stray = replay(Array.from({ length: 170 }, (_, i) => i * .32 + Math.sin(i) * .03));
  assert.ok(stray.score! < 70);
});

test("左手渐强须覆盖起止和中间，数据不足不推断，持续动作占总评一成", () => {
  const judge = new ConductJudge(timeline, true);
  const live = judge.live!;
  const control = new TrianaDynamics();
  for (const time of beats) {
    const frame = { t: 2000 + time * 1000, seconds: time, rate: 1 };
    judge.sample(frame, frame);
  }
  for (const t of [0, .99]) control.sample(start + t * bar * 2, { x: .3, y: .2 + .5*t, spread: t });
  const partial = control.result(33 * bar)!;
  assert.equal(partial.tracked, false);
  assert.equal(live.result(timeline.duration, partial).score, 100);
  for (let i = 0; i < 60; i++) control.sample(start + i / 60 * bar * 2, { x: .3, y: .4, spread: .5 });
  const still = control.result(33 * bar)!;
  assert.equal(still.tracked, true);
  assert.ok(still.score < 20);
  assert.equal(live.result(timeline.duration, { ...still, score: 0 }).score, 90);
  assert.equal(live.result(timeline.duration, { ...still, score: 80 }).score, 98);
});

test("持续早晚交替与稳定的小偏移分开，单次偏差不影响后续拍", () => {
  const steady = replay(beats.map(t => t + .075));
  const uneven = replay(beats.map((t, i) => t + (i % 2 ? -.075 : .075)));
  assert.equal(steady.score, 100);
  assert.equal(uneven.uneven, beats.length - 2);
  assert.match(uneven.advice, /早晚交替/);
  assert.ok(uneven.score! < 80);
  const once = replay(beats.map((t, i) => t + (i === 5 ? .13 : 0)));
  assert.equal(once.uneven, 0);
  assert.equal(once.stats.counts.hit, 1);
});
