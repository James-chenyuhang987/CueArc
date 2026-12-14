import assert from "node:assert/strict";
import test from "node:test";
import { CALIBRATION_BPM, CALIBRATION_TAPS, LatencyCalibrator } from "../src/lib/teaching/latency";

test("calibration disregards duplicate and out-of-range taps before estimating offset", async (t) => {
  class AudioStub {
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
