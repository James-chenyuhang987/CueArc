import assert from "node:assert/strict";
import test from "node:test";
import { practiceInput, resetPracticeInput } from "../src/lib/practiceAudio";
import { useVolumeStore } from "../src/lib/volume";
import { beginPracticeVideo, clearPracticeVideo, usePracticeVideo } from "../src/lib/camera/practiceVideo";

const state = usePracticeVideo.getState;
const track = { readyState: "live", kind: "video" } as MediaStreamTrack;
class Stream {
  constructor(readonly tracks: MediaStreamTrack[]) {}
}
class Encoder {
  static last: Encoder;
  state = "inactive";
  ondataavailable?: (e: { data: Blob }) => void;
  onstop?: () => void;
  onerror?: () => void;
  constructor(readonly stream: Stream) { Encoder.last = this; }
  start() { this.state = "recording"; }
  pause() { this.state = "paused"; }
  resume() { this.start(); }
  stop() { this.state = "inactive"; }
  flush(text: string) {
    this.ondataavailable?.({ data: new Blob([text], { type: "video/webm" }) });
    this.onstop?.();
  }
}
Object.assign(globalThis, { window: globalThis, MediaStream: Stream, MediaRecorder: Encoder });
test.beforeEach(() => clearPracticeVideo(true));

test("录像只借用现有视频轨，暂停、继续、完成后才发布最新一段", async () => {
  const first = beginPracticeVideo("练习", track);
  assert.deepEqual(Encoder.last.stream.tracks, [track]);
  first.pause();
  assert.equal(Encoder.last.state, "paused");
  first.resume();
  assert.equal(Encoder.last.state, "recording");
  first.finish();
  assert.equal(state().status, "finishing");
  Encoder.last.flush("first");
  assert.equal(await state().clip?.video.text(), "first");
  const next = beginPracticeVideo("曲目", track);
  next.finish();
  assert.equal(state().clip, null);
  Encoder.last.flush("second");
  assert.equal(state().clip?.title, "曲目");
  assert.equal(await state().clip?.video.text(), "second");
  clearPracticeVideo();
  assert.equal(state().clip, null);
});

test("退出和重开不留下片段，异步编码回调不能复活已删除或被替换的录像", () => {
  beginPracticeVideo("上次", track).finish();
  Encoder.last.flush("old");
  const cancelled = beginPracticeVideo("退出", track);
  const abandoned = Encoder.last;
  cancelled.cancel();
  abandoned.flush("abandoned");
  assert.equal(state().clip?.title, "上次");
  beginPracticeVideo("处理较慢", track).finish();
  const late = Encoder.last;
  beginPracticeVideo("新一轮", track).finish();
  Encoder.last.flush("latest");
  late.flush("late");
  assert.equal(state().clip?.title, "新一轮");
  beginPracticeVideo("待删除", track).finish();
  clearPracticeVideo(false);
  Encoder.last.flush("deleted");
  assert.equal(state().clip, null);
  const previous = Encoder.last;
  beginPracticeVideo("已关闭", track).finish();
  assert.equal(previous, Encoder.last);
  assert.equal(state().status, "idle");
});

test("无视频轨、编码失败或空片段时不显示旧录像", () => {
  beginPracticeVideo("上次", track).finish();
  Encoder.last.flush("old");
  beginPracticeVideo("无设备").finish();
  assert.equal(state().status, "failed");
  assert.equal(state().clip, null);
  const run = beginPracticeVideo("失败", track);
  Encoder.last.onerror?.();
  run.finish();
  Encoder.last.flush("broken");
  assert.equal(state().clip, null);
  beginPracticeVideo("空片段", track).finish();
  Encoder.last.flush("");
  assert.equal(state().status, "failed");
  assert.equal(state().clip, null);
});

function musicGraph() {
  class Output {
    gain = {
      value: 1, cancelScheduledValues() {}, setValueAtTime() {},
      linearRampToValueAtTime(value: number) { this.value = value; },
    };
    connections = new Set<Output>();
    connect(node: Output) { this.connections.add(node); return node; }
    disconnect(node?: Output) { if (node) this.connections.delete(node); else this.connections.clear(); }
  }
  const music = { kind: "audio", readyState: "live", stop() { this.readyState = "ended"; } };
  const delay = Object.assign(new Output(), { delayTime: { value: 0 } });
  const speakers = new Output();
  const destination = Object.assign(new Output(), { stream: { getAudioTracks: () => [music] } });
  const context = {
    addEventListener() {},
    outputLatency: .078, destination: speakers, createGain: () => new Output(),
    createDelay: () => delay, createMediaStreamDestination: () => destination,
  } as unknown as AudioContext;
  const input = () => practiceInput(context) as unknown as Output;
  return { context, music, input, delay, speakers, destination };
}

