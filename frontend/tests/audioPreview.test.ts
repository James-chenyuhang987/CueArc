import assert from "node:assert/strict";
import test from "node:test";
import { AudioEngine } from "../src/lib/audioEngine";

test("现场指挥只播一遍，最后一轨结束才结算，旧音源的 ended 不影响重开", async t => {
  t.mock.method(globalThis, "fetch", async () => new Response("RIFF....WAVE"));
  const durations = [32, 49];
  const starts: { loop: boolean; at: number; offset: number; length?: number; end: () => void }[] = [];
  const ctx = {
    currentTime: 0,
    decodeAudioData: async () => ({ duration: durations.shift(), numberOfChannels: 0 }),
    createGain: () => ({ connect() {}, gain: { value: 1 } }),
    createStereoPanner: () => ({ pan: { value: 0 }, connect() {} }),
    createBufferSource: () => ({
      loop: false, onended: null as (() => void) | null,
      connect() {}, stop() {},
      start(at: number, offset: number, length?: number) {
        starts.push({ loop: this.loop, at, offset, length, end: () => this.onended?.() });
      },
    }),
  };
  const engine = new AudioEngine();
  Object.assign(engine, { ctx, mixGain: ctx.createGain() });
  await engine.loadTrack("short", "short.wav");
  await engine.loadTrack("long", "long.wav");
  let finished = 0;
  const perform = () => engine.playAll(undefined, { duration: 48, onFinished: () => finished++ });
  perform();
  assert.deepEqual(starts.map(s => s.length), [32, 48]);
  assert.equal(starts[0].at, starts[1].at);
  starts[0].end();
  assert.equal(finished, 0);
  assert.equal(engine.isPlaying, true);
  starts[1].end();
  starts[1].end();
  assert.equal(finished, 1);
  assert.equal(engine.isPlaying, false);
  ctx.currentTime = 50;
  perform();
  engine.stop();
  perform();
  starts[2].end();
  starts[3].end();
  assert.equal(finished, 1);
  assert.ok(starts.every(s => !s.loop && s.offset === 0));
  assert.equal(engine.musicSeconds(), 0);
  starts[4].end();
  starts[5].end();
  assert.equal(finished, 2);
  engine.playAll();
  engine.playOne("short");
  assert.ok(starts.slice(6).every(s => s.loop && s.length === undefined));
});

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
