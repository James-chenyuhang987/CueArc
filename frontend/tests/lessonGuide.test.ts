import assert from "node:assert/strict";
import test from "node:test";
import { LESSONS } from "../src/lib/teaching/curriculum";
import { demoCount, demoFingers, demoPosition, demoTempo, lessonGuide } from "../src/lib/teaching/lessonGuide";
import { classroomUrl, CONCERT_CLIPS, concertClipIndex, lessonFilm, observationTip } from "../src/lib/teaching/lessonVideos";
import { patternPointAt, PATTERNS, type Meter } from "../src/lib/teaching/patterns";

test("every lesson and meter has a music explanation, embedded reference and independently repeatable steps", () => {
  assert.equal(LESSONS.length, 7);
  const films = new Set<string>();
  for (const lesson of LESSONS) {
    const meters: Meter[] = lesson.meters.length ? lesson.meters : [1];
    for (const meter of meters) {
      const { why, steps } = lessonGuide(lesson, meter);
      assert.match(why, /指|掌|手型/);
      assert.ok(steps.length >= 3);
      assert.equal(new Set(steps.map(s => s.title)).size, steps.length);
      assert.ok(observationTip(lesson.id));
      assert.match(CONCERT_CLIPS[concertClipIndex(lesson.id)], /^https:\/\/upload\.wikimedia\.org\/.*\.webm$/);
      const film = lessonFilm(lesson.id, meter);
      films.add(film.id);
      const player = new URL(classroomUrl(film));
      assert.equal(player.origin, "https://www.youtube-nocookie.com");
      assert.equal(player.pathname, "/embed/" + film.id);
      for (const step of steps) {
        assert.ok(step.instruction && step.from >= 0 && step.to >= step.from);
        const duration = Math.max(.85, step.to - step.from);
        const at = (elapsed: number) => demoPosition(elapsed, lesson.id, meter, step);
        assert.equal(at(0).beat, step.from);
        assert.equal(at(duration + .32).beat, step.to);
        assert.equal(at(duration + .65).progress, 0);
        for (let i = 0; i <= 12; i++) {
          const { beat, progress } = at(i * duration / 12);
          const { x, y } = patternPointAt(PATTERNS[meter], beat);
          const curl = demoFingers(lesson.id, beat, .5, progress, step);
          // The last rebound arcs above y=1. Verify the rendered point, including the 10px halo.
          const px = 30 + x * 260, py = 171 - y * 150;
          assert.ok(meter === 1 ? px >= 92 && px <= 258 && py >= 19 && py <= 167
            : px >= 22 && px <= 298 && py >= 10 && py <= 176);
          assert.ok([curl, progress].every(v => v >= 0 && v <= 1));
          const { count, length } = demoCount(beat, lesson.id, meter, step);
          assert.ok(count >= 0 && count < length);
          const tempo = demoTempo(beat, lesson.id, meter, 120, step);
          assert.ok(tempo >= 78 && tempo <= 120);
        }
      }
    }
  }
  assert.equal(films.size, 8);
  assert.equal(new Set(CONCERT_CLIPS).size, 3);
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
  const prep = lessonGuide(LESSONS[0], 1).steps[0];
  assert.ok(demoFingers("posture", 0, .5, 1, prep) > demoFingers("posture", 0, .5, 0, prep));
  assert.ok(demoFingers("left-hand", 4, .5, 0) < demoFingers("left-hand", 0, .5, 0));
  assert.ok(demoFingers("dynamics", 0, .8, 0) < demoFingers("dynamics", 0, .2, 0));
  for (const meter of [3, 4] as const) {
    const tempo = (beat: number) => demoTempo(beat, "tempo-change", meter, 100);
    assert.deepEqual([tempo(0), tempo(2 * meter), tempo(4 * meter)], [100, 65, 100]);
    assert.equal(demoTempo(meter, "patterns", meter, 88), 88);
  }
});