test("同一条伴奏分别送往扬声器和录像，静音不影响录像，暂停和重播不换轨", t => {
  const { context, music, input, delay, speakers, destination } = musicGraph();
  const initial = input();
  const [mix] = initial.connections;
  const run = beginPracticeVideo("关卡", track, { context });
  const encoder = Encoder.last;
  assert.deepEqual(encoder.stream.tracks, [track, music]);
  const [volume] = mix.connections;
  assert.deepEqual([...mix.connections], [volume, delay]);
  assert.deepEqual([...volume.connections], [speakers]);
  assert.equal(delay.delayTime.value, .078);
  assert.ok(delay.connections.has(destination));
  t.after(() => useVolumeStore.setState({ muted: false }));
  useVolumeStore.setState({ muted: true });
  assert.equal(volume.gain.value, 0);
  assert.equal(mix.gain.value, 1);
  run.pause();
  resetPracticeInput(context);
  assert.equal(initial.connections.size, 0);
  assert.ok(input().connections.has(mix));
  run.resume();
  assert.equal(Encoder.last, encoder);
  run.finish();
  encoder.flush("music");
  assert.equal(state().clip?.audioUnavailable, false);
  assert.equal(music.readyState, "ended");
  assert.deepEqual([...mix.connections], [volume]);
  assert.equal(track.readyState, "live");
});

test("回看沿用本轮的音画校准，正负补偿只作用于录像且不会产生负延迟", () => {
  for (const [calibrationMs, expected] of [[180, .258], [-30, .048], [-120, 0]]) {
    const { context, delay, speakers, input } = musicGraph();
    const run = beginPracticeVideo("跟练", track, { context, calibrationMs });
    const [mix] = input().connections;
    assert.ok([...mix.connections].some(node => node.connections.has(speakers)));
    assert.ok(Math.abs(delay.delayTime.value - expected) < 1e-6);
    run.cancel();
  }
});

test("拒绝把麦克风轨当作摄像头，重开或取消时释放内部音轨", () => {
  const first = musicGraph(), second = musicGraph();
  const before = Encoder.last;
  beginPracticeVideo("错误轨道", first.music as MediaStreamTrack, { context: first.context });
  assert.equal(Encoder.last, before);
  assert.equal(state().status, "failed");
  beginPracticeVideo("第一轮", track, { context: first.context });
  const run = beginPracticeVideo("第二轮", track, { context: second.context });
  assert.equal(first.music.readyState, "ended");
  assert.equal(second.music.readyState, "live");
  run.cancel();
  assert.equal(second.music.readyState, "ended");
});

test("浏览器声明支持 PCM 却无法启动时，默认编码仍保留原伴奏和画面", () => {
  const { context, music } = musicGraph();
  const original = globalThis.MediaRecorder;
  const attempts: Array<string | undefined> = [];
  class DefaultOnly extends Encoder {
    static isTypeSupported() { return true; }
    constructor(stream: Stream, private options: MediaRecorderOptions) { super(stream); }
    start() {
      attempts.push(this.options.mimeType);
      if (this.options.mimeType) throw new Error("unsupported codec");
      super.start();
    }
  }
  try {
    Object.assign(globalThis, { MediaRecorder: DefaultOnly });
    beginPracticeVideo("伴奏", track, { context }).finish();
    assert.deepEqual(attempts, ["video/webm;codecs=vp8,pcm", undefined]);
    assert.deepEqual(Encoder.last.stream.tracks, [track, music]);
    assert.equal(music.readyState, "live");
    Encoder.last.flush("music");
    assert.equal(state().clip?.audioUnavailable, false);
    assert.equal(music.readyState, "ended");
  } finally {
    globalThis.MediaRecorder = original;
  }
});

test("音频录制或合并编码不可用时保留视频并标记提示", () => {
  const { context, music } = musicGraph();
  const original = globalThis.MediaRecorder;
  class VideoOnly extends Encoder {
    start() {
      if (this.stream.tracks.length > 1) throw new Error("unsupported");
      super.start();
    }
  }
  try {
    Object.assign(globalThis, { MediaRecorder: VideoOnly });
    for (const ctx of [context, {} as AudioContext]) {
      beginPracticeVideo("仅画面", track, { context: ctx }).finish();
      assert.deepEqual(Encoder.last.stream.tracks, [track]);
      Encoder.last.flush("video");
      assert.equal(state().clip?.audioUnavailable, true);
      assert.equal(music.readyState, "ended");
    }
  } finally {
    globalThis.MediaRecorder = original;
  }
});
