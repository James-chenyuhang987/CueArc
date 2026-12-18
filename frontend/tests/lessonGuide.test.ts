import assert from "node:assert/strict";
import test from "node:test";
import { LESSONS, UNITS, lessonsOfUnit, findLesson, rubricInfo } from "../src/lib/teaching/curriculum";
import { demoCount, demoFingers, demoPosition, demoTempo, lessonGuide, lessonPointAt, strokePhase } from "../src/lib/teaching/lessonGuide";
import { canSwapFilm, filmBuffered, filmCue, filmPlayback, lessonFilm } from "../src/lib/teaching/lessonVideos";
import type { Meter } from "../src/lib/teaching/patterns";
import { WRIST_PATTERNS } from "../src/lib/teaching/wristPatterns";

test("all lessons have relaxed hand shapes, a music explanation and independently repeatable steps", () => {
  assert.equal(LESSONS.length, 15);
  for (const lesson of LESSONS) {
    const meters: Meter[] = lesson.meters.length ? lesson.meters : [1];
    for (const meter of meters) {
      const { why, steps } = lessonGuide(lesson, meter);
      assert.match(why, /腕|指|掌|手/, lesson.id);
      assert.ok(steps.length >= 3);
      assert.equal(new Set(steps.map(s => s.title)).size, steps.length);
      for (const step of steps) {
        assert.ok(step.instruction && step.from >= 0 && step.to >= step.from);
        assert.doesNotMatch(step.instruction, /从高处|到高处|手抬高|指挥棒|捏紧/);
        const duration = Math.max(.85, step.to - step.from);
        const at = (elapsed: number) => demoPosition(elapsed, lesson.id, meter, step);
        assert.equal(at(0).beat, step.from);
        assert.equal(at(duration + .32).beat, step.to);
        assert.equal(at(duration + .65).progress, 0);
        for (let i = 0; i <= 12; i++) {
          const { beat, progress } = at(i * duration / 12);
          const { x, y } = lessonPointAt(meter, beat);
          const curl = demoFingers(lesson.id, beat, .5, progress, step);
          const px = 30 + x * 260, py = 160 - y * 142;
          assert.ok(meter === 1 ? px >= 92 && px <= 258 && py >= 19 && py <= 167
            : px >= 22 && px <= 298 && py >= 10 && py <= 176);
          assert.ok(curl >= .15 && curl <= .61 && progress >= 0 && progress <= 1);
          const { count, length } = demoCount(beat, lesson.id, meter, step);
          assert.ok(count >= 0 && count < length);
          const tempo = demoTempo(beat, lesson.id, meter, 120, step);
          assert.ok(tempo >= 78 && tempo <= 120);
        }
      }
    }
  }
});

test("the batonless recordings follow the selected meter and pick-up with no unrelated default clip", () => {
  for (const meter of [2, 3, 4] as const) {
    const normal = lessonFilm("patterns", meter)!;
    assert.equal(normal.src, `https://organistsonline.org/choir-trainers-toolkit/videos/${meter}-4-noupbeat.mp4`);
    assert.equal(normal.start, 0);
    assert.equal((normal.marks.length - 1) % meter, 0);
    if (meter === 2) continue;
    const pickup = lessonFilm("upbeat-start", meter)!;
    assert.equal(pickup.src, normal.src.replace("-noupbeat", "withupbeat"));
    assert.equal(pickup.start, meter - 2);
    assert.equal(pickup.marks.at(-1)![0] - pickup.start, meter);
    assert.equal(lessonFilm("tempo-change", meter)?.src, normal.src);
  }
  for (const id of ["dynamics", "left-hand", "unknown"]) assert.equal(lessonFilm(id, 4), null);
  assert.equal(lessonFilm("patterns", 1), null);
  assert.equal(lessonFilm("upbeat-start", 2), null);
  assert.equal(lessonFilm("posture", 1), null);
  const oneBeat = lessonFilm("one-beat", 1)!;
  assert.equal(oneBeat.src, "/assets/lesson-media/one-beat-generated.mp4");
  assert.equal(oneBeat.generated, true);
  assert.deepEqual(oneBeat.marks.map(([beat]) => beat), [0, 1, 2, 3, 4, 5, 6]);
  for (const lesson of LESSONS) {
    for (const meter of lesson.meters) {
      const film = lessonFilm(lesson.id, meter);
      if (lesson.hands !== "right" || lesson.id === "articulation") assert.equal(film, null);
      if (film && lesson.id !== "one-beat") assert.match(film.src, new RegExp(meter + "-4"));
    }
  }
});

