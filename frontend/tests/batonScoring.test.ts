import test from "node:test";
import assert from "node:assert/strict";
import { findLesson, LESSONS } from "../src/lib/teaching/curriculum";
import { ADVANCED_LESSONS } from "../src/lib/teaching/advanced";
import { EXAM_PIECES, examBars } from "../src/lib/teaching/exam";
import { createLevel } from "../src/lib/gestureMusic/levelChart";
import { batonLesson } from "../src/lib/baton/curriculum";
import { lessonChart, levelChart, examChart, holdEnd, targetEnd, type BatonChart, type Target } from "../src/lib/baton/chart";
import { BatonJudge } from "../src/lib/baton/judge";
import { batonCue, batonPointAt, countDown } from "../src/lib/baton/guide";
import { BatonMotion, type Stroke } from "../src/lib/baton/motion";

function mockStroke(t: Target, power = t.power ?? .5): Stroke {
  return { at:t.at, arc:2+power*26, speed:30+power*205, lateral:t.lateral*10, duration:t.touch === "long" ? 300 : 104, clarity:1 };
}

function run(chart: BatonChart, delta = 0, change?: (stroke: Stroke, t: Target) => void,
  observe = true) {
  const judge = new BatonJudge(chart), period = 60000 / chart.bpm;
  chart.targets.forEach((t,i) => {
    if (observe && t.prepare) {
      for (let time=t.at-period*.32;time<t.at-45;time+=10) judge.observe(time,85,-85);
    }
    const stroke = mockStroke(t);
    change?.(stroke,t);
    judge.strike(t.at+delta,stroke);
    if (observe && t.hold) {
      for (let time=t.at; time<targetEnd(chart,i)-.34*period || i === chart.targets.length-1 && time<chart.duration; time+=10)
        judge.observe(time,3,3);
    }
  });
  return judge.finish(chart.duration)!;
}

const all = [...LESSONS,...ADVANCED_LESSONS];
const get = (id: string) => {
  const l = findLesson(id)!;
  return lessonChart(l,l.meters[0],l.bpm);
};

test("each of the 22 right-baton lessons has matching musical targets, actionable copy and attainable scoring", () => {
  assert.equal(all.length,22);
  for (const original of all) {
    const l = batonLesson(original);
    assert.equal(l.hands,"right");
    assert.doesNotMatch([l.title,l.goal,...l.points,...l.pitfalls].join(""),/左手|左掌|左腕|双手|摄像头/);
    for (const m of l.meters) {
      const c = lessonChart(l,m,l.bpm);
      assert.equal(Object.values(c.weights).reduce((a,b) => a+b,0),100,l.id);
      assert.equal(c.targets[0].at,0);
      assert.equal(c.targets.at(-1)?.bar,l.music.bars);
      assert.ok(c.targets.every((t,i) => targetEnd(c,i)>t.at+175));
      const result = run(c);
      assert.equal(result.total,100,l.id + JSON.stringify(result.scores.map(s => [s.key,s.score])));
      assert.equal(result.hits,c.targets.length);
      assert.equal(result.best,c.targets.length);
    }
  }
});

test("four exams and the three game formats use right-only measurements and keep the original music lengths", () => {
  for (const exam of EXAM_PIECES) {
    const bars = examBars(exam);
    const c = examChart(exam.id,{pieceId:exam.id,bars,bpm:exam.bpm,meter:exam.meter,gridOffsetSec:2,
      loudnessPerBar:exam.source.kind === "spec" ? exam.source.music.dynamics : Array(bars).fill(.5),
      audioUrl:"",midiUrl:"",countInBars:1,dynamicsSource:"score"});
    assert.equal(c.targets.length,exam.meter*bars);
    assert.equal(run(c).total,100);
    followGuide(c,5);
  }
  for (const id of ["patterns","rehearsal","concert"] as const) {
    const l = createLevel(id,3,true);
    const c = levelChart(l,id === "concert" ? 119 : 84);
    assert.equal(c.targets.length,id === "patterns" ? 12 : id === "rehearsal" ? 32 : 64);
    assert.equal(run(c).total,100);
    followGuide(c,5);
  }
});

test("advanced charts respect group changes, the displaced attack, long note and silent breath", () => {
  assert.equal(get("advanced-compound").targets.length,16);
  assert.equal(get("advanced-regroup").targets.length,20);
  assert.equal(get("advanced-suite").targets.length,20);
  const sync = get("advanced-offbeat"), hold = get("advanced-fermata");
  assert.equal(Math.round(sync.targets[4].at * sync.bpm / 30000),9);
  assert.equal(sync.targets[4].voice,"strings");
  assert.equal(hold.targets[2].hold,"sustain");
  assert.equal(Math.round(hold.targets[3].at * hold.bpm / 30000),12);
  assert.ok(hold.targets[3].prepare);
  const tempo = get("tempo-change");
  assert.ok(tempo.targets[8].at > 8*60000/tempo.bpm);
});

test("no hits or cut-short practice produce no grade, waiting for confirmation does not penalize real stroke time", () => {
  const c = get("patterns"), j = new BatonJudge(c);
  assert.equal(j.finish(c.duration),null);
  assert.equal(j.strike(-600,mockStroke(c.targets[0])),null);
  assert.equal(j.advance(280),null);
  assert.equal(j.strike(135,mockStroke(c.targets[0]))?.grade,"hit");
  assert.equal(j.strike(135,mockStroke(c.targets[0])),null);
  assert.equal(j.strike(350,mockStroke(c.targets[0]))?.grade,"extra");
  assert.equal(j.advance(1400)?.grade,"miss");
  assert.equal(j.finish(1500),null);
  const result = j.finish(c.duration)!;
  assert.equal(result.extra,1);
  assert.equal(result.missed,c.targets.length-1);
  assert.ok(result.total < 5);
});

