import { useEffect, useState } from "react";
import { CameraIntentSource } from "../../lib/camera/cameraIntentSource";
import { CameraPreview } from "./CameraPreview";

/** Mounted by an explicit click only. Never run alongside the scored recorder. */
export function LessonMirror({ bpm, onClose }: { bpm: number; onClose: () => void }) {
  const [source, setSource] = useState<CameraIntentSource | null>(null);
  const [status, setStatus] = useState("正在开启摄像头…");
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const camera = new CameraIntentSource();
    const events = new AbortController();
    const { signal } = events;
    const stop = () => {
      if (signal.aborted) return;
      events.abort();
      camera.stop();
    };
    const close = () => { if (!signal.aborted) { stop(); onClose(); } };
    const disconnect = (message: string) => {
      if (signal.aborted) return;
      stop();
      setSource(null);
      setStatus(message);
      setFailed(true);
    };
    setStatus("正在开启摄像头…");
    setFailed(false);
    document.addEventListener("visibilitychange", () => { if (document.hidden) close(); }, { signal });
    window.addEventListener("pagehide", close, { signal });
    camera.start().then(() => {
      if (signal.aborted) return;
      const video = camera.tracker.videoElement;
      const stream = video?.srcObject;
      const track = stream instanceof MediaStream ? stream.getVideoTracks()[0] : null;
      const lost = () => disconnect("摄像头已断开，请重新连接。");
      if (!video || !track || track.readyState === "ended") return lost();
      track.addEventListener("ended", lost, { signal });
      video.addEventListener("error", lost, { signal });
      track.addEventListener("mute", () => setStatus("画面暂停，等待摄像头恢复。"), { signal });
      track.addEventListener("unmute", () => setStatus(""), { signal });
      setStatus(track.muted ? "画面暂停，等待摄像头恢复。" : "");
      setSource(camera);
    }).catch(e => disconnect(e instanceof Error ? e.message : "无法开启摄像头。"));
    return stop;
  }, [attempt, onClose]);
  useEffect(() => { source?.setBaseBpm(bpm); }, [source, bpm]);
  return (
    <>
      <CameraPreview source={source} swapHands={false} height="100%" placeholder={status} />
      {source && status && <p role="status">{status}</p>}
      {failed && <button type="button" onClick={() => setAttempt(n => n + 1)}>重新开启摄像头</button>}
    </>
  );
}