test("a full up/down stroke turns at mid-beat without the old last-moment snap", () => {
  const { steps } = lessonGuide(findLesson("one-beat")!, 1);
  assert.equal(steps[1].from, .5);
  assert.equal(steps[1].to, 1);
  assert.equal(strokePhase(.34), "回弹");
  assert.equal(strokePhase(.72), "下落");
  assert.equal(strokePhase(.99), "落拍");
  const height = (beat: number) => lessonPointAt(1, beat).y;
  assert.equal(height(0), WRIST_PATTERNS[1].ictus[0].y);
  assert.equal(height(.5), WRIST_PATTERNS[1].rebound[0].y);
  for (let i = 0; i < 60; i++) {
    const dy = height((i + 1) / 60) - height(i / 60);
    assert.ok(Math.abs(dy) < .04 && (i < 30 ? dy > 0 : dy < 0));
  }
  assert.deepEqual(lessonPointAt(1, 0), lessonPointAt(1, 12));
});

test("12 consecutive strokes play forward at every tempo, then switch at the matching landing", () => {
  const id = "two-beat";
  for (const bpm of [48, 84, 144]) {
    const film = lessonFilm(id, 2)!;
    const at = (beat: number) => filmCue(film, {beat, progress: 0, playing: true}, id, 2, bpm);
    const first = at(0);
    let previous = first;
    for (let i = 1; i < 12 * 60; i++) {
      const cue = at(i / 60);
      assert.equal(cue.loop, 0);
      assert.ok(cue.time > previous.time && cue.time - previous.time < .02);
      assert.ok(cue.rate > .4 && cue.rate < 2);
      assert.ok(!canSwapFilm(cue, previous, first.time));
      previous = cue;
    }
    const next = at(12.02);
    assert.ok(canSwapFilm(next, previous, first.time));
    assert.ok(!canSwapFilm(next, previous, first.time + .3));
    assert.ok(!canSwapFilm({ ...next, rate: 0 }, previous, first.time));
    assert.ok(canSwapFilm({ ...first, revision: 1 }, previous, first.time));
  }
});

test("one-beat playback keeps its selected speed through drift, loops and step holds", () => {
  const lesson = findLesson("one-beat")!;
  const film = lessonFilm(lesson.id, 1)!;
  for (const bpm of [48, 64, 144]) {
    const at = (beat: number) => filmCue(film, { beat, progress: 0, playing: true }, lesson.id, 1, bpm);
    for (const beat of [.25, 1.5, 5.9, 6.3, 11.8]) {
      const cue = at(beat);
      assert.equal(cue.time, beat % 6);
      for (const drift of [-.06, .06]) {
        assert.deepEqual(filmPlayback(cue, at(beat - .01), cue.time + drift, true),
          { seek: false, rate: bpm / 60 });
      }
    }
    assert.ok(canSwapFilm(at(6), at(5.99), 0));
    for (const step of lessonGuide(lesson, 1).steps) {
      const held = filmCue(film, { beat: step.to, progress: 1, playing: true }, lesson.id, 1, bpm, step);
      assert.equal(held.time, step.to);
      assert.equal(held.rate, 0);
    }
  }
});

test("the three-beat take plays at one rate through each return stroke and across repeats", () => {
  const film = lessonFilm("three-beat", 3)!;
  const measured = [5.30, 5.87, 6.50, 7.27, 7.87, 8.43, 9.27, 9.87, 10.50, 11.30];
  for (const bpm of [48, 94, 96, 98, 144]) {
    const at = (beat: number) => filmCue(film, { beat, progress: 0, playing: true }, "three-beat", 3, bpm);
    let previous = at(0);
    for (let i = 1; i <= 27 * 60; i++) {
      const cue = at(i / 60);
      assert.ok(Math.abs(cue.rate - bpm / 90) < 1e-8);
      assert.equal(cue.rate, previous.rate);
      if (cue.loop === previous.loop) {
        assert.ok(Math.abs(cue.time - previous.time - 1 / 90) < 1e-8);
        const jitter = .055 * Math.sin(i / 20);
        assert.deepEqual(filmPlayback(cue, previous, cue.time + jitter, true), { seek: false, rate: cue.rate });
      } else {
        assert.equal(cue.time, at(0).time);
        assert.ok(canSwapFilm(cue, previous, at(0).time + .025));
      }
      previous = cue;
    }
    // The human gesture leads or follows the grid slightly. Keep all nine
    // beats within the same short window, with no accumulating phase error.
    for (const [index, seconds] of measured.entries()) {
      const time = index === 9 ? at(9 - 1e-6).time : at(index).time;
      assert.ok(Math.abs(time - seconds) < .14);
    }
    assert.equal(previous.loop, 3);
  }
});

