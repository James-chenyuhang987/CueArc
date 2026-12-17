import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { HandTracker, STALE_FRAME_MS, type HandFrame } from "../../lib/camera/handTracker";
import { calibratedFrame, PREVIEW_HOLD_MS } from "../../lib/camera/teachingHands";
import { isInRegion, visibleHands, type RecognitionRegion } from "../../lib/camera/recognitionRegion";
import { OrchestraScene } from "../../components/OrchestraScene/OrchestraScene";
import { MeteorTrail, type TrailHandle } from "../../components/MeteorTrail/MeteorTrail";
import { poseLabel, type HandPosture } from "../../lib/camera/handPosture";
import type { MusicBar } from "../../lib/gestureMusic/music";
import { GestureRecognizer, type GestureMatch } from "../../lib/gestureMusic/recognition";
import { HAND_GAP_MS, PlayingHandTracker } from "../../lib/gestureMusic/playingHand";
import { GUIDE_HEIGHT as PLOT_HEIGHT, GUIDE_SIZE, guideAnchor, guideProjection } from "../../lib/gestureMusic/guideLayout";
import { PATTERNS, patternPointAt, samplePattern, type Point } from "../../lib/teaching/patterns";
import { LESSON_PATTERNS } from "../../lib/teaching/wristPatterns";
import styles from "./GestureSurface.module.css";

type GestureMeter = 2 | 3 | 4;
interface Props {
  meter: GestureMeter;
  guided: boolean;
  region: RecognitionRegion;
  cue?: number;
  enabled: boolean;
  onGesture: (bar: MusicBar, match: GestureMatch) => void;
  onMiss: () => void;
  onActivate: () => void;
  onCameraChange: (active: boolean) => void;
  resetKey: number;
}

const DEFAULT_RATIO = 4 / 3;
const DEMO_BEAT_MS = 620;
const POINTS_PER_BEAT = 32;

