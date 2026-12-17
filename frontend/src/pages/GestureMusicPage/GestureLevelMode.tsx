import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { MeteorTrail, type TrailHandle } from "../../components/MeteorTrail/MeteorTrail";
import { poseLabel } from "../../lib/camera/handPosture";
import { HandTracker, STALE_FRAME_MS, type HandPoint } from "../../lib/camera/handTracker";
import { TeachingHandTracker } from "../../lib/camera/teachingHands";
import { useAppStore } from "../../state/store";
import { readLatencyMs } from "../../lib/teaching/latency";
import {
  cameraFrameTime, createLevel, HAND_LABEL, JUDGMENT_GRACE_BEATS, levelActionAt, levelBarAt,
  LEVELS, LEVEL_MAX_FRAME_AGE_MS, musicEndBeat,
  type ConductingLevel, type GameMeter, type LevelAction, type LevelMode,
} from "../../lib/gestureMusic/levelChart";
import { LevelAudio } from "../../lib/gestureMusic/levelAudio";
import { GAME_POINTS, LevelJudgment, levelProgress, type LevelGrade, type LevelResults, type LevelUpdate } from "../../lib/gestureMusic/levelJudgment";
import { OrchestraScene } from "../../components/OrchestraScene/OrchestraScene";
import { Button } from "../../components/Button/Button";
import { LevelMotionDemo } from "./LevelMotionDemo";
import styles from "./GestureLevelMode.module.css";

type PlayState = "ready" | "starting" | "playing" | "paused" | "finished";
interface Run {
  tracker: HandTracker;
  roles: TeachingHandTracker;
  events: AbortController;
  track?: MediaStreamTrack;
  judge: LevelJudgment;
  level: ConductingLevel;
  accepting: number;
  paused: boolean;
  switching: boolean;
  result: LevelResults;
  buffer?: AudioBuffer;
}

const grades: Record<LevelGrade, string> = { standard: "精准", close: "跟上了", miss: "错过" };
type ScreenHalf = "left" | "right";
type HandPositions = Record<ScreenHalf, ScreenHalf | null>;
const NO_HANDS: HandPositions = { left: null, right: null };

function screenHalf(point: HandPoint | null): ScreenHalf | null {
  return point ? (point.x > 0.5 ? "left" : "right") : null;
}

const sideNames = { full: "全屏", left: "左半屏", right: "右半屏" } as const;

function CueSymbol({ action, meter }: { action: LevelAction; meter: GameMeter }) {
  switch (action.kind) {
    case "pattern": return String(meter) + " 拍";
    case "entrance": return "↘";
    case "crescendo":
    case "diminuendo":
      return <svg viewBox="0 0 24 12" width="23" height="12">
        <path d={action.kind === "crescendo" ? "M22 2 2 6l20 4" : "M2 2l20 4-20 4"}
          stroke="currentColor" strokeWidth="1.3" fill="none" />
      </svg>;
    case "cutoff": return "■";
  }
}

