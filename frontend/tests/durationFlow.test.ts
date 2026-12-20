import assert from "node:assert/strict";
import test from "node:test";
import type { FormationSection, Project } from "../src/lib/api";
import {
  clockTime, conductingPulse, durationLabel, durationPreset, loopPosition, totalDuration,
} from "../src/lib/duration";
import {
  climaxWindow, emotionBars, moveBoundary, sectionPosition, sectionStarts, sectionsSpan, toggleClimax,
} from "../src/lib/formation";
import { pendingWrites, writeProject } from "../src/lib/projectWrites";

function sections(total: number): FormationSection[] {
  return [.2, .35, .25, .2].map((weight, i) => ({
    id: String(i), kind: "main", label: ["呈示", "主题", "过渡", "收束"][i],
    duration: total * weight, intensity: .5, is_climax: i === 1,
    shape: i === 1 ? "arch" : i === 2 ? "dip" : i === 3 ? "fall" : "flat",
  }));
}

test("presets reflect real duration, including prior projects with an obsolete duration mode", () => {
  for (const [seconds, expected, clock] of [
    [16, "short", "0:16"], [48, "medium", "0:48"],
    [120, "long", "2:00"], [180, "long", "3:00"],
    [60, undefined, "1:00"], [48.25, undefined, "0:48.25"],
  ] as const) {
    const p = { total_duration: seconds, segment_duration: 16, duration_mode: "short" } as Project;
    assert.equal(totalDuration(p), seconds);
    assert.equal(durationPreset(totalDuration(p))?.id, expected);
    assert.equal(clockTime(seconds), clock);
  }
  assert.equal(clockTime(119.99999999999), "2:00");
  assert.equal(durationLabel(180), "长乐曲 · 3 分钟");
  assert.equal(durationLabel(37.5), "37.5 秒");
  assert.equal(totalDuration({ segment_duration: 37.5 } as Project), 37.5);
});

test("editing a boundary only affects its two neighbours, including the final section at 3:00", () => {
  const before = sections(180);
  const next = moveBoundary(before, 1, 45.123);
  assert.equal(sectionsSpan(next), 180);
  assert.equal(next[0].duration, 45.12);
  assert.equal(next[2], before[2]);
  assert.equal(before[0].duration, 36);
  assert.deepEqual(climaxWindow(next), { start: 45.12, end: 99 });
  const final = moveBoundary(next, 3, 178.5);
  assert.equal(final[3].duration, 1.5);
  assert.equal(sectionsSpan(final), 180);
  assert.equal(moveBoundary(final, 3, 240)[3].duration, .5);
  assert.equal(moveBoundary(final, 1, -5)[0].duration, .5);
  assert.equal(moveBoundary(final, 4, 181), final);
  assert.equal(moveBoundary(final, 0, 1), final);
  assert.equal(moveBoundary(final, 1, NaN), final);
});

test("the last bar, hand guidance and next loop share the section timeline", () => {
  for (const total of [16, 48, 120, 180]) {
    const parts = moveBoundary(sections(total), 1, total / 4);
    const starts = sectionStarts(parts);
    const bars = emotionBars(parts, 97, "6/8");
    assert.ok(bars.length <= 64);
    assert.ok(bars.every((b) => b.t >= 0 && b.t < total && b.sectionIndex === sectionPosition(parts, b.t)?.index));
    assert.equal(bars.at(-1)?.sectionIndex, 3);
    assert.equal(sectionPosition(parts, starts[1] - .01)?.index, 0);
    assert.equal(sectionPosition(parts, starts[1])?.direction, "rise");
    assert.equal(sectionPosition(parts, starts[2] - .01)?.direction, "fall");
    assert.equal(sectionPosition(parts, starts[2])?.direction, "fall");
    assert.equal(sectionPosition(parts, starts[3] - .01)?.direction, "rise");
    assert.equal(sectionPosition(parts, loopPosition(total - .1, total))?.index, 3);
    assert.equal(sectionPosition(parts, loopPosition(total, total))?.index, 0);
    assert.equal(sectionPosition(parts, loopPosition(total * 4 + starts[1], total))?.index, 1);
  }
  assert.equal(sectionPosition([], 10), null);
});

test("conducting and the guide count the same two pulses in 6/8", () => {
  for (const bpm of [60, 97, 120]) {
    const pulse = conductingPulse(bpm, "6/8");
    assert.equal(pulse.beatsPerBar, 2);
    assert.ok(Math.abs(60 / pulse.bpm * 2 - 60 / bpm * 3) < 1e-9);
    assert.deepEqual(conductingPulse(bpm, "3/4"), { bpm, beatsPerBar: 3 });
    assert.deepEqual(conductingPulse(bpm, "4/4"), { bpm, beatsPerBar: 4 });
    assert.deepEqual(conductingPulse(bpm, "2/4"), { bpm, beatsPerBar: 2 });
  }
});

test("a new climax moves to the selected section, even if the previous one was louder", () => {
  const parts = sections(180);
  parts[1].intensity = .95;
  const moved = toggleClimax(parts, 3);
  assert.deepEqual(climaxWindow(moved), { start: 144, end: 180 });
  const extended = toggleClimax(toggleClimax(moved, 2), 1);
  assert.deepEqual(climaxWindow(extended), { start: 36, end: 180 });
  assert.deepEqual(climaxWindow(toggleClimax(extended, 2)), { start: 36, end: 99 });
  assert.deepEqual(climaxWindow(toggleClimax(extended, 1)), { start: 99, end: 180 });
  assert.equal(climaxWindow(toggleClimax(moved, 3)), null);
  assert.deepEqual(climaxWindow(parts), { start: 36, end: 99 });
});

test("a slower edit is saved before resize and apply without blocking unrelated projects", async () => {
  const events: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((done) => { release = done; });
  const edit = writeProject("a", async () => { await gate; events.push("edit"); });
  const resize = writeProject("a", async () => { events.push("resize"); });
  await writeProject("b", async () => { events.push("other"); });
  assert.deepEqual(events, ["other"]);
  const applying = pendingWrites("a").then(() => events.push("apply"));
  release();
  await Promise.all([edit, resize, applying]);
  assert.deepEqual(events, ["other", "edit", "resize", "apply"]);
  const failure = writeProject("a", async () => { throw new Error("保存失败"); });
  await assert.rejects(failure, /保存失败/);
  assert.equal(await writeProject("a", async () => "retry"), "retry");
});
