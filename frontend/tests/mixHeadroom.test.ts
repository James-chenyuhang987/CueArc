import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

test("合奏尖峰保持左右声道比例，普通音量不变", () => {
  const source = readFileSync("frontend/src/lib/pitchShifter.worklet.js", "utf8");
  let processor: any;
  runInNewContext(source, {
    sampleRate: 48000,
    AudioWorkletProcessor: class {},
    registerProcessor: (_name: string, Processor: new () => unknown) => { processor = new Processor(); },
  });
  const samples = new Float32Array([0, 0.12, -0.7, 0.9, 1.1, -1.97, 4]);
  const input = [samples, samples.map((value) => value * -0.5)];
  const output = input.map((ch) => new Float32Array(ch.length));
  processor.process([input], [output], { ratio: [1] });
  for (let i = 0; i < samples.length; i++) {
    assert.equal(output[0][i] * -0.5, output[1][i]);
    if (Math.abs(samples[i]) <= 0.92) assert.equal(output[0][i], samples[i]);
    else {
      assert.equal(Math.sign(output[0][i]), Math.sign(samples[i]));
      assert.ok(Math.abs(output[0][i]) > 0.92 && Math.abs(output[0][i]) < 1);
    }
  }
});
