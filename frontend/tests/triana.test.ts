import assert from "node:assert/strict";
import test from "node:test";
import { CameraIntentSource, type ConductSample } from "../src/lib/camera/cameraIntentSource";
import { ConductingModel } from "../src/lib/camera/conductingModel";
import { ConductJudge, liveScore, performanceFeedback } from "../src/lib/conductJudge";
import { sectionPosition } from "../src/lib/formation";
import { matchesTempo, measureProgress } from "../src/lib/meter";
import { guideFrame, scoreSections } from "../src/lib/repertoireGuide";
import { guidePointAt } from "../src/lib/teaching/wristPatterns";
import { triana, trianaTimeline as timeline, TrianaDynamics } from "../src/lib/triana";

const bar = 180 / 165;
const start = 31 * bar;

test("图里纳前五小节交替拍号，八分音符等长，预备与余音在评分范围外", () => {
  assert.equal(triana.instruments.length, 14);
  assert.ok(triana.instruments.every(part => matchesTempo(triana, part.takes[0])));
  assert.equal(timeline.duration, 48);
  assert.equal(guideFrame(timeline, -bar).remaining, 3);
  for (let i = 0; i < 44; i++) {
    const two = i === 1 || i === 3;
    const meter = two ? 2 : 3;
    const frame = guideFrame(timeline, i * bar);
    assert.equal(frame.bar, i + 1);
    assert.equal(frame.position.span.timeSignature, two ? "6/8" : "3/4");
    assert.equal(frame.position.pulse.inBar, 1);
    assert.equal(frame.position.span.meter, meter);
    assert.equal(Math.round(frame.position.span.pulseBpm), two ? 110 : 165);
    const strokes = measureProgress(timeline, frame.position);
    assert.equal(strokes.length, meter);
    for (const stroke of strokes) assert.ok(Math.abs(stroke.length / (two ? 3 : 2) - 30 / 165) < 1e-7);
    const before = guideFrame(timeline, (i + 1) * bar - .001);
    if (i < 4) assert.equal(before.position.landingMeter, two ? 3 : 2);
  }
  assert.equal(guideFrame(timeline, 43 * bar).last, true);
  assert.equal(guideFrame(timeline, 43 * bar + 60 / 165).phase, "release");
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
    for (let i = 0; i < (48 + bar) * fps; i++) {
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
      return control.result(36)!.score;
    };
    assert.equal(progress(x => x), 100);
    assert.equal(progress(x => x, false), 80);
    assert.equal(progress(() => .8), 0);
    assert.equal(progress(x => 1 - x), 0);
    assert.ok(progress(x => Number(x > .5)) < 100);
  }
  const control = new TrianaDynamics();
  assert.deepEqual(control.result(36), { score: 0, tracked: false });
  control.sample(1, { x: .4, y: .2, spread: .12 });
  const low = control.gain(1);
  control.sample(1.1, { x: .2, y: .8, spread: 1 });
  const rising = control.gain(1.11);
  assert.ok(rising > low && rising < .8);
  assert.ok(control.gain(1.45) > .9);
  assert.ok(control.gain(1.52) > .86);
  assert.ok(Math.abs(control.gain(5) - .78) < .01);
});

test("专属宽松判定和九一分，未到渐强段只评价已演奏部分", () => {
  const judge = new ConductJudge(timeline, true);
  const [hit] = judge.sample({ t: 300, seconds: .3, rate: 1 }, { t: 163, seconds: .163, rate: 1 });
  assert.equal(hit.grade, "hit");
  assert.equal(performanceFeedback(hit)?.score, 70);
  assert.equal(liveScore(hit, null).score, 85);
  assert.equal(liveScore(hit, { score: 100, tracked: true }).score, 87);
  assert.equal(liveScore(hit, { score: 0, tracked: false }).score, 77);
});