test("wrong direction, timing, missing lift, missing hold and flat power penalize only corresponding skills", () => {
  const c = get("patterns");
  const early = run(c,-90), late = run(c,90);
  assert.ok(early.total < 100);
  assert.equal(early.early, c.targets.length);
  assert.equal(late.late, c.targets.length);
  const flipped = run(c,0,s => {s.lateral *= -1;});
  assert.equal(flipped.total,75);
  const weak = run(get("dynamics"),0,(s,t) => Object.assign(s,mockStroke(t,.22)));
  assert.ok(weak.total <= 90);
  assert.equal(run(get("finale"),0,undefined,false).total,70);
  assert.equal(run(get("left-release"),0,undefined,false).total,65);
  assert.equal(run(get("left-hand"),0,undefined,false).total,70);
});

// Feed the derivative of the visible demonstration back into the gyro path, not directly
// into the judge. Include small hand jitter and stronger noise during each motor pulse.
function followGuide(chart: BatonChart, dt: number) {
  const m = new BatonMotion(), judge = new BatonJudge(chart);
  for (let t=0;t<2000;t+=5) {
    m.push({t,accel:[0,0,1],gyro:[t>=910 && t<1060 ? 85 : 0,t>=1600 && t<1800 ? 93 : 0,0]});
  }
  const start = 3600, period = 60000/chart.bpm;
  let prev = batonPointAt(chart,-period), until = -Infinity;
  for (let ms=-period+dt; ms<chart.duration; ms+=dt) {
    const p = batonPointAt(chart,ms), v = 45 * 1000 / dt;
    const noise = Math.sin(1.13*ms) * (ms<until ? 24 : 1.7);
    const frame = m.push({t:start+ms,accel:[0,0,1],gyro:[(prev.y-p.y)*v+noise,(p.x-prev.x)*v-noise,0]},1,ms<until)!;
    prev=p;
    judge.observe(ms,frame.speed,frame.down);
    if (frame.stroke) {
      const hit = judge.strike(frame.stroke.at-start,frame.stroke);
      if (hit?.stroke) until = ms + (chart.targets[hit.index].slot === 1 ? 76 : 56);
    }
    judge.advance(ms);
  }
  const r = judge.finish(chart.duration)!;
  assert.equal(r.hits,chart.targets.length);
  assert.equal(r.extra,0);
  assert.equal(r.scores.find(item => item.key === "direction")?.score ?? 100,100);
  assert.ok(r.total>=95,JSON.stringify(r.scores));
}

test("continuous baton demonstrations at slow, original and fast tempos produce one hit per cue despite motor feedback", () => {
  for (const l of all) for (const meter of l.meters) {
    for (const bpm of [50,l.bpm,l.study?.kind === "offbeat" ? 102 : 128]) {
      const c = lessonChart(l,meter,bpm);
      for (const dt of [5,15,20]) followGuide(c,dt);
    }
  }
});

test("audio lead-in and wireless output latency never add phantom beats to the countdown", () => {
  const c = get("patterns"), period = 60000/c.bpm;
  assert.equal(countDown(c,-4*period-420),4);
  assert.equal(countDown(c,-2.1*period),3);
  assert.equal(countDown(c,-1),1);
  assert.equal(countDown(c,0),0);
  assert.equal(countDown(levelChart(createLevel("concert",2,true),119),-1560),2);
});

test("review attaches extra strokes to the closest beat without replacing its timing or hit grade", () => {
  const c = get("patterns"), j = new BatonJudge(c);
  const [first, second] = c.targets;
  j.strike(0,mockStroke(first));
  j.strike(265,mockStroke(first));
  j.strike(second.at - 260,mockStroke(second));
  j.strike(second.at + 10,mockStroke(second));
  j.strike(second.at + 210,mockStroke(second));
  const r = j.finish(c.duration)!;
  assert.equal(r.extra,3);
  assert.equal(r.hits,2);
  assert.equal(r.marks.length,c.targets.length);
  assert.equal(r.marks[1].grade,"perfect");
  assert.equal(r.marks[1].offset,10);
  assert.deepEqual(r.marks[0].extraOffsets,[265]);
  assert.deepEqual(r.marks[1].extraOffsets,[-260,210]);
  assert.equal(r.marks.flatMap(m => m.extraOffsets).length,r.extra);
});

test("the baton and lift prompt leave the hold together, including silent breath and final cutoffs", () => {
  for (const id of ["left-release","finale","advanced-fermata"]) {
    const c = get(id), period = 60000/c.bpm;
    assert.equal(batonCue(c,-2*period).instruction,"听预备拍");
    assert.equal(batonCue(c,-period/2).instruction,"提腕预备");
    const i = c.targets.findIndex(t => t.hold);
    const t = c.targets[i], resume = holdEnd(c,i);
    assert.equal(batonCue(c,resume-1).instruction,"稳住棒尖");
    assert.deepEqual(batonPointAt(c,resume-1),batonPointAt(c,t.at));
    assert.equal(batonCue(c,resume+1).instruction,"提腕预备");
    assert.equal(batonCue(c,resume+1).destination,c.targets[i+1]);
    assert.notDeepEqual(batonPointAt(c,resume+50),batonPointAt(c,t.at));
    if (c.targets.at(-1)!.hold) assert.equal(batonCue(c,c.duration-1).instruction,"稳住棒尖");
  }
});