export function GestureLevelMode({ onExit }: { onExit: () => void }) {
  const navigate = useAppStore((state) => state.setActivePage);
  const page = useRef<HTMLElement>(null);
  const trail = useRef<TrailHandle>(null);
  const lastFrame = useRef(-Infinity);
  const [posture, setPosture] = useState({ left: "", right: "" });
  const videoMount = useRef<HTMLDivElement>(null);
  const runRef = useRef<Run | null>(null);
  const [audio] = useState(() => new LevelAudio());
  const [latency] = useState(readLatencyMs);
  const [mode, setMode] = useState<LevelMode>("rehearsal");
  const [meter, setMeter] = useState<GameMeter>(4);
  const [bpm, setBpm] = useState(84);
  const [state, setState] = useState<PlayState>("ready");
  const [previewId, setPreviewId] = useState("");
  const [animate, setAnimate] = useState(() => !window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [beat, setBeat] = useState(0);
  const [results, setResults] = useState<LevelResults>({});
  const [last, setLast] = useState<LevelUpdate | null>(null);
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const [hands, setHands] = useState(NO_HANDS);
  const [muted, setMuted] = useState(false);
  const [error, setError] = useState("");
  const level = useMemo(() => createLevel(mode, meter), [mode, meter]);
  const ready = state === "ready" || state === "finished";
  const preview = state === "ready";
  const steps = level.actions.filter((step, index, all) =>
    step.kind !== "pattern" || all.findIndex(other => other.kind === "pattern") === index);
  const active = preview
    ? steps.find((step) => step.id === previewId) ?? steps[0]
    : levelActionAt(level, beat);
  const endBeat = musicEndBeat(level);
  const inCue = !preview && beat >= active.from - 1 && beat <= active.at + JUDGMENT_GRACE_BEATS;
  const region = preview || inCue ? active.region : "full";
  const trackedHalf = hands[active.hand];
  const cameraPrompt = muted ? "摄像头画面已暂停" : !trackedHalf ? `请让${HAND_LABEL[active.hand]}入镜`
    : region !== "full" && region !== trackedHalf
      ? `请把${HAND_LABEL[active.hand]}移到${sideNames[region]}`
      : posture[active.hand] ? `${HAND_LABEL[active.hand]} · ${posture[active.hand]}` : `已识别${HAND_LABEL[active.hand]}`;
  const next = level.actions[level.actions.indexOf(active) + 1];
  const { hits, combo, bestCombo, points: score, stars } = levelProgress(level, results);
  const total = level.actions.length;
  function resetDisplay() {
    trail.current?.clear();
    lastFrame.current = -Infinity;
    setHands(NO_HANDS);
    setPosture({ left: "", right: "" });
  }

  function clearPresentation() {
    resetDisplay();
    setBeat(0);
    setResults({});
    setLast(null);
    setError("");
  }

  function stop() {
    const run = runRef.current;
    runRef.current = null;
    run?.events.abort();
    run?.tracker.stop();
    if (run?.buffer) audio.stop();
    else audio.close();
    setVideo(null);
    setMuted(false);
    resetDisplay();
  }

  function cancel() {
    stop();
    clearPresentation();
    setState("ready");
  }

  function chooseMode(next: typeof LEVELS[number]) {
    setMode(next.id);
    setBpm(next.bpm);
    setPreviewId("");
    clearPresentation();
    setState("ready");
  }

  function applyUpdates(run: Run, updates: LevelUpdate[]) {
    if (!updates.length) return;
    const next = { ...run.result };
    for (const update of updates) {
      const { action, grade } = update;
      next[action.id] = grade;
      if (grade !== "miss") {
        if (action.voice) audio.enter(action.voice);
        if (action.kind === "cutoff") audio.release();
        audio.hit();
      }
    }
    run.result = next;
    setResults(next);
    setLast(updates[updates.length - 1]);
  }

  function interruptPlayback(run: Run) {
    if (runRef.current !== run) return;
    if (!run.buffer) {
      cancel();
      setError("准备已中断，请重新开始关卡。");
    } else if (!run.paused && !run.switching) {
      void togglePause().catch(() => {
        if (runRef.current !== run) return;
        cancel();
        setError("无法暂停音乐，请重新开始关卡。");
      });
    }
  }

  async function start() {
    if (runRef.current) return;
    clearPresentation();
    const tracker = new HandTracker({ minHandDetectionConfidence: 0.4, minHandPresenceConfidence: 0.45 });
    const events = new AbortController();
    const { signal } = events;
    const run: Run = { tracker, events, judge: new LevelJudgment(level), roles: new TeachingHandTracker("both"), level, accepting: Infinity,
      paused: false, switching: false, result: {} };
    runRef.current = run;
    setState("starting");

    document.addEventListener("visibilitychange", () => {
      if (document.hidden) interruptPlayback(run);
    }, { signal });
    window.addEventListener("pagehide", cancel, { signal });

    tracker.onFrame((raw) => {
      if (runRef.current !== run || !run.buffer) return;
      const at = cameraFrameTime(raw.t, raw.capturedAt);
      if (at < run.accepting || run.paused || run.switching) return;
      const now = performance.now();
      if (now - at > STALE_FRAME_MS) return;
      const frame = run.roles.resolve(raw);
      const value = audio.beat(latency ?? 0, now - at);
      const display = run.roles.preview(frame, now);
      const left = screenHalf(display.left), right = screenHalf(display.right);
      lastFrame.current = now;
      setHands(old => old.left === left && old.right === right ? old : { left, right });
      const side = levelActionAt(run.level, value).hand;
      const hand = frame[side];
      if (hand) trail.current?.move({ x: 1 - hand.x, y: hand.y, t: now }, side);
      else if (!display[side]) trail.current?.clear();
      const leftPose = display.left?.posture ? poseLabel(display.left.posture) : "";
      const rightPose = display.right?.posture ? poseLabel(display.right.posture) : "";
      setPosture(old => old.left === leftPose && old.right === rightPose ? old : { left: leftPose, right: rightPose });
      const updates = run.judge.update(frame, value);
      const dynamics = run.judge.dynamics;
      if (dynamics) audio.dynamics(dynamics.kind, dynamics.progress);
      applyUpdates(run, updates);
    });

    try {
      const [buffer] = await Promise.all([audio.prepare(level), tracker.start()]);
      if (runRef.current !== run) return;
      const video = tracker.videoElement;
      const stream = video?.srcObject;
      const track = stream instanceof MediaStream ? stream.getVideoTracks()[0] : undefined;
      const disconnected = () => {
        if (runRef.current !== run) return;
        cancel();
        setError("摄像头已断开。请重新连接后开始关卡。");
      };
      if (!video || !track || track.readyState === "ended") {
        disconnected();
        return;
      }
      if (document.hidden) {
        interruptPlayback(run);
        return;
      }
      track.addEventListener("ended", disconnected, { signal });
      video.addEventListener("error", disconnected, { signal });
      const updateCamera = () => {
        setMuted(track.muted);
        if (track.muted) interruptPlayback(run);
      };
      track.addEventListener("mute", updateCamera, { signal });
      track.addEventListener("unmute", updateCamera, { signal });
      run.track = track;
      run.roles.useCamera(tracker.deviceId, "ready");
      run.buffer = buffer;
      audio.start(level, bpm, buffer);
      run.accepting = performance.now();
      setBeat(-level.meter);
      setVideo(video);
      setState("playing");
      updateCamera();
    } catch (problem) {
      if (runRef.current !== run) return;
      stop();
      setState("ready");
      setError(problem instanceof Error ? problem.message : "无法启动关卡，请检查摄像头和音频。");
    }
  }

  async function togglePause() {
    const run = runRef.current;
    if (!run || run.switching || (run.paused && (document.hidden || run.track?.muted))) return;
    run.switching = true;
    try {
      if (!run.paused) {
        run.accepting = Infinity;
        try {
          await audio.pause();
        } catch (error) {
          run.accepting = performance.now();
          throw error;
        }
        if (runRef.current !== run) return;
        run.paused = true;
        run.roles.reset("ready");
        run.judge.interrupt();
        resetDisplay();
        setBeat(audio.beat(latency ?? 0));
        setState("paused");
      } else {
        await audio.resume();
        if (runRef.current !== run) return;
        run.accepting = performance.now();
        run.paused = false;
        setState("playing");
      }
      setError("");
    } finally {
      run.switching = false;
    }
    if (document.hidden || run.track?.muted) interruptPlayback(run);
  }

  async function restart() {
    const run = runRef.current;
    if (!run?.buffer || run.switching || document.hidden || run.track?.muted) return;
    run.switching = true;
    try {
      await audio.resume();
      if (runRef.current !== run) return;
      run.accepting = Infinity;
      run.judge = new LevelJudgment(run.level);
      run.roles.reset("ready");
      run.result = {};
      clearPresentation();
      audio.start(run.level, bpm, run.buffer);
      run.accepting = performance.now();
      run.paused = false;
      setBeat(-run.level.meter);
      setState("playing");
    } finally {
      run.switching = false;
    }
    if (document.hidden || run.track?.muted) interruptPlayback(run);
  }

  useLayoutEffect(() => { page.current?.closest("main")?.scrollTo({ top: 0 }); }, []);

  useEffect(() => {
    if (state !== "playing") return;
    const timer = window.setInterval(() => {
      const run = runRef.current;
      if (!run || run.paused || run.switching) return;
      const value = audio.beat(latency ?? 0);
      if (Number.isFinite(lastFrame.current) && performance.now() - lastFrame.current > STALE_FRAME_MS) resetDisplay();
      setBeat(value);
      const grace = LEVEL_MAX_FRAME_AGE_MS * bpm / 60000;
      applyUpdates(run, run.judge.expire(value - grace));
      if (value >= run.level.totalBeats + grace) {
        applyUpdates(run, run.judge.expire(Infinity));
        stop();
        setState("finished");
      }
    }, 32);
    return () => window.clearInterval(timer);
  }, [audio, bpm, latency, state]);

  useEffect(() => {
    const host = videoMount.current;
    if (!host || !video) return;
    video.className = styles.cameraVideo;
    const resize = () => {
      if (video.videoWidth && video.videoHeight) host.style.aspectRatio = String(video.videoWidth / video.videoHeight);
    };
    video.addEventListener("resize", resize);
    host.prepend(video);
    resize();
    return () => {
      video.removeEventListener("resize", resize);
      video.remove();
    };
  }, [video]);

  useEffect(() => () => {
    runRef.current?.events.abort();
    runRef.current?.tracker.stop();
    runRef.current = null;
    audio.close();
  }, [audio]);

  return (
    <article ref={page} className={styles.page}>
      <header className={styles.header}>
        <h1>指挥关卡</h1>
        <button type="button" className={styles.link} onClick={onExit}>返回手势作曲</button>
      </header>

      {ready && <nav className={styles.levels} aria-label="选择关卡">
        {LEVELS.map((item, index) => (
          <button key={item.id} type="button" aria-pressed={mode === item.id} disabled={!ready}
            onClick={() => chooseMode(item)}>
            <b aria-hidden="true">0{index + 1}</b>
            <strong>{item.title}</strong><span>{item.description}</span>
          </button>
        ))}
      </nav>}

      <div className={styles.console}>
        <section className={styles.playArea} aria-label="指挥台">
          <div className={styles.stageHeader}>
            <div>
              <h2>{level.title}</h2>
              <p>{level.signature} <span>·</span> {bpm} BPM</p>
            </div>
            <span className={styles.stageStatus}>{state === "starting" ? "正在准备…" : state === "paused" ? "已暂停"
              : state === "finished" ? "已完成" : state === "playing" && beat < 0 ? `预备 · ${Math.min(level.meter, Math.ceil(-beat))}`
              : state === "playing" ? `第 ${levelBarAt(level, beat)} 小节` : "准备就绪"}</span>
          </div>

          <div className={styles.stage}>
            <OrchestraScene region={region} cue={hits} />
            <MeteorTrail ref={trail} />
            <div className={styles.camera} hidden={!video}>
              <div ref={videoMount} className={styles.cameraMount} data-region={region} aria-label="摄像头预览" />
              <p>{state === "paused" ? "识别暂停" : cameraPrompt}</p>
            </div>

            {last && state === "playing" && beat - last.action.at < 1.3 &&
              <div className={styles.hitStamp} key={last.action.id} data-grade={last.grade} aria-hidden="true">
                {grades[last.grade]}{last.grade !== "miss" && ` +${GAME_POINTS[last.grade]}`}
              </div>}
          </div>
          <div className={styles.stageFoot}>
            {preview ? <span className={styles.objective}>{total} 个动作 · 满分 {total * GAME_POINTS.standard}</span> : (
              <div className={styles.bar} aria-label="曲目进度" role="progressbar"
                aria-valuemin={0} aria-valuemax={endBeat} aria-valuenow={Math.max(0, Math.min(beat, endBeat))}>
                <span style={{ width: Math.max(0, Math.min(100, beat / endBeat * 100)) + "%" }} />
              </div>
            )}
            <div className={styles.beats} aria-label="当前拍位">
              {Array.from({ length: level.meter }, (_, index) => {
                const position = ((Math.floor(beat) % level.meter) + level.meter) % level.meter;
                return <span key={index} data-active={state === "playing" && position === index}>{index + 1}</span>;
              })}
            </div>
          </div>
          {state !== "finished" ? <div className={styles.demoCard}>
            <LevelMotionDemo key={`${mode}-${level.meter}-${active.id}-${preview}`} action={active} meter={level.meter} bpm={bpm}
              beat={beat} preview={preview} animate={preview ? animate : state === "playing"} />
            <div className={styles.demoText}>
              <div className={styles.demoHead}>
                <h3>{active.title}</h3>
                <span>{HAND_LABEL[active.hand]}{active.region !== "full" && " · " + sideNames[active.region]}</span>
              </div>
              <p>{(active.kind === "entrance" || active.kind === "cutoff") &&
                <strong className={styles.entryBeat}>第 {active.at % level.meter + 1} 拍 · </strong>}{active.hint}</p>
              {!preview && next && <small>接下来　{HAND_LABEL[next.hand]} · {next.title}</small>}
            </div>
          </div> : <div className={styles.outcome} role="status">
            <div>
              <strong>{["再试一次", "完成演奏", "合奏默契", "精彩演出"][stars]}</strong>
              <p>命中 {hits} / {total} · 最高连击 {bestCombo}</p>
            </div>
            <span aria-label={`${stars} 星`}>{"★".repeat(stars)}{"☆".repeat(3 - stars)}</span>
          </div>}
        </section>

        <aside className={styles.panel} aria-label="关卡设置与进度">
          <div className={styles.controls}>
            {ready && mode === "patterns" && <div className={styles.meters} role="group" aria-label="拍号">
              {([2, 3, 4] as const).map(value => <button key={value} type="button" aria-pressed={meter === value}
                disabled={!ready} onClick={() => { setMeter(value); setPreviewId(""); clearPresentation(); setState("ready"); }}>{value}/4</button>)}
            </div>}
            {ready && <label className={styles.speed}>
              <span>速度</span>
              <input type="range" min={60} max={144} step={1} value={bpm} disabled={!ready}
                aria-label="关卡速度" aria-valuetext={bpm + " BPM"} onChange={(event) => setBpm(Number(event.target.value))} />
              <output>{bpm} BPM</output>
            </label>}
            <div className={styles.buttons}>
              {ready
                ? <Button variant="primary" onClick={() => void start()}>{state === "finished" ? "再演奏一次" : "开始关卡"}</Button>
                : state === "starting"
                  ? <Button onClick={cancel}>取消</Button>
                  : <Button variant="primary" disabled={muted} onClick={() => void togglePause().catch(() => setError("音频状态切换失败，请重新开始。"))}>
                      {state === "paused" ? "继续" : "暂停"}
                    </Button>}
              {preview && <Button onClick={() => setAnimate(value => !value)}>{animate ? "暂停示范" : "播放示范"}</Button>}
              {(state === "playing" || state === "paused") && <Button disabled={muted} onClick={() => void restart().catch(() => setError("音乐无法重新播放。"))}>重新开始</Button>}
              {state === "finished" && <Button onClick={cancel}>回看动作</Button>}
            </div>
            {muted && <p className={styles.error} role="status">画面恢复后，点「继续」接着演奏。</p>}
            {error && <p className={styles.error} role="alert">{error}</p>}
          </div>

          {preview ? <div className={styles.rules}>
            <strong>动作预览</strong><span>精准 +{GAME_POINTS.standard}　跟上 +{GAME_POINTS.close}</span>
          </div> : <div className={styles.summary}>
            <div><span>得分</span><strong>{score}</strong></div>
            <div><span>命中</span><strong>{hits}/{total}</strong></div>
            <div><span>连击</span><strong>×{combo}</strong></div>
            <div role="status">{last ? last.action.title + " · " + grades[last.grade] : "听完预备拍再落手"}</div>
          </div>}

          <ol className={styles.steps} aria-label="关卡动作">
            {(preview ? steps : level.actions).map(action => {
              const grade = results[action.id];
              return <li key={action.id} data-current={active.id === action.id && state !== "finished"} data-grade={grade}>
                <button type="button" disabled={!preview} onClick={() => setPreviewId(action.id)}>
                  <span className={styles.symbol} aria-hidden="true"><CueSymbol action={action} meter={level.meter} /></span>
                  <span>{action.title}{!preview && action.kind === "pattern" && ` · 第 ${action.from / level.meter + 1} 小节`}</span>
                  <small>{grade ? grades[grade] : HAND_LABEL[action.hand]}</small>
                </button>
              </li>;
            })}
          </ol>
          {ready && <div className={styles.links}>
            <button type="button" className={styles.link} onClick={() => navigate("teach")}>教学与真人示范</button>
            <button type="button" className={styles.link} onClick={() => navigate("settings")}>
              {latency === null ? "校准延迟" : `补偿 ${latency > 0 ? "+" : ""}${latency} ms`}
            </button>
          </div>}
        </aside>
      </div>
    </article>
  );
}
