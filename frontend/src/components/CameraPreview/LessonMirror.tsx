import { memo, useEffect, useRef, useState } from "react";
import type { Lesson } from "../../lib/teaching/curriculum";
import { CameraIntentSource } from "../../lib/camera/cameraIntentSource";
import { getLatencyMs } from "../../lib/teaching/latency";
import { MIRROR_MIN_BEATS, MirrorTake, type MirrorFeedback } from "../../lib/teaching/mirrorFeedback";
import { PracticeFeedback } from "../ScoreReport/PracticeFeedback";
import { beginPracticeVideo, type PracticeVideo } from "../../lib/camera/practiceVideo";
import { PracticeReplay } from "../PracticeReplay/PracticeReplay";
import { CameraPreview } from "./CameraPreview";
import styles from "./CameraPreview.module.css";

const CAPTURE_LIMIT = 7200;

type Round =
  | { kind: "opening" }
  | { kind: "practicing"; source: CameraIntentSource; muted: boolean }
  | { kind: "done"; result: MirrorFeedback | null }
  | { kind: "error"; message: string };

interface Props {
  bpm: number;
  hands: Lesson["hands"];
  assessBeats: boolean;
  onClose: () => void;
  getContext: () => AudioContext;
  onReview: () => void;
}

/** Mounted by an explicit click. Samples stay in memory until the round ends. */
export const LessonMirror = memo(function LessonMirror({ bpm, hands, assessBeats, onClose, getContext, onReview }: Props) {
  const [round, setRound] = useState<Round>({ kind: "opening" });
  const [attempt, setAttempt] = useState(0);
  const [beats, setBeats] = useState(0);
  const capture = useRef<PracticeVideo>();
  const [recording, setRecording] = useState(false);
  const finishRef = useRef<() => void>();
  useEffect(() => {
    const camera = new CameraIntentSource({ teachingHands: hands });
    const events = new AbortController();
    const { signal } = events;
    const take = assessBeats ? new MirrorTake() : null;
    let muted = false;
    const stop = () => {
      if (signal.aborted) return;
      finishRef.current = undefined;
      events.abort();
      capture.current?.cancel();
      capture.current = undefined;
      camera.stop();
    };
    const finish = () => {
      if (signal.aborted) return;
      capture.current?.finish();
      capture.current = undefined;
      setRecording(false);
      const result = take?.finish() ?? null;
      stop();
      setRound({ kind: "done", result });
    };
    const close = () => {
      stop();
      onClose();
    };
    const disconnect = (message: string) => {
      if (signal.aborted) return;
      const result = take?.finish() ?? null;
      stop();
      setRecording(false);
      setRound(result ? { kind: "done", result } : { kind: "error", message });
    };
    document.addEventListener("visibilitychange", () => { if (document.hidden) close(); }, { signal });
    window.addEventListener("pagehide", close, { signal });

    if (take) camera.onSample(sample => {
      const frame = camera.lastFrame;
      if (muted || !sample.beat || !frame || signal.aborted) return;
      const hand = frame.right ? "right" : "left";
      const previous = take.beats;
      take.push({ t: sample.t, hand, point: sample.beat, ictusAt: sample.ictusAt });
      if (take.beats !== previous) setBeats(take.beats);
      if (take.length === CAPTURE_LIMIT) finish();
    });
    camera.start().then(() => {
      if (signal.aborted) return;
      // 对镜只预览左右手，沿用本机已有的方向。正式跟练仍会独立校准。
      camera.skipCalibration();
      const video = camera.tracker.videoElement;
      const stream = video?.srcObject;
      const track = stream instanceof MediaStream ? stream.getVideoTracks()[0] : null;
      const lost = () => disconnect("摄像头已断开，请重新连接后再练一次。");
      if (!video || !track || track.readyState === "ended") return lost();
      const updateMute = () => {
        muted = track.muted;
        if (muted) capture.current?.pause();
        else capture.current?.resume();
        setRound({ kind: "practicing", source: camera, muted });
      };
      track.addEventListener("ended", lost, { signal });
      video.addEventListener("error", lost, { signal });
      track.addEventListener("mute", updateMute, { signal });
      track.addEventListener("unmute", updateMute, { signal });
      finishRef.current = finish;
      updateMute();
    }).catch(e => disconnect(e instanceof Error ? e.message : "无法开启摄像头。"));
    return stop;
  }, [attempt, hands, assessBeats, onClose]);

  // Free mirror sessions have no score clock. Bound only the optional clip.
  useEffect(() => {
    if (!recording) return;
    const timer = window.setTimeout(() => {
      capture.current?.finish();
      capture.current = undefined;
      setRecording(false);
    }, 120_000);
    return () => window.clearTimeout(timer);
  }, [recording]);

  const source = round.kind === "practicing" ? round.source : null;
  useEffect(() => { source?.setBaseBpm(bpm); }, [source, bpm]);
  const result = round.kind === "done" ? round.result : null;
  if (round.kind === "opening" || round.kind === "practicing") {
    return (
      <>
        <CameraPreview source={source} swapHands={false} height="100%" quiet showPosture placeholder="正在开启摄像头…" />
        <div className={styles.mirrorActions}>
          <span role={round.kind === "practicing" && round.muted ? "status" : undefined}>
            {round.kind === "practicing" && round.muted ? "摄像头画面已暂停"
              : !assessBeats ? (hands === "both" ? "双手配合" : hands === "left" ? "左手单练" : "右手打拍") + " · 对照示范，不计分"
              : beats < MIRROR_MIN_BEATS ? `连续打拍 · ${beats} / ${MIRROR_MIN_BEATS} 拍` : `已记录 ${beats} 拍`}
          </span>
          {typeof MediaRecorder !== "undefined" && !recording && <button type="button"
            disabled={!source || (round.kind === "practicing" && round.muted)}
            onClick={() => {
              const stream = source?.tracker.videoElement?.srcObject;
              if (!(stream instanceof MediaStream)) return;
              let context: AudioContext | undefined;
              try {
                context = getContext();
                if (context.state === "suspended") void context.resume().catch(() => {});
              } catch { /* The recorder can still capture video. */ }
              capture.current = beginPracticeVideo("对镜练习", stream.getVideoTracks()[0], {
                manual: true, context, calibrationMs: getLatencyMs(),
              });
              setRecording(true);
            }}>本地录像 · 最长 2 分钟</button>}
          <PracticeReplay active={recording} manual onReview={onReview} />
          {!assessBeats && recording && <button type="button" onClick={() => finishRef.current?.()}>结束练习</button>}
          {assessBeats && <button type="button" disabled={!source} onClick={() => finishRef.current?.()}>结束并评分</button>}
        </div>
      </>
    );
  }
  return (
    <>
      {result ? (
        <PracticeFeedback total={result.total} measures={result.measures} evidence={`评估了 ${result.beats} 个拍点`} />
      ) : (
        <div className={styles.mirrorMessage} role="status">
          <h3>{round.kind === "error" ? "摄像头不可用" : assessBeats ? "本轮未计分" : "练习结束"}</h3>
          <p>{round.kind === "error" ? round.message : assessBeats ? `请让手保持入镜，连续打至少 ${MIRROR_MIN_BEATS} 拍再结束。` : "对照示范，检查双手的位置和动作幅度。"}</p>
        </div>
      )}
      <div className={styles.mirrorActions}>
        <PracticeReplay active={false} manual onReview={onReview} />
        <button type="button" onClick={() => {
          setRound({ kind: "opening" });
          setBeats(0);
          setAttempt(n => n + 1);
        }}>{round.kind === "error" ? "重新开启摄像头" : "再练一轮"}</button>
      </div>
    </>
  );
});
