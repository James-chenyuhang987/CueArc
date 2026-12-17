import assert from "node:assert/strict";
import { test } from "node:test";
import { GestureRecognizer, type GestureMatch } from "../src/lib/gestureMusic/recognition";
import { handPosture, type HandPosture } from "../src/lib/camera/handPosture";
import { PATTERNS, patternPointAt, type BeatPattern, type Point } from "../src/lib/teaching/patterns";
import { motionPattern } from "../src/lib/teaching/motionTemplate";
import { LESSON_PATTERNS } from "../src/lib/teaching/wristPatterns";

const meters = [2, 3, 4] as const;
function bar(pattern: BeatPattern, scale = 0.75, start = 0): Point[] {
  return Array.from({ length: pattern.meter * 30 + 1 }, (_, i) => {
    const point = patternPointAt(pattern, start + i / 30);
    return { x: 0.14 + scale * point.x, y: 0.11 + scale * point.y };
  });
}

function perform(points: Point[], interval = 20, gapAt = -1, profile: "pointer" | "camera" = "pointer",
  postureAt: (i: number) => HandPosture | undefined = () => undefined) {
  const input = new GestureRecognizer(undefined, profile);
  const found: GestureMatch[] = [];
  points.forEach((p, i) => {
    const hit = input.add(p, i * interval + (i >= gapAt && gapAt >= 0 ? 800 : 0), postureAt(i));
    if (hit) found.push(hit);
  });
  const last = input.finish();
  if (last) found.push(last);
  return found;
}

test("all three sustained hand shapes can play a standard camera bar", () => {
  for (const [bend, label] of [[0.1, "张掌"], [0.75, "半握"], [1.3, "握拳"]] as const) {
    const joints = Array.from({ length: 21 }, () => ({ x: 0, y: 0, z: 0 }));
    for (const base of [5, 9, 13, 17]) {
      joints[base].x = base * 0.003;
      for (let i = 0; i < 3; i++) {
        const joint = joints[base + i];
        joints[base + i + 1] = { x: joint.x, y: joint.y + 0.02 * Math.cos(bend * i), z: joint.z + 0.02 * Math.sin(bend * i) };
      }
    }
    const rotated = joints.map((p) => ({ x: 4 + p.y * 2, y: 3 - p.z * 2, z: 1 - p.x * 2 }));
    const pose = handPosture(rotated);
    assert.equal(pose, label);
    for (const meter of meters) {
      const hits = perform(bar(PATTERNS[meter]), 20, -1, "camera", () => pose);
      assert.deepEqual(hits.map((m) => [m.meter, m.posture, m.grade]), [[meter, label, "标准"]]);
    }
  }
  assert.equal(handPosture(undefined), undefined);
  assert.equal(handPosture(Array(21).fill({ x: 0, y: 0, z: 0 })), undefined);
});

test("recognizable leaning strokes play even when the trajectory is approximate", () => {
  const points = bar(motionPattern(2)).map((p) => ({ x: p.x + 0.42 * (p.y - 0.5), y: p.y }));
  for (const source of ["pointer", "camera"] as const) {
    const hits = perform(points, 20, -1, source, () => "半握");
    assert.deepEqual(hits.map((m) => [m.meter, m.grade]), [[2, "较标准"]]);
  }
});

test("uncertain or intermittently lost finger detail still plays the correct meter", () => {
  const poses = ["张掌", "半握", "握拳"] as const;
  for (const postureAt of [() => undefined, (i: number) => poses[i % 3]]) {
    const hits = perform(bar(PATTERNS[3]), 20, -1, "camera", postureAt);
    assert.deepEqual(hits.map((m) => [m.meter, m.posture, m.grade]), [[3, "手型待确认", "较标准"]]);
  }
  const clear = perform(bar(PATTERNS[3]), 20, -1, "camera", (i) => i % 6 ? "握拳" : undefined);
  assert.deepEqual(clear.map((m) => [m.posture, m.grade]), [["握拳", "标准"]]);
});

