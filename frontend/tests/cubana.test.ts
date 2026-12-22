import assert from "node:assert/strict";
import test from "node:test";
import { CameraIntentSource, type ConductSample } from "../src/lib/camera/cameraIntentSource";
import { ConductingModel } from "../src/lib/camera/conductingModel";
import { cubana, cubanaTimeline as timeline, crescendo } from "../src/lib/cubana";
import { CubanaDynamics, CubanaJudge } from "../src/lib/cubanaJudge";
import { sectionPosition } from "../src/lib/formation";
import { matchesTempo, measureProgress } from "../src/lib/meter";
import { guideFrame, scoreSections } from "../src/lib/repertoireGuide";
import { guidePointAt } from "../src/lib/teaching/wristPatterns";

test("古巴舞曲按印刷页 8–9 上谱表换拍，所有声部与渐强共用同一时钟", () => {
  assert.equal(cubana.instruments.length, 8);
  assert.ok(cubana.instruments.every(p => p.takes[0].url.includes("assets/cubana/") && matchesTempo(cubana, p.takes[0])));
  assert.equal(timeline.duration, 52);
  assert.equal(timeline.pulses.length, 67);
  assert.equal(guideFrame(timeline, -2).remaining, 3);
  assert.equal(guideFrame(timeline, 52).phase, "release");
  assert.equal(guideFrame(timeline, 51.5).last, true);
  const twos = [4, 5, 6, 8, 10, 12, 15, 19, 20, 21, 23];
  for (let bar = 1; bar <= 26; bar++) {
    const time = 2*(bar-1);
    const meter = twos.includes(bar) ? 2 : 3;
    const frame = guideFrame(timeline, time);
    assert.equal(frame.bar, bar);
    assert.equal(frame.position.span.meter, meter);
    assert.equal(frame.position.span.pulseBpm, meter === 2 ? 60 : 90);
    const beats = measureProgress(timeline, frame.position);
    assert.equal(beats.length, meter);
    assert.ok(beats.every(b => Math.abs(b.length/(6/meter) - 1/3) < 1e-8));
    if (bar > 1) {
      const before = guideFrame(timeline, time-.001).position;
      assert.equal(before.landingMeter, before.span.meter === meter ? undefined : meter);
    }
  }
  const sections = scoreSections(timeline)!;
  assert.equal(crescendo.start, 8);
  assert.equal(crescendo.end, 12);
  assert.equal(sectionPosition(sections, 7.99)?.section.label, "准备渐强");
  assert.equal(sectionPosition(sections, 8)?.direction, "rise");
  assert.equal(sectionPosition(sections, 12)?.section.label, "应答");
});

function guide(seconds: number) {
  const { position, beat } = guideFrame(timeline, seconds);
  return guidePointAt(position.span.meter, beat, seconds < 0 ? undefined : position.landingMeter);
}
const palm = (u: number) => ({ x: .42 - u*.19, y: .3 + u*.3, spread: .22 + .57*u });
const lift = (s: number) => Math.min(1, Math.max(0, (s-8)/4));

test("15、30 fps 的示范腕部轨迹经过真实落点检测，换拍与左手互不带动速度", () => {
  for (const fps of [15, 30]) {
    const judge = new CubanaJudge();
    const model = new ConductingModel({ liveScoring: true, strictHands: true });
    let previous = 0;
    for (let i = 0; i < 54*fps; i++) {
      const seconds = i/fps - 2, t = 3000 + i*1000/fps;
      const p = guide(seconds), left = palm(lift(seconds));
      const x = .65 + .4*(p.x - .5);
      model.setBaseBpm(guideFrame(timeline, seconds).position.span.pulseBpm);
      model.read({ t, left: { ...left, x: 1-left.x, y: 1-left.y, score: 1 },
        right: { x: 1-x, y: .5 - .4*(p.y-.5), spread: .6, score: 1 } });
      const turn = model.lastIctusAt;
      judge.sample({ t, seconds, x, rate: 1 }, previous === turn ? undefined
        : { t: turn, seconds: (turn - 3000)/1000 - 2, rate: 1 });
      judge.left.sample(seconds, left, true);
      previous = turn;
      assert.equal(judge.tempoRatio, 1);
    }
    const report = judge.finish(52);
    assert.equal(report.total, 67);
    assert.ok(report.hits >= 66);
    assert.ok(report.switched >= 13);
    assert.ok(report.score! >= 95);
    assert.equal(report.left.score, 100);
  }
});

const beats = timeline.pulses.map(p => p.at);
function replay(turns: number[], { mirror = false, hide = false, stop = 52, left = lift } = {}) {
  const judge = new CubanaJudge();
  let i = 0;
  for (let n = -60; n <= stop*30; n++) {
    const seconds = n/30, t = 5000 + seconds*1000;
    if (hide && seconds > 12) continue;
    const x = .65 + (mirror ? -.4 : .4)*(guide(seconds).x - .5);
    const at = turns[i];
    const stroke = seconds >= at + .1 ? { seconds: turns[i++], t: 5000+at*1000, rate: 1 } : undefined;
    judge.sample({ t, seconds, x, rate: 1 }, stroke);
    judge.left.sample(seconds, palm(left(seconds)), true);
  }
  return judge.finish(stop);
}