export function GestureSurface({ meter, guided, region, cue, enabled, onGesture, onMiss, onActivate, onCameraChange, resetKey }: Props) {
  const [cameraStatus, setCameraStatus] = useState<"off" | "opening" | "on" | "muted">("off");
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const [videoRatio, setRatio] = useState(DEFAULT_RATIO);
  const ratio = guided ? videoRatio : 16 / 9;
  const frame = useRef<HTMLDivElement>(null);
  const [plotRatio, setPlotRatio] = useState(ratio);
  useEffect(() => {
    if (!frame.current) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width && height) setPlotRatio(width / height);
    });
    observer.observe(frame.current);
    return () => observer.disconnect();
  }, []);
  const [tracking, setTracking] = useState<"waiting" | "following" | "recovering" | "outside">("waiting");
  const [message, setMessage] = useState("");
  const [harmony, setHarmony] = useState(false);
  const [demoPaused, setDemoPaused] = useState(false);
  const [guideSize, setGuideSize] = useState(GUIDE_SIZE.default);
  const [anchor, setAnchor] = useState<Point | null>(null);
  const handPosition = useRef<Point | null>(null);
  const videoMount = useRef<HTMLDivElement>(null);
  const tracker = useRef<HandTracker | null>(null);
  const pointer = useRef<number | null>(null);
  const matchedInStroke = useRef(false);
  const harmonyRef = useRef(false);
  const leftLow = useRef<{ y: number; t: number } | null>(null);
  const lastHandAt = useRef<number | null>(null);
  const lastFrameAt = useRef<number | null>(null);
  const beatSide = useRef<"left" | "right" | null>(null);
  const trail = useRef<TrailHandle>(null);
  const [posture, setPosture] = useState<HandPosture>();
  const leftElement = useRef<SVGGElement>(null);
  const demoElement = useRef<SVGCircleElement>(null);
  const demoElapsed = useRef(0);
  const current = useRef({ enabled, region, ratio: videoRatio, plotRatio, cameraStatus, onGesture, onMiss, onActivate });
  current.current = { enabled, region, ratio: videoRatio, plotRatio, cameraStatus, onGesture, onMiss, onActivate };
  const playingHand = useMemo(() => new PlayingHandTracker(), []);
  const pointerRecognizer = useMemo(() => new GestureRecognizer(() => current.current.onMiss()), []);
  const cameraRecognizer = useMemo(() => new GestureRecognizer(() => {
    if (tracker.current && current.current.enabled) current.current.onMiss();
  }, "camera"), []);

  const width = PLOT_HEIGHT * plotRatio;
  const cameraOn = cameraStatus === "on" || cameraStatus === "muted";
  useLayoutEffect(() => {
    if (!cameraOn) return;
    onCameraChange(true);
    return () => onCameraChange(false);
  }, [cameraOn, onCameraChange]);
  const cameraGuide = guided && cameraOn;
  const pattern = cameraGuide ? LESSON_PATTERNS[meter] : PATTERNS[meter];
  const project = useMemo(() => guideProjection(pattern, width, region,
    cameraGuide ? { size: guideSize, anchor } : undefined), [pattern, width, region, cameraGuide, guideSize, anchor]);
  const path = useMemo(() => samplePattern(pattern, POINTS_PER_BEAT).map((p, i) => {
    const { x, y } = project(p);
    return (i ? "L" : "M") + x.toFixed(2) + " " + y.toFixed(2);
  }).join(" "), [pattern, project]);

  function setNextHarmony(next: boolean) {
    harmonyRef.current = next;
    setHarmony(next);
  }

  function clearTrace() {
    handPosition.current = null;
    trail.current?.clear();
    setPosture(undefined);
    leftElement.current?.setAttribute("visibility", "hidden");
  }

  function resetStroke() {
    beatSide.current = null;
    playingHand.reset();
    cameraRecognizer.reset();
    pointerRecognizer.reset();
    pointer.current = null;
    matchedInStroke.current = false;
    lastHandAt.current = null;
    lastFrameAt.current = null;
    setTracking("waiting");
    leftLow.current = null;
    clearTrace();
  }

  function closeCamera() {
    const active = tracker.current;
    tracker.current = null;
    active?.stop();
    setVideo(null);
    setCameraStatus("off");
    resetStroke();
    setNextHarmony(false);
  }

  useEffect(() => {
    resetStroke();
    setNextHarmony(false);
    demoElapsed.current = 0;
    setMessage("");
  }, [meter, guided, region, resetKey]);

  useEffect(() => {
    if (!enabled) closeCamera();
  }, [enabled]);

  useEffect(() => {
    if (cameraStatus !== "on") return;
    const check = window.setInterval(() => {
      if (lastFrameAt.current === null || performance.now() - lastFrameAt.current <= STALE_FRAME_MS) return;
      resetStroke();
      setNextHarmony(false);
    }, 80);
    return () => window.clearInterval(check);
  }, [cameraStatus]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden) closeCamera();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", closeCamera);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", closeCamera);
      const active = tracker.current;
      tracker.current = null;
      active?.stop();
    };
  }, []);

  useEffect(() => {
    const host = videoMount.current;
    if (!video || !host) {
      setRatio(DEFAULT_RATIO);
      return;
    }
    const stream = video.srcObject instanceof MediaStream ? video.srcObject : null;
    const track = stream?.getVideoTracks()[0];
    const onDisconnect = () => {
      // A late event from a previously closed stream must not stop a newer session.
      if (tracker.current?.videoElement !== video) return;
      closeCamera();
      setMessage("摄像头已断开。可继续描画，或重新开启摄像头。");
    };
    const onMuteChange = () => {
      if (tracker.current?.videoElement !== video || !track) return;
      setCameraStatus(track.muted ? "muted" : "on");
      if (track.muted) {
        resetStroke();
        setNextHarmony(false);
      }
    };
    const resize = () => {
      if (!video.videoWidth || !video.videoHeight) return;
      const next = video.videoWidth / video.videoHeight;
      if (current.current.ratio !== next) {
        resetStroke();
        setNextHarmony(false);
        setRatio(next);
      }
    };
    if (!track || track.readyState === "ended") {
      onDisconnect();
      return;
    }
    track.addEventListener("ended", onDisconnect);
    track.addEventListener("mute", onMuteChange);
    track.addEventListener("unmute", onMuteChange);
    video.addEventListener("error", onDisconnect);
    video.className = styles.video;
    host.appendChild(video);
    video.addEventListener("resize", resize);
    onMuteChange();
    resize();
    return () => {
      track.removeEventListener("ended", onDisconnect);
      track.removeEventListener("mute", onMuteChange);
      track.removeEventListener("unmute", onMuteChange);
      video.removeEventListener("error", onDisconnect);
      video.removeEventListener("resize", resize);
      video.remove();
    };
  }, [video]);

  useEffect(() => {
    const dot = demoElement.current;
    if (!dot) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let raf = 0;
    let previous: number | null = null;
    const positionDot = () => {
      const p = project(patternPointAt(pattern, demoElapsed.current / DEMO_BEAT_MS));
      dot.setAttribute("cx", String(p.x));
      dot.setAttribute("cy", String(p.y));
    };
    const draw = (now: number) => {
      if (previous !== null) demoElapsed.current += Math.min(100, now - previous);
      previous = now;
      positionDot();
      raf = requestAnimationFrame(draw);
    };
    const update = () => {
      cancelAnimationFrame(raf);
      previous = null;
      positionDot();
      if (!reduced.matches && !demoPaused && enabled) {
        raf = requestAnimationFrame(draw);
      }
    };
    reduced.addEventListener("change", update);
    update();
    return () => {
      cancelAnimationFrame(raf);
      reduced.removeEventListener("change", update);
    };
  }, [pattern, project, enabled, demoPaused, guided, resetKey]);

  function accept(match: GestureMatch) {
    matchedInStroke.current = true;
    const withHarmony = harmonyRef.current;
    setNextHarmony(false);
    current.current.onGesture({ meter: match.meter, bpm: match.bpm, amplitude: match.intensity, harmony: withHarmony }, match);
  }

  // 输入与视频同坐标。等比例归一化，宽屏下的圆仍然是圆。
  function feed(p: Point, t: number, recognizer: GestureRecognizer, posture?: HandPosture) {
    const r = recognizer === pointerRecognizer ? current.current.plotRatio : current.current.ratio;
    const scale = Math.max(1, r);
    trail.current?.move({ ...p, t: performance.now() });
    if (recognizer === cameraRecognizer) setPosture(posture);
    const result = recognizer.add({ x: p.x * r / scale, y: (1 - p.y) / scale }, t, posture);
    if (result) accept(result);
  }

  function cameraFrame(raw: HandFrame) {
    if (!current.current.enabled || current.current.cameraStatus !== "on" || performance.now() - raw.t > STALE_FRAME_MS) return;
    const frame = visibleHands(raw, current.current.region);
    const side = beatSide.current;
    const outside = !!(raw.left || raw.right) && !frame.left && !frame.right;
    if (side && (outside || (raw[side] && !frame[side]))) {
      resetStroke();
      setNextHarmony(false);
    }
    lastFrameAt.current = raw.t;
    if (outside) {
      clearTrace();
      setTracking("outside");
      return;
    }
    if (side && harmonyRef.current) {
      const other = side === "right" ? "left" : "right";
      if (raw[other] && !frame[other]) setNextHarmony(false);
    }
    const { beat, harmony: left, restart } = playingHand.update(frame);
    if (restart) {
      cameraRecognizer.reset();
      clearTrace();
      leftLow.current = null;
      lastHandAt.current = null;
      setNextHarmony(false);
    }
    leftElement.current?.setAttribute("visibility", left ? "visible" : "hidden");
    if (left) {
      const x = (1 - left.x) * PLOT_HEIGHT * current.current.plotRatio;
      leftElement.current?.setAttribute("transform", `translate(${x} ${left.y * PLOT_HEIGHT})`);
    }
    const base = leftLow.current;
    if (!left || !beat) leftLow.current = null;
    else if (!base || frame.t - base.t > 950 || left.y >= base.y) leftLow.current = { y: left.y, t: frame.t };
    else if (base.y - left.y > .09) {
      setNextHarmony(true);
      leftLow.current = { y: left.y, t: frame.t };
    }
    if (beat) {
      beatSide.current = beat === frame.right ? "right" : "left";
      setTracking("following");
      lastHandAt.current = frame.t;
      handPosition.current = { x: 1 - beat.x, y: beat.y };
      feed(handPosition.current, frame.t, cameraRecognizer, beat.posture);
    } else {
      // Let the existing trail fade through a short dropout. No samples are
      // added to either the trail or the phrase recognizer until the hand returns.
      const gap = lastHandAt.current === null ? Infinity : frame.t - lastHandAt.current;
      if (gap <= PREVIEW_HOLD_MS) return;
      clearTrace();
      setTracking(gap <= HAND_GAP_MS ? "recovering" : "waiting");
    }
  }

  async function openCamera() {
    if (!current.current.enabled || tracker.current) return;
    current.current.onActivate();
    resetStroke();
    setNextHarmony(false);
    setMessage("");
    const active = new HandTracker({ minHandDetectionConfidence: 0.4, minHandPresenceConfidence: 0.45 });
    tracker.current = active;
    setCameraStatus("opening");
    active.onFrame((frame) => {
      if (tracker.current === active) cameraFrame(calibratedFrame(frame, active.deviceId));
    });
    try {
      await active.start();
      if (tracker.current !== active) return;
      setVideo(active.videoElement);
      setCameraStatus("on");
    } catch (error) {
      if (tracker.current !== active) return;
      closeCamera();
      setMessage((error instanceof Error ? error.message : "摄像头打开失败。") + " 也可以按住画板描画。");
    }
  }

  function pointEvent(event: PointerEvent<SVGSVGElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width;
    const y = (event.clientY - rect.top) / rect.height;
    if (x < 0 || x > 1 || y < 0 || y > 1 || !rect.width || !rect.height) {
      // 捕获指针后，移出画板也会继续收到事件；看不见的这一笔不能录入作品。
      resetStroke();
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
      setMessage("已移出画板。请在画面内重新起拍。");
      return false;
    }
    if (!isInRegion(x, region)) {
      resetStroke();
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
      setMessage("已越过中线。请在亮起的半屏重新画拍。");
      return false;
    }
    feed({ x, y }, event.timeStamp, pointerRecognizer);
    return true;
  }

  function startPointer(event: PointerEvent<SVGSVGElement>) {
    if (enabled && cameraGuide && event.button === 0) {
      const rect = event.currentTarget.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const x = (event.clientX - rect.left) / rect.width;
      if (isInRegion(x, region)) setAnchor(guideAnchor({ x, y: (event.clientY - rect.top) / rect.height }, region));
      return;
    }
    if (!enabled || cameraStatus !== "off" || pointer.current !== null || event.button !== 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (!isInRegion((event.clientX - rect.left) / rect.width, region)) {
      setMessage("请在亮起的半屏画拍。");
      return;
    }
    current.current.onActivate();
    setMessage("");
    resetStroke();
    pointer.current = event.pointerId;
    event.currentTarget.setPointerCapture(event.pointerId);
    pointEvent(event);
  }

  function finishPointer(event: PointerEvent<SVGSVGElement>) {
    if (pointer.current !== event.pointerId) return;
    if (!pointEvent(event)) return;
    const result = pointerRecognizer.finish(!matchedInStroke.current);
    if (result) accept(result);
    pointer.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  }

  const canDraw = enabled && cameraStatus === "off";
  const beatOrder = pattern.ictus.map((_, i) => i + 1).concat(1).join(" → ");
  const origin = project(pattern.ictus[0]);
  return (
    <section className={styles.surface} aria-label="指挥动作输入">
      <div className={styles.toolbar}>
        <div className={styles.caption}>
          <span className={styles.statusDot} data-active={cameraOn && tracking === "following"} aria-hidden="true" />
          {cameraStatus === "opening" ? "正在开启摄像头…" : cameraStatus === "muted" ? "摄像头画面已暂停"
            : cameraOn ? { following: posture ? "已跟踪 · " + poseLabel(posture) : "已跟踪打拍手", recovering: "请把手移回画面", waiting: "请让一只手入镜", outside: "请移到亮起的半屏" }[tracking] : canDraw ? "手动画拍" : "画板已暂停"}
        </div>
        <button type="button" className={styles.cameraButton} disabled={!enabled && cameraStatus === "off"}
          onClick={cameraStatus === "off" ? openCamera : closeCamera}>
          {cameraOn ? "关闭摄像头" : cameraStatus === "opening" ? "取消开启" : "开启摄像头"}
        </button>
      </div>
      <div className={styles.stage} data-camera={cameraOn || undefined} data-orchestra={!guided || undefined}>
        <div ref={frame} className={styles.frame} style={{ "--frame-ratio": ratio, "--video-ratio": videoRatio } as CSSProperties}>
          {!guided && <OrchestraScene region={region} cue={cue} />}
          <div ref={videoMount} className={styles.videoMount} />
          <svg viewBox={`0 0 ${width} ${PLOT_HEIGHT}`} role="img" aria-label="手势描绘板"
            className={styles.plot} data-draw={canDraw || undefined} data-position={cameraGuide || undefined}
            aria-description={cameraGuide ? "点击画面移动第一拍" : undefined}
            onPointerDown={startPointer} onPointerMove={(e) => { if (pointer.current === e.pointerId) pointEvent(e); }}
            onPointerUp={finishPointer}
            onPointerCancel={(e) => { if (pointer.current === e.pointerId) resetStroke(); }}
            onLostPointerCapture={(e) => { if (pointer.current === e.pointerId) resetStroke(); }}>
            {guided && <>
              <path d={path} data-gesture-pattern={meter} className={styles.pattern} />
              {pattern.ictus.map((p, i) => {
                const at = project(p);
                const last = i === meter - 1;
                return <g key={i}>
                  <circle cx={at.x} cy={at.y} r={cameraGuide ? i === 0 ? 4.5 : 3 : i === 0 ? 6.5 : 4} className={styles.waypoint} />
                  {cameraGuide ? (
                    <text x={at.x + (meter === 2 ? (i ? 3 : -3) : i && !last ? (p.x < .5 ? -11 : 11) : 0)}
                      y={at.y + (i === 0 || meter === 2 ? 19 : last ? -9 : 5)} textAnchor="middle"
                      className={styles.beatLabel}>{i + 1}</text>
                  ) : (
                    <text x={at.x + (p.x > .75 ? 11 : -11)} y={at.y + (i === 0 ? 15 : 4)}
                      textAnchor={p.x > .75 ? "start" : "end"} className={styles.beatLabel}>{i + 1}</text>
                  )}
                </g>;
              })}
              <circle ref={demoElement} cx={origin.x} cy={origin.y} r="4" className={styles.demoDot} />
            </>}
            <g ref={leftElement} visibility="hidden" aria-hidden="true">
              <circle r="4" className={styles.harmonyHand} />
              <text x="7" y="4" className={styles.beatLabel}>和声</text>
            </g>
          </svg>
          <MeteorTrail ref={trail} />
        </div>
      </div>
      {enabled && cameraGuide && <div className={styles.adjust} role="group" aria-label="摄像头引导">
        <label>挥拍幅度
          <input type="range" min={GUIDE_SIZE.min} max={GUIDE_SIZE.max} value={guideSize}
            aria-valuetext={`画面高度的 ${guideSize}%`} onChange={e => setGuideSize(Number(e.currentTarget.value))} />
          <output>{guideSize}%</output>
        </label>
        <button type="button" disabled={tracking !== "following"} onClick={() => {
          if (handPosition.current) setAnchor(guideAnchor(handPosition.current, region));
        }}>起点对准手</button>
        <button type="button" onClick={() => { setAnchor(null); setGuideSize(GUIDE_SIZE.default); }}>复位</button>
      </div>}
      {enabled && <div className={styles.under}>
        <p>{cameraStatus === "opening" ? "请在浏览器中允许使用摄像头。"
          : cameraStatus === "muted" ? "恢复画面后继续挥拍，或关闭摄像头在画板上描画。"
          : !guided ? cameraOn ? "挥完一小节回到起点，另一只手轻抬可加和声。" : "按住舞台画一圈拍型，回到起点松开。"
          : cameraOn && meter === 2 ? "向右摆，向左回。每次经过中央轻点一拍。"
          : cameraOn ? `胸前轻挥 ${beatOrder}，回到起点稍停。点画面可移动起点。`
          : `按住起点，沿 ${beatOrder} 描画，回到起点后松开。`}</p>
        {guided && <button type="button" className={styles.pause} aria-pressed={demoPaused} onClick={() => setDemoPaused(!demoPaused)}>
          {demoPaused ? "播放示范" : "暂停示范"}
        </button>}
      </div>}
      {canDraw && <label className={styles.harmony}><input type="checkbox" checked={harmony}
        onChange={(e) => setNextHarmony(e.target.checked)} /> 下一小节加和声</label>}
      {cameraOn && harmony && <span className={styles.harmony}>下一小节将加入和声</span>}
      {enabled && message && <p className={styles.error} role="status">{message}</p>}
    </section>
  );
}