test("grading a missed stroke requires movement and ignores idle, taps or tracking loss", () => {
  for (const source of ["pointer", "camera"] as const) {
    let misses = 0;
    const input = new GestureRecognizer(() => misses++, source);
    input.finish();
    for (let i = 0; i < 55; i++) input.add({ x: .4 + .003 * Math.sin(i), y: .5 }, i * 30, "半握");
    assert.equal(input.finish(), null);
    assert.equal(misses, 0);
    const attempt = () => {
      for (let i = 0; i < 20; i++) assert.equal(input.add({ x: .4 + i * .01, y: .4 }, i * 30, "半握"), null);
    };
    attempt();
    input.reset();
    assert.equal(misses, 0);
    attempt();
    assert.equal(input.finish(), null);
    assert.equal(input.finish(), null);
    assert.equal(misses, 1);
  }
});

test("drawing an ellipse from its upper or lower edge never scores a two", () => {
  for (const start of [1.45, 1.7, 4.6, 4.7]) {
    const ellipse = Array.from({ length: 101 }, (_, i) => {
      const angle = start + 2 * Math.PI * i / 100;
      return { x: 0.5 + 0.21 * Math.cos(angle), y: 0.5 + 0.3 * Math.sin(angle) };
    });
    for (const source of ["pointer", "camera"] as const) {
      assert.deepEqual(perform(ellipse, 20, -1, source, () => "张掌"), []);
    }
  }
});

test("recognizes the lesson diagrams and performing-plane forms across size, sampling jitter and starting phase", () => {
  for (const meter of meters) {
    for (const pattern of [PATTERNS[meter], motionPattern(meter)]) {
      for (const phase of [0, meter - 0.5]) {
        for (const scale of [0.35, 0.8]) {
          const trace = bar(pattern, scale, phase).map((p, i) => ({
            x: p.x + 0.004 * Math.sin(i * 0.4), y: p.y + 0.003 * Math.cos(i * 0.27),
          }));
          assert.deepEqual(perform(trace).map((m) => m.meter), [meter], `meter ${meter}, phase ${phase}, scale ${scale}`);
        }
      }
    }
  }
});

test("classroom motions work in composition from the preparatory lift or the first landing", () => {
  for (const meter of meters) for (const source of ["pointer", "camera"] as const) {
    for (const phase of [0, meter - .5]) {
      const points = bar(LESSON_PATTERNS[meter], .33, phase);
      const hits = perform(points, 20, -1, source, () => "半握");
      assert.deepEqual(hits.map(m => m.meter), [meter], `${source} ${meter}/4 starting at ${phase}`);
    }
  }
});

test("one event per full bar in a continuous, changing sequence", () => {
  const wanted = [2, 3, 4, 3, 2] as const;
  const found = perform(wanted.flatMap((meter) => bar(PATTERNS[meter])));
  assert.deepEqual(found.map((m) => m.meter), wanted);
  assert.ok(perform(bar(PATTERNS[3], 0.8))[0].intensity > perform(bar(PATTERNS[3], 0.35))[0].intensity);
  assert.ok(perform(bar(PATTERNS[3]), 12)[0].bpm > perform(bar(PATTERNS[3]), 32)[0].bpm);
});

test("allows a hand to approach the downbeat before starting its first phrase", () => {
  for (const meter of meters) {
    const trace = bar(PATTERNS[meter]);
    const lead = Array.from({ length: 22 }, (_, i) => ({
      x: trace[0].x + (1 - i / 22) * 0.19, y: trace[0].y + (1 - i / 22) * 0.43,
    }));
    assert.deepEqual(perform(lead.concat(trace)).map((m) => m.meter), [meter]);
  }
});

