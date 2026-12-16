import { memo, useEffect, useRef, useState } from "react";
import { HandTracker, STALE_FRAME_MS } from "../../lib/camera/handTracker";
import { postureCaption } from "../../lib/camera/handPosture";
import styles from "./HandShapePractice.module.css";

interface Props {
  onClose: () => void;
  onFreeze: () => void;
}

/** A single-hand visual check. It doesn't feed the beat recorder or assign points. */
export const HandMirror = memo(function HandMirror({ onClose, onFreeze }: Props) {
  const holder = useRef<HTMLDivElement>(null);
  const still = useRef<HTMLCanvasElement>(null);
  const active = useRef<HandTracker | null>(null);
  const [state, setState] = useState<"opening" | "live" | "frozen" | "error">("opening");
  const [error, setError] = useState("");
  const [caption, setCaption] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const tracker = new HandTracker();
    const describe = postureCaption();
    const canvas = still.current;
    let video: HTMLVideoElement | null = null;
    let timer: ReturnType<typeof setInterval> | undefined;
    let last = -Infinity;
    active.current = tracker;
    function stop() {
      clearInterval(timer);
      if (tracker === active.current) active.current = null;
      tracker.stop();
      video?.remove();
    }
    function close() {
      if (canvas) canvas.width = canvas.height = 0;
      controller.abort();
      stop();
      onClose();
    }
    function fail(message: string) {
      if (signal.aborted || active.current !== tracker) return;
      stop();
      setError(message);
      setState("error");
    }
    document.addEventListener("visibilitychange", () => { if (document.hidden) close(); }, { signal });
    window.addEventListener("pagehide", close, { signal });
    tracker.onFrame(frame => {
      if (signal.aborted || active.current !== tracker) return;
      last = frame.t;
      const point = frame.left ?? frame.right;
      const pose = describe(point?.posture, frame.t);
      setCaption(!point ? "把手放在胸前" : frame.left && frame.right || frame.duplicate
        ? "只举起要观察的手" : pose ?? "对照示范观察指尖");
    });
    tracker.start().then(() => {
      if (signal.aborted || active.current !== tracker) return;
      video = tracker.videoElement;
      const track = (video?.srcObject as MediaStream | null)?.getVideoTracks()[0];
      if (!video || !track || track.readyState === "ended") return fail("没有可用的摄像头画面。");
      track.addEventListener("ended", () => fail("摄像头已断开。"), { signal });
      video.addEventListener("error", () => fail("摄像头画面已中断。"), { signal });
      holder.current?.appendChild(video);
      setState("live");
      timer = setInterval(() => {
        if (active.current !== tracker) clearInterval(timer);
        else if (performance.now() - last > STALE_FRAME_MS) setCaption("等待手部画面");
      }, 250);
    }).catch(e => fail(e instanceof Error ? e.message : "摄像头暂时不可用。"));
    return () => {
      controller.abort();
      stop();
      if (canvas) canvas.width = canvas.height = 0;
    };
  }, [attempt, onClose]);

  function freeze() {
    const tracker = active.current;
    const video = tracker?.videoElement;
    const canvas = still.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx || !video || !tracker || video.readyState < 2 || !video.videoWidth) return;
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    ctx.drawImage(video, 0, 0);
    onFreeze();
    active.current = null;
    tracker.stop();
    video.remove();
    setState("frozen");
  }
  function restart() {
    setState("opening");
    setCaption("");
    setAttempt(n => n + 1);
  }
  return <section className={styles.mirror} aria-label="手型对照">
    <header>
      <h2>手型对照</h2>
      <small>仅本机 · 不计分</small>
      <button type="button" onClick={onClose}>返回示范</button>
    </header>
    <div className={styles.camera} ref={holder}>
      <canvas hidden={state !== "frozen"} ref={still} aria-label="手型定格画面" />
      {state === "opening" && <p role="status">正在开启摄像头…</p>}
      {state === "error" && <p role="status">{error}</p>}
    </div>
    <footer>
      <span>{state === "frozen" ? "已定格 · 摄像头已关闭"
        : state === "live" ? caption || "把手放在胸前" : ""}</span>
      {state === "live" && <button type="button" onClick={freeze}>定格对照</button>}
      {state === "frozen" && <button type="button" onClick={restart}>重新对照</button>}
      {state === "error" && <button type="button" onClick={restart}>重试</button>}
    </footer>
  </section>;
});