test("isolated three-beat strokes use their actual landing, even on the first frame and after replay", () => {
  const lesson = findLesson("three-beat")!;
  const film = lessonFilm(lesson.id, 3)!;
  for (const [i, step] of lessonGuide(lesson, 3).steps.entries()) {
    const at = (progress: number) => filmCue(film, { beat: step.from + progress * (step.to - step.from),
      progress, playing: true }, lesson.id, 3, lesson.bpm, step);
    const initial = at(0), held = at(1);
    assert.ok(Math.abs(held.time - [6.885, 7.27, 5.87, 6.50, 7.27][i]) < 1e-8);
    assert.equal(held.rate, 0);
    for (const p of [.01, .5, .99]) {
      assert.equal(at(p).rate, initial.rate);
      assert.ok(Math.abs(at(p).time - ((1-p) * initial.time + p * held.time)) < 1e-8);
    }
    if (i > 0) assert.ok(canSwapFilm(initial, held, initial.time));
  }
});

test("the three-beat backup needs one buffered interval including the hidden lead-in", () => {
  const film = lessonFilm("three-beat", 3)!;
  const ranges = (spans: number[][]): TimeRanges => ({
    length: spans.length, start: i => spans[i][0], end: i => spans[i][1],
  });
  assert.equal(filmBuffered(film, ranges([[0, 5.6], [5.8, 12]]), .24), false);
  assert.equal(filmBuffered(film, ranges([[5.1, 12]]), .24), false);
  assert.equal(filmBuffered(film, ranges([[5.1, 12]])), true);
  assert.equal(filmBuffered(film, ranges([[4.95, 11.25]]), .24), true);
});

test("only the tempo lesson intentionally varies speed through the same three-beat footage", () => {
  const film = lessonFilm("tempo-change", 3)!;
  const rate = (beat: number) => filmCue(film, { beat, progress: 0, playing: true }, "tempo-change", 3, 96).rate;
  assert.ok(Math.abs(rate(6) / rate(0) - .65) < 1e-8);
  assert.equal(rate(12), rate(0));
  assert.ok(Math.abs(rate(9 - .001) - rate(9 + .001)) < .001);
});

test("the video lands on each marked beat, loops at a bar line and freezes on pause", () => {
  for (const lesson of LESSONS) for (const meter of lesson.meters.length ? lesson.meters : [1] as const) {
    const film = lessonFilm(lesson.id, meter);
    if (!film) continue;
    const at = (beat: number, bpm = 88, playing = true) =>
      filmCue(film, { beat, progress: 0, playing }, lesson.id, meter, bpm);
    const end = film.marks.at(-1)![0];
    for (const [i, [beat, time]] of film.marks.entries()) {
      if (beat < film.start || beat === end) continue;
      const [next, seconds] = film.marks[i + 1];
      assert.ok(Math.abs(at(beat).time - time) < 1e-6);
      const midpoint = (beat + next) / 2;
      const slow = at(midpoint, 48), fast = at(midpoint, 144);
      assert.ok(slow.time > time && slow.time < seconds);
      assert.ok(Math.abs(fast.rate - 3 * slow.rate) < 1e-6);
      assert.deepEqual(at(midpoint, 88, false), { ...slow, rate: 0 });
      if (i > 0 && beat > film.start) {
        assert.ok(Math.abs(at(beat - .00001).rate - at(beat + .00001).rate) < .0001);
      }
    }
    assert.equal(at(end).time, at(film.start).time);
    for (const step of lessonGuide(lesson, meter).steps) {
      const position = (elapsed: number) => filmCue(film,
        { ...demoPosition(elapsed, lesson.id, meter, step), playing: true }, lesson.id, meter, 88, step);
      const duration = Math.max(.85, step.to - step.from);
      assert.equal(position(duration + .1).rate, 0);
      assert.equal(position(duration + .65).time, position(0).time);
      if (step.from === step.to) assert.equal(position(.32).rate, 0);
      for (let i = 0; i <= 30; i++) {
        const cue = position(duration * i / 30);
        assert.ok(cue.time >= film.marks[0][1] - 1e-8 && cue.time <= film.marks.at(-1)![1] + 1e-8);
      }
    }
  }
});

