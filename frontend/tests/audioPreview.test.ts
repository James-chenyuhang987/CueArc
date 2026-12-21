import assert from "node:assert/strict";
import test from "node:test";
import { AudioEngine } from "../src/lib/audioEngine";

test("降噪试听跟随循环位置，首帧静音，停止后切换不会自行播放", async (t) => {
  // 用确定的音频时钟检查 Web Audio 排程，包括新一轮起播前的几十毫秒。
  t.mock.method(globalThis, "fetch", async () => new Response("RIFF....WAVE"));
  const starts: { at: number; offset: number; gain: number }[] = [];
  const stops: number[] = [];
  const ramps: [number, number][] = [];
  const ctx = {
    currentTime: 0,
    decodeAudioData: async () => ({
      length: 32000, duration: 4, numberOfChannels: 1, getChannelData: () => new Float32Array(32000),
    }),
    createGain: () => ({
      connect() {},
      gain: {
        value: 1,
        setValueAtTime() { return this; },
        linearRampToValueAtTime(value: number, time: number) { ramps.push([value, time]); },
      },
    }),
    createStereoPanner: () => ({ pan: { value: 0 }, connect() {} }),
    createBufferSource() {
      let node: GainNode;
      return {
        connect(target: GainNode) { node = target; },
        start(at: number, offset = 0) { starts.push({ at, offset, gain: node.gain.value }); },
        stop(at = 0) { stops.push(at); },
      };
    },
  };
  const engine = new AudioEngine();
  Object.assign(engine, { ctx, mixGain: ctx.createGain() });
  const load = (file: string) => engine.loadTrack("violin", file, 0, undefined, true);
  await load("original.wav");
  engine.playOne("violin");
  ctx.currentTime = 9;
  await load("clean.wav");
  const [first, second] = starts;
  assert.ok(Math.abs(second.at - first.at - 8 - second.offset) < 1e-9);
  assert.equal(second.gain, 0);
  assert.ok(stops[0] > second.at);
  assert.deepEqual(ramps, [[1, stops[0]], [0, stops[0]]]);
  // 刚安排完淡入就切回原音时，先完成上一次过渡。
  await load("original.wav");
  assert.ok(starts[2].at >= stops[0]);
  assert.ok(Math.abs(starts[2].at - first.at - 8 - starts[2].offset) < 1e-9);
  ctx.currentTime = 10;
  engine.stop();
  engine.playOne("violin");
  await load("clean.wav");
  assert.equal(starts[4].offset, 0);
  assert.equal(starts[4].at, starts[3].at);
  const switching = load("original.wav");
  engine.stop();
  await switching;
  assert.equal(starts.length, 5);
  assert.equal(engine.isPlaying, false);
});
