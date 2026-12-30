import assert from "node:assert/strict";
import test from "node:test";
import {
  CALIBRATION_BPM, CALIBRATION_TAPS, LatencyCalibrator, clearLatency, readLatencyMs, setLatencyMs, tapTime,
} from "../src/lib/teaching/latency";

test("calibration prefers press timestamps and rejects invalid clock values", () => {
  assert.equal(tapTime(1200, 1255), 1200);
  for (const invalid of [NaN, Infinity, 0, -1, Date.now()]) assert.equal(tapTime(invalid, 1255), 1255);
});

test("saving and clearing calibration report blocked browser storage", (t) => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const map = new Map([["mw.audioLatencyMs", "40"]]);
  let blocked = false;
  const storage = {
    getItem: (key: string) => map.get(key) ?? null,
    setItem(key: string, value: string) {
      if (blocked) throw new Error("quota exceeded");
      map.set(key, value);
    },
    removeItem(key: string) {
      if (blocked) throw new Error("storage disabled");
      map.delete(key);
    },
  };
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, "localStorage", descriptor);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });
  assert.equal(readLatencyMs(), 40);
  assert.equal(setLatencyMs(175), true);
  assert.equal(setLatencyMs(401), false);
  assert.equal(readLatencyMs(), 175);
  blocked = true;
  assert.equal(setLatencyMs(-45), false);
  assert.equal(clearLatency(), false);
  assert.equal(readLatencyMs(), 175);
  blocked = false;
  assert.equal(clearLatency(), true);
  assert.equal(readLatencyMs(), null);
});

test("calibration disregards duplicate and out-of-range taps before estimating offset", async (t) => {
  class AudioStub {
    addEventListener() {}
    currentTime = 0;
    outputLatency = 0.02;
    state = "running";
    createOscillator() {
      return { frequency: { value: 0 }, connect: (gain) => gain, start() {}, stop() {} };
    }
    createGain() {
      return { gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} };
    }
    async close() {}
  }
  Object.defineProperty(globalThis, "window", { configurable: true, value: { AudioContext: AudioStub } });
  t.after(() => Reflect.deleteProperty(globalThis, "window"));
  t.mock.method(performance, "now", () => 1_000);
  const calibration = new LatencyCalibrator();
  t.after(() => calibration.stop());

  await calibration.start();
  const firstBeat = 1_000 + 120 + 20;
  const interval = 60_000 / CALIBRATION_BPM;
  assert.equal(calibration.tap(NaN), null);
  assert.equal(calibration.tap(firstBeat - interval), null);
  assert.equal(calibration.tap(firstBeat + 415), null);
  for (let i = 0; i < CALIBRATION_TAPS; i++) {
    const tap = firstBeat + i * interval + 175;
    assert.equal(Math.round(calibration.tap(tap)!), 175);
    assert.equal(calibration.tap(tap + 10), null);
  }
  assert.equal(calibration.done, true);
  assert.deepEqual(calibration.result(), { offsetMs: 175, spreadMs: 0, taps: 7 });
});