test("rejects reversed, incomplete, interrupted and unrelated movements", () => {
  for (const meter of meters) {
    const trace = bar(PATTERNS[meter]);
    assert.deepEqual(perform(trace, 20, Math.floor(trace.length / 2), "camera"), []);
    assert.deepEqual(perform(trace.slice(0, Math.floor(trace.length / 2))), []);
    assert.deepEqual(perform(trace.reverse()), []);
  }
  const circle = Array.from({ length: 101 }, (_, i) => ({
    x: 0.5 + 0.3 * Math.cos(2 * Math.PI * i / 100), y: 0.5 + 0.3 * Math.sin(2 * Math.PI * i / 100),
  }));
  assert.deepEqual(perform(circle), []);
  assert.deepEqual(perform(circle.map((p) => ({ x: p.x, y: 0.4 }))), []);
  assert.deepEqual(perform(circle.map(() => ({ x: 0.5, y: 0.5 }))), []);
});

test("a pointer can pause at a beat without losing the start of the stroke", () => {
  for (const meter of meters) {
    const trace = bar(PATTERNS[meter]);
    assert.deepEqual(perform(trace, 20, 30).map((hit) => hit.meter), [meter]);
  }
});

test("a small camera gesture can begin with a short approach to the first beat", () => {
  for (const meter of meters) {
    const input = new GestureRecognizer(undefined, "camera");
    const hits: number[] = [];
    const leadMs = 540, beatMs = 580;
    for (let t = 0; t < leadMs + meter * beatMs + 700; t += 1000 / 30) {
      const phase = Math.max(0, Math.min(meter, (t - leadMs) / beatMs));
      const p = patternPointAt(PATTERNS[meter], phase);
      const approach = 0.04 * Math.max(0, 1 - t / leadMs);
      const hit = input.add({ x: 0.3 + 0.12 * p.x, y: 0.3 + 0.12 * p.y + approach }, t);
      if (hit) hits.push(hit.meter);
    }
    assert.deepEqual(hits, [meter]);
  }
});

test("a held camera frame ends a missed stroke once and the player can try again", () => {
  let misses = 0;
  const input = new GestureRecognizer(() => misses++, "camera");
  for (let i = 0; i < 36; i++) input.add({ x: 0.3 + 0.01 * i, y: 0.5 }, i * 25);
  for (let i = 36; i < 80; i++) input.add({ x: 0.65, y: 0.5 }, i * 25);
  assert.equal(misses, 1);
  input.reset();
  const events = bar(PATTERNS[2]).flatMap((p, i) => input.add(p, 2800 + 20 * i) ?? []);
  if (!events.length) events.push(input.finish()!);
  assert.deepEqual(events.map((event) => event.meter), [2]);
});

test("holding after a miss with slight camera jitter allows a clean retry", () => {
  let misses = 0;
  const input = new GestureRecognizer(() => misses++, "camera");
  const nextBar = bar(PATTERNS[3]);
  const origin = nextBar[0];
  for (let i = 0; i < 30; i++) {
    input.add({ x: origin.x + 0.3 * (1 - i / 29), y: origin.y }, i * 30);
  }
  for (let i = 30; i < 80; i++) {
    const jitter = i % 2 === 0 ? 0.005 : -0.005;
    input.add({ x: origin.x + jitter, y: origin.y - jitter }, i * 30);
  }
  assert.equal(misses, 1);
  const events = nextBar.flatMap((p, i) => input.add(p, 2400 + i * 20) ?? []);
  const last = input.finish();
  if (last) events.push(last);
  assert.deepEqual(events.map((event) => event.meter), [3]);
});