test("four beats, preparatory and weak entries line up with the measured right-hand landings", () => {
  const film = lessonFilm("patterns", 4)!;
  const at = (beat: number) => filmCue(film, { beat, playing: true, progress: 0 }, "patterns", 4, 88).time;
  assert.deepEqual([0, 1, 2, 3, 4].map(at), [2.43, 3.07, 3.64, 4.30, 5.03]);
  for (const meter of [3, 4] as const) {
    const pickup = lessonFilm("upbeat-start", meter)!;
    const times = [0, 1, 2].map(elapsed => filmCue(pickup, {
      ...demoPosition(elapsed, "upbeat-start", meter), playing: true,
    }, "upbeat-start", meter, 88).time);
    assert.deepEqual(times, meter === 3 ? [1.56, 2.20, 2.90] : [1.38, 2.02, 2.73]);
  }
});

test("meter changes and pickup count-ins point to the intended landing, including the first downstroke", () => {
  const lesson = LESSONS.find(l => l.id === "patterns")!;
  for (const meter of [2, 3, 4] as const) {
    const { steps } = lessonGuide(lesson, meter);
    assert.equal(steps.length, meter + 2);
    for (const [i, step] of steps.slice(1).entries()) {
      for (const at of [step.from, (step.from + step.to) / 2, step.to]) {
        assert.equal(demoCount(at, lesson.id, meter, step).count, i % meter);
      }
    }
    assert.equal(demoPosition(0, "upbeat-start", meter).beat, meter - 2);
    assert.equal(demoPosition(1, "upbeat-start", meter).beat, meter - 1);
  }
  const triple = LESSONS.find(l => l.id === "one-beat")!;
  assert.deepEqual(lessonGuide(triple, 1).steps.slice(1).map(step =>
    demoCount(step.from, triple.id, 1, step).count), [0, 1, 2]);
});

test("finger release, dynamic expansion and tempo changes share the beat clock", () => {
  const prep = lessonGuide(LESSONS[0], 4).steps[0];
  assert.ok(demoFingers("patterns", 0, .5, 1, prep) > demoFingers("patterns", 0, .5, 0, prep));
  assert.ok(demoFingers("left-hand", 4, .5, 0) < demoFingers("left-hand", 0, .5, 0));
  assert.ok(demoFingers("dynamics", 0, .8, 0) < demoFingers("dynamics", 0, .2, 0));
  for (const meter of [3, 4] as const) {
    const tempo = (beat: number) => demoTempo(beat, "tempo-change", meter, 100);
    assert.deepEqual([tempo(0), tempo(2 * meter), tempo(4 * meter)], [100, 65, 100]);
    assert.equal(demoTempo(meter, "patterns", meter, 88), 88);
  }
});

test("ordinary clock drift trims playback speed without seeking, and replay or a loop repositions once", () => {
  const previous = { time: 3.2, rate: 1, loop: 0, revision: 0 };
  const next = { ...previous, time: 3.23 };
  assert.deepEqual(filmPlayback(next, previous, 3.22, true), { seek: false, rate: 1 });
  const lag = filmPlayback(next, previous, 3.1, true);
  const lead = filmPlayback(next, previous, 3.36, true);
  assert.ok(!lag.seek && lag.rate > 1 && lag.rate < 1.1);
  assert.ok(!lead.seek && lead.rate < 1 && lead.rate > .9);
  assert.equal(filmPlayback(next, previous, 2, true).seek, true);
  assert.equal(filmPlayback(next, previous, 2, false).seek, false);
  assert.equal(filmPlayback({ ...next, revision: 1 }, previous, 3.32, false).seek, true);
  assert.equal(filmPlayback({ ...next, loop: 1, time: 2.45 }, previous, 3.18, false).seek, true);
  assert.deepEqual(filmPlayback({ ...next, rate: 0 }, previous, 3.22, false), { seek: false, rate: 0 });
});

test("four progressive chapters and the recital have complete, observable grading criteria", () => {
  assert.deepEqual(UNITS.flatMap(u => lessonsOfUnit(u.unit)), LESSONS);
  assert.deepEqual(lessonsOfUnit(1).map(l => l.meters), [[4], [2], [3], [1]]);
  assert.ok(lessonsOfUnit(2).every(l => l.hands === "left"));
  assert.ok(lessonsOfUnit(3).every(l => l.hands === "both"));
  assert.equal(lessonsOfUnit(5)[0].music.bars, 16);
  assert.equal(findLesson("posture"), LESSONS[0]);
  for (const l of LESSONS) {
    assert.equal(findLesson(l.id), l);
    assert.equal(l.music.dynamics.length, l.music.bars);
    assert.ok(Math.abs(l.rubric.reduce((a,r) => a + r.weight, 0) - 1) < .0001);
    for (const r of l.rubric) assert.ok(rubricInfo(l, r.dimension).label);
  }
});