test("落点只计一次，漏拍、错向、重复、多挥和持续偏移均有可核对的分差", () => {
  const ideal = replay(beats);
  assert.equal(ideal.score, 100);
  assert.equal(ideal.switched, 14);
  assert.equal(ideal.correct, 41);
  const missing = replay(beats.filter((_, i) => i%4 !== 0));
  assert.equal(missing.omitted, 17);
  assert.equal(missing.hits, 50);
  assert.ok(missing.right! < 80);
  const extra = replay(beats.flatMap(t => [t, t+.26]));
  assert.equal(extra.extra, beats.length);
  assert.equal(extra.hits, beats.length);
  assert.equal(extra.switched, 0);
  assert.ok(extra.right! < 60);
  const wrong = replay(beats, { mirror: true });
  assert.equal(wrong.hits, 67);
  assert.equal(wrong.correct, 0);
  assert.equal(wrong.switched, 0);
  assert.equal(wrong.right, 70);
  const late = replay(beats.map(t => t+.17));
  assert.equal(late.typical, 170);
  assert.ok(late.right! < 90);
  assert.match(late.advice, /偏晚/);
  assert.ok(replay(Array.from({ length: 110 }, (_, i) => i*.47)).right! < 65);
});

test("停手继续计漏拍，追踪不足、未到渐强或孤立帧不出总评", () => {
  const still = replay([]);
  assert.equal(still.omitted, 67);
  assert.equal(still.right, 0);
  assert.ok(replay(beats.slice(0, 3)).right! < 7);
  const hidden = replay(beats, { hide: true });
  assert.equal(hidden.right, null);
  assert.equal(hidden.score, null);
  assert.match(hidden.advice, /追踪不足/);
  assert.equal(replay(beats, { stop: 7 }).score, null);
  const judge = new CubanaJudge();
  for (const seconds of beats) {
    const frame = { t: seconds*1000, seconds, rate: 1, x: .6 };
    judge.sample(frame, frame);
  }
  assert.equal(judge.finish(52).hits, 0);
});

test("渐强同时看方向、持续进展、幅度与展开，区间外和遮挡数据不得补分", () => {
  const still = replay(beats, { left: () => .6 });
  assert.equal(still.right, 100);
  assert.equal(still.left.score, 0);
  assert.equal(still.score, 90);
  assert.equal(replay(beats, { left: s => 1-lift(s) }).left.score, 0);
  assert.ok(replay(beats, { left: s => Number(s > 10) }).left.score! < 45);
  const d = new CubanaDynamics();
  for (let i = 0; i < 500; i++) {
    const t = i/30;
    d.sample(t, palm(lift(t)), t < 8.3 || t > 11.7);
  }
  assert.equal(d.result(52).score, null);
  assert.equal(d.result(52).coverage, 2);
});

test("左掌增益平滑响应，短时遮挡保持，长时丢失回到基础音量", () => {
  const d = new CubanaDynamics();
  d.sample(1, palm(0), false);
  d.gain(1);
  const low = d.gain(1.3);
  d.sample(1.4, palm(1), false);
  const mid = d.gain(1.41);
  assert.ok(low < mid && mid < .84);
  assert.ok(d.gain(1.75) > .87);
  assert.ok(Math.abs(d.gain(5)-.8) < .01);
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

test("左手可独立调节音量，只有右手有效落腕能带出节奏声部", () => {
  const j = new CubanaJudge();
  const base = j.rhythmGain(-.2);
  for (let i = -10; i <= 6; i++) {
    const seconds = i / 30;
    j.left.sample(seconds, palm(1), true);
    j.sample({ seconds, t: 2000 + seconds*1000, rate: 1, x: .65 },
      i === 3 ? { seconds: 0, t: 2000, rate: 1 } : undefined);
    if (i < 3) assert.equal(j.rhythmGain(seconds), base);
  }
  assert.ok(j.rhythmGain(.2) > base);
  assert.ok(j.rhythmGain(1) < j.rhythmGain(.2));
  assert.equal(j.tempoRatio, 1);
});

test("连续摄像头回放区分静止手、反向挥拍、乱挥和正确节拍", () => {
  const run = (kind: "still" | "wrong" | "random" | "normal") => {
    const j = new CubanaJudge();
    const src = new CameraIntentSource({ liveScoring: true, fixedRoles: true });
    const time = (t: number) => ({ t, seconds: t/1000 - 4, rate: 1 });
    src.onSample(s => {
      if (s.beat) j.sample({ ...time(s.t), x: s.beat.x }, s.ictusAt == null ? undefined : time(s.ictusAt));
      if (s.expr) j.left.sample(time(s.t).seconds, { ...s.expr, spread: s.exprSpread! }, !!s.bothVisible);
    });
    for (let i = -60; i < 52*30; i++) {
      const s = i/30;
      src.setBaseBpm(guideFrame(timeline, s).position.span.pulseBpm);
      const p = guide(s), hand = palm(lift(s));
      const x = kind === "still" ? .3 : .32 + (kind === "wrong" ? .4 : -.4)*(p.x-.5);
      const y = kind === "still" ? .5 : kind === "random" ? .5 + .12*Math.cos(12*s + Math.sin(3*s)) : .5-.4*(p.y-.5);
      src["readFrame"]({ t: 4000+s*1000, left: { ...hand, x: 1-hand.x, y: 1-hand.y, score: 1 },
        right: { x, y, score: 1, spread: .55 } });
    }
    src.stop();
    return j.finish(52);
  };
  const normal = run("normal"), wrong = run("wrong"), still = run("still"), random = run("random");
  assert.ok(normal.right! >= 95);
  assert.ok(wrong.right! <= 75 && wrong.hits >= 63);
  assert.ok(random.right! < 65 && random.extra > 0);
  assert.equal(still.right, 0);
  assert.equal(still.left.score, normal.left.score);
});