test("continuous changes of meter stay aligned at camera frame rates", () => {
  const wanted = [2, 3, 4, 2, 3, 2, 4, 3] as const;
  const beatMs = 60000 / 108;
  for (const fps of [10, 15, 24, 30, 60]) {
    const input = new GestureRecognizer();
    const found: number[] = [];
    let seed = 1;
    const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
    const frameMs = 1000 / fps;
    let t = random() * frameMs;
    let start = 0;
    for (const meter of wanted) {
      const end = start + meter * beatMs;
      for (; t < end; t += frameMs) {
        const p = patternPointAt(PATTERNS[meter], (t - start) / beatMs);
        const hit = input.add({
          x: 0.1 + 0.45 * p.x + (random() - 0.5) * 0.008,
          y: 0.1 + 0.45 * p.y + (random() - 0.5) * 0.008,
        }, t);
        if (hit) found.push(hit.meter);
      }
      start = end;
    }
    const end = input.finish();
    if (end) found.push(end.meter);
    assert.deepEqual(found, wanted, `${fps} fps`);
  }
});

function cameraLoop(pattern: BeatPattern, fps: number, scale: number, input: "pointer" | "camera") {
  const recognizer = new GestureRecognizer(undefined, input);
  const duration = pattern.meter * 550;
  const hits: { meter: number; latency: number }[] = [];
  let seed = pattern.meter * fps + 1;
  const jitter = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32 - 0.5) * 0.002;
  for (let t = 0; t <= duration + 700; t += 1000 / fps) {
    const phase = Math.min(1, t / duration);
    const p = patternPointAt(pattern, phase * pattern.meter);
    const match = recognizer.add({
      x: 0.3 + scale * (p.x + 0.14 * phase) + jitter(),
      y: 0.3 + scale * p.y + jitter(),
    }, t);
    if (match) hits.push({ meter: match.meter, latency: t - duration });
  }
  return hits;
}

test("the camera recognizes small wrist patterns that finish a little to the side, independently of frame rate", () => {
  for (const fps of [15, 30, 60]) {
    for (const meter of meters) {
      for (const pattern of [PATTERNS[meter], motionPattern(meter)]) {
        const matches = cameraLoop(pattern, fps, 0.085, "camera");
        assert.deepEqual(matches.map((hit) => hit.meter), [meter], `${meter} at ${fps} fps`);
        assert.ok(matches[0].latency <= 195 + 2000 / fps, "allow one settling interval and two camera frames");
      }
    }
  }
});

test("camera settling shortens the response to a drifting hand without waiting for the missed-stroke timeout", () => {
  const previous = cameraLoop(PATTERNS[4], 30, 0.4, "pointer");
  const current = cameraLoop(PATTERNS[4], 30, 0.4, "camera");
  assert.deepEqual(current.map((hit) => hit.meter), [4]);
  assert.deepEqual(previous.map((hit) => hit.meter), [4]);
  assert.ok(current[0].latency < previous[0].latency - 100);
});

test("increased camera sensitivity rejects resting jitter, incomplete, reversed and unrelated strokes", () => {
  const frames = Array.from({ length: 91 }, (_, n) => n / 90);
  const negatives = [
    frames.map((t) => ({ x: 0.5 + 0.008 * Math.sin(78 * t), y: 0.4 + 0.008 * Math.cos(53 * t) })),
    frames.map((t) => ({ x: 0.5 + t * 0.12, y: 0.4 + 0.1 * t })),
    frames.map((t) => ({ x: 0.4 + t * 0.025, y: 0.4 + 0.09 * Math.sin(Math.PI * t) })),
    frames.map((t) => ({ x: 0.5 + 0.08 * Math.cos(6 * Math.PI * t), y: 0.4 + 0.06 * Math.sin(8 * Math.PI * t) })),
    ...meters.flatMap((meter) => [bar(PATTERNS[meter], 0.12).reverse(), bar(PATTERNS[meter], 0.12).slice(0, meter * 15)]),
  ];
  for (const points of negatives) {
    const input = new GestureRecognizer(undefined, "camera");
    const hits = points.flatMap((point, i) => input.add(point, i * 24) ?? []);
    assert.deepEqual(hits, []);
    assert.equal(input.finish(), null);
  }
});
