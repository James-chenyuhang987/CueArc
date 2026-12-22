import test from "node:test";
import assert from "node:assert/strict";
import { ConductingModel } from "../src/lib/camera/conductingModel";
import { lessonPointAt } from "../src/lib/teaching/wristPatterns";
import { createMeterTimeline } from "../src/lib/meter";
import { guideFrame, scoreSections } from "../src/lib/repertoireGuide";
import { sectionPosition } from "../src/lib/formation";
import { ConductJudge } from "../src/lib/conductJudge";
import { DualJudge } from "../src/lib/dualJudge";

const seven = { id: "beethoven-7-ii", time_signature: "2/4", bpm: 76, duration: 45.7895, count_in_beats: 4, last_beat: 55 };
const coda = { id: "beethoven-egmont-coda", time_signature: "4/4", bpm: 152, duration: 45.7894, count_in_beats: 0, last_beat: 108 };
const song = (s: typeof seven, grouped = false) =>
  createMeterTimeline(s.bpm, s.time_signature, [], s.duration, "once", s, grouped);

for (const [s, grouped, expected] of [[seven, false, 52], [coda, false, 109], [coda, true, 55]] as const) {
  test(s.id + " " + expected + " 次落手，预备与余音均不计分", () => {
    const timeline = song(s, grouped);
    const { first, last, start, release, leadIn } = timeline.excerpt!;
    const stride = grouped ? 2 : 1;
    const unit = 60 / s.bpm;
    assert.equal(guideFrame(timeline, -leadIn).remaining, grouped ? 2 : 4);
    assert.equal(guideFrame(timeline, start - .001).phase, "prepare");
    assert.equal(guideFrame(timeline, start).bar, 1);
    assert.equal(guideFrame(timeline, release - .001).last, true);
    assert.equal(guideFrame(timeline, release).phase, "release");
    assert.equal(timeline.spans[0].pulseBpm, s.bpm / stride);
    for (const rate of [.7, 1, 1.3]) {
      const point = (t: number) => ({ t, seconds: t * rate / 1000, rate });
      const judge = new ConductJudge(timeline, true), both = new DualJudge(timeline);
      let flashes = 0, accepted = 0;
      for (let i = -4; i < timeline.pulses.length; i++) {
        const time = i * stride * unit * 1000 / rate;
        const frame = point(time + 50);
        const hand = { beat: { x: .5, y: .5 }, ictusAt: time };
        if (both.sample(frame, { left: hand, right: hand }, point)) flashes++;
        const results = judge.sample(frame, point(time));
        if (i < first || i > last) {
          assert.equal(results.length, 0);
          continue;
        }
        assert.equal(results.length, 1);
        assert.equal(results[0].grade, "perfect");
        assert.equal(results[0].inBar, (i * stride) % Number(s.time_signature[0]) + 1);
        accepted++;
      }
      assert.equal(accepted, expected);
      assert.equal(flashes, expected);
      for (const hand of Object.values(both.feedback)) {
        assert.deepEqual(hand.verdict?.counts, { perfect: expected, hit: 0, miss: 0 });
      }
    }
    const judge = new ConductJudge(timeline, true);
    const frame = (seconds: number) => ({ seconds, t: seconds * 1000, rate: 1 });
    const final = timeline.pulses[last].at;
    assert.equal(judge.sample(frame(final + .41), frame(final))[0].grade, "perfect");
    for (let t = final + .45; t <= timeline.duration; t += .05) {
      assert.deepEqual(judge.sample(frame(t)), []);
    }
  });
}

test("左手提示随各声部进入，分组只改变挥拍，不移动乐句或收拍", () => {
  const sections = scoreSections(song(seven))!;
  const at = (q: number) => sectionPosition(sections, q * 60 / 76)?.section.label;
  assert.equal(at(4), "弦乐主题");
  assert.equal(at(37), "木管加入");
  assert.equal(at(49), "长笛与圆号");
  assert.equal(at(52), "全奏");
  assert.deepEqual(scoreSections(song(coda)), scoreSections(song(coda, true)));
  assert.equal(song(coda).excerpt?.release, song(coda, true).excerpt?.release);
  assert.equal(createMeterTimeline(152, "4/4", [{ at: 10, time_signature: "3/4" }],
    coda.duration, "once", coda, true).excerpt, undefined);
});


test("按实际光点轨迹在 15 / 30 fps 下挥拍，从正曲首拍到收拍全部命中", () => {
  for (const timeline of [song(seven), song(coda), song(coda, true)]) for (const fps of [15, 30]) {
    const { leadIn, first, last } = timeline.excerpt!;
    const judge = new ConductJudge(timeline, true);
    const model = new ConductingModel({ liveScoring: true });
    model.setBaseBpm(timeline.spans[0].pulseBpm);
    const seen: number[] = [];
    let previous = 0;
    for (let i = 0; i < (timeline.duration + leadIn) * fps; i++) {
      const seconds = i / fps - leadIn;
      const frame = guideFrame(timeline, seconds);
      const t = 3000 + i * 1000 / fps;
      if (frame.phase === "release") {
        assert.deepEqual(judge.sample({ t, seconds, rate: 1 }), []);
        continue;
      }
      const p = lessonPointAt(frame.position.span.meter, frame.beat);
      const x = .6 + .4 * (p.x - .5);
      model.read({ t, left: null, right: { x: 1 - x, y: .5 - .4 * (p.y - .5), spread: .6, score: 1 } });
      const turn = model.lastIctusAt;
      const results = judge.sample({ seconds, t, x, rate: 1 }, previous === turn ? undefined
        : { t: turn, seconds: (turn - 3000) / 1000 - leadIn, rate: 1 });
      for (const result of results) {
        assert.notEqual(result.grade, "miss", [timeline.excerpt!.id, fps, result.serial, result.hint].join(" "));
        seen.push(result.serial);
      }
      previous = turn;
    }
    assert.deepEqual(seen, Array.from({ length: last - first + 1 }, (_, i) => first + i));
  }
});
