import assert from "node:assert/strict";
import test from "node:test";
import { bindMediaVolume, playbackOutput, readVolume, useVolumeStore } from "../src/lib/volume";

const state = useVolumeStore.getState;

test.beforeEach(t => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const storage = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  } });
  useVolumeStore.setState({ ...readVolume(), saved: true });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, "localStorage", descriptor);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });
});

test("首次使用保留原音量，静音后重开能恢复到上次的音量", () => {
  assert.deepEqual(readVolume(), { level: 100, muted: false });
  state().setVolume(36);
  assert.deepEqual(readVolume(), { level: 36, muted: false });
  state().setVolume(0);
  assert.deepEqual(readVolume(), { level: 36, muted: true });
  state().setVolume(readVolume().level);
  assert.deepEqual(readVolume(), { level: 36, muted: false });
  state().setVolume(-1);
  assert.ok(state().muted);
  state().setVolume(101);
  assert.deepEqual(readVolume(), { level: 100, muted: false });
});

test("损坏的设置不会放大音量，禁止存储时仍可调节本次播放", t => {
  for (const value of ["{", "null", '{"level":110,"muted":false}', '{"level":20,"muted":"false"}']) {
    localStorage.setItem("cuearc.volume", value);
    assert.deepEqual(readVolume(), { level: 100, muted: false });
  }
  t.mock.method(localStorage, "setItem", () => { throw new Error("quota exceeded"); });
  state().setVolume(42);
  state().setVolume(NaN);
  assert.equal(state().level, 42);
  assert.equal(state().saved, false);
});

test("播放中平滑调节，暂停时直接生效，音频上下文关闭和视频卸载后停止更新", () => {
  let ramps = 0;
  const gain = {
    value: 1, cancelScheduledValues() {},
    setValueAtTime(value: number) { this.value = value; },
    linearRampToValueAtTime(value: number) { this.value = value; ramps++; },
  };
  const ctx = Object.assign(new EventTarget(), {
    state: "running", currentTime: 0, createGain: () => ({ gain, connect() {} }),
  });
  state().setVolume(25);
  playbackOutput(ctx as unknown as AudioContext);
  assert.equal(gain.value, .25);
  state().setVolume(0);
  assert.equal(gain.value, 0);
  assert.equal(ramps, 1);
  const player = {} as HTMLVideoElement;
  const unbind = bindMediaVolume(player);
  assert.equal(player.muted, true);
  ctx.state = "suspended";
  ctx.dispatchEvent(new Event("statechange"));
  state().setVolume(65);
  assert.equal(gain.value, .65);
  assert.equal(ramps, 1);
  assert.equal(player.muted, false);
  assert.equal(player.volume, .65);
  ctx.state = "closed";
  ctx.dispatchEvent(new Event("statechange"));
  unbind();
  state().setVolume(90);
  assert.equal(gain.value, .65);
  assert.equal(player.volume, .65);
});
