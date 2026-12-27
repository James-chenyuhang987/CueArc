import assert from "node:assert/strict";
import test from "node:test";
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
