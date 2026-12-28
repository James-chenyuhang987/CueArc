import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { MeteorTrail, type TrailHandle } from "../../components/MeteorTrail/MeteorTrail";
import { beginPracticeVideo, type PracticeVideo } from "../../lib/camera/practiceVideo";
import { PracticeReplay } from "../../components/PracticeReplay/PracticeReplay";
import { poseLabel } from "../../lib/camera/handPosture";
import { HandTracker, STALE_FRAME_MS } from "../../lib/camera/handTracker";
import { TeachingHandTracker } from "../../lib/camera/teachingHands";
import { useAppStore } from "../../state/store";
import { gradeText } from "../../lib/conductJudge";
import { readLatencyMs } from "../../lib/teaching/latency";
import {
  cameraFrameTime, createLevel, HAND_LABEL, levelActionAt, levelBarAt,
  LEVELS, LEVEL_MAX_FRAME_AGE_MS, musicEndBeat,
  type ConductingLevel, type GameMeter, type LevelAction, type LevelMode,
} from "../../lib/gestureMusic/levelChart";
import { LevelAudio } from "../../lib/gestureMusic/levelAudio";
import { levelScoring, LevelJudgment, levelProgress, type LevelGrade, type LevelResults, type LevelUpdate } from "../../lib/gestureMusic/levelJudgment";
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
  capture?: PracticeVideo;
  judge: LevelJudgment;
  level: ConductingLevel;
  accepting: number;
  lastFrameAt: number | null;
  startBeat: number;
  retryFrom?: number;
  paused: boolean;
  switching: boolean;
  result: LevelResults;
  buffer?: AudioBuffer;
}

const grades: Record<LevelGrade, string> = { standard: gradeText.perfect, close: gradeText.hit, miss: gradeText.miss };
const NO_HANDS = { left: false, right: false };

function cueInstruction(action: LevelAction, beat: number) {
  if (beat < action.from) return `${Math.ceil(action.from - beat)} 拍后开始`;
  if (action.kind === "entrance" || action.kind === "cutoff") {
    if (beat < action.from + .5) return "轻提";
    return action.kind === "entrance" ? "落下" : "收住";
  }
  return `还剩 ${Math.max(1, Math.ceil(action.at - beat))} 拍`;
}

function CueSymbol({ action, meter }: { action: LevelAction; meter: GameMeter }) {
  switch (action.kind) {
    case "pattern": return String(meter) + " 拍";
    case "entrance": return "↑↓";
    case "crescendo":
    case "diminuendo":
      return <svg viewBox="0 0 24 12" width="23" height="12">
        <path d={action.kind === "crescendo" ? "M22 2 2 6l20 4" : "M2 2l20 4-20 4"}
          stroke="currentColor" strokeWidth="1.3" fill="none" />
      </svg>;
    case "cutoff": return "■";
  }
}

export function GestureLevelMode({ initialMeter, onExit }: { initialMeter: GameMeter; onExit: () => void }) {
  const navigate = useAppStore((state) => state.setActivePage);
  const page = useRef<HTMLElement>(null);
  const trail = useRef<TrailHandle>(null);
  const leftTrail = useRef<TrailHandle>(null);
  const list = useRef<HTMLOListElement>(null);
  const [corrected, setCorrected] = useState(false);
  const [rightOnly, setRightOnly] = useState(false);
  const [posture, setPosture] = useState({ left: "", right: "" });
  const videoMount = useRef<HTMLDivElement>(null);
  const runRef = useRef<Run | null>(null);
  const [audio] = useState(() => new LevelAudio());
  const [latency] = useState(readLatencyMs);
  const [mode, setMode] = useState<LevelMode>(LEVELS[0].id);
  const [meter, setMeter] = useState<GameMeter>(initialMeter);
  const [bpm, setBpm] = useState(LEVELS[0].bpm);
  const [state, setState] = useState<PlayState>("ready");
  const [previewId, setPreviewId] = useState("");
  const [animate, setAnimate] = useState(() => !window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [beat, setBeat] = useState(0);
  const [results, setResults] = useState<LevelResults>({});
  const [last, setLast] = useState<LevelUpdate | null>(null);
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const [hands, setHands] = useState(NO_HANDS);
  const [cameraStatus, setCameraStatus] = useState<"live" | "blocked" | "recovered">("live");
  const cameraBlocked = cameraStatus === "blocked";
  const [startBeat, setStartBeat] = useState(0);
  const [error, setError] = useState("");
  const level = useMemo(() => createLevel(mode, meter, rightOnly), [mode, meter, rightOnly]);
  const ready = state === "ready" || state === "finished";
  const preview = state === "ready";
  const steps = level.actions.filter((step, index, all) =>
    step.kind !== "pattern" || all.findIndex(other => other.kind === "pattern") === index);
  const position = Math.max(startBeat, beat);
  const active = preview
    ? steps.find((step) => step.id === previewId) ?? steps[0]
    : levelActionAt(level, position);
  const endBeat = musicEndBeat(level);
  const paired = mode === "concert" && active.hand === "left";
  const missing = !hands[active.hand] ? active.hand : paired && !hands.right ? "right" : null;
  const cameraPrompt = state === "starting" ? "正在等待识别画面…" : cameraBlocked ? "摄像头画面已暂停"
    : missing ? `请让${HAND_LABEL[missing]}入镜` : paired ? "已识别双手"
    : posture[active.hand] ? `${HAND_LABEL[active.hand]} · ${posture[active.hand]}` : `已识别${HAND_LABEL[active.hand]}`;
  const next = level.actions.find(action => action.kind !== "pattern" && action.at > active.at);
  const barCount = endBeat / level.meter;
  const stepNumber = (action: LevelAction) => levelBarAt(level, action.kind === "entrance" ? action.at : action.from);
  const pulse = paired && !preview ? level.actions.find(action => action.kind === "pattern" && position >= action.from && position < action.at) : undefined;
  const { hits, combo, bestCombo, points: score, stars } = levelProgress(level, results);
  const total = level.actions.length;
  const scoring = levelScoring(level);
  const maxScore = total * scoring.standard;
  function resetDisplay() {
    trail.current?.clear();
    leftTrail.current?.clear();
    setHands(NO_HANDS);
    setPosture({ left: "", right: "" });
  }

  function clearPresentation() {
    resetDisplay();
    setStartBeat(0);
    setBeat(0);
    setResults({});
    setCorrected(false);
    setLast(null);
    setError("");
  }

  function stop(completed = false) {
    const run = runRef.current;
    runRef.current = null;
    run?.events.abort();
    if (completed) run?.capture?.finish();
    else run?.capture?.cancel();
    run?.tracker.stop();
    if (run?.buffer) audio.stop();
    else audio.close();
    setVideo(null);
    setCameraStatus("live");
    resetDisplay();
  }

  function cancel() {
    stop();
    clearPresentation();
    setState("ready");
  }

  function chooseMode(next: typeof LEVELS[number]) {
    if (mode === next.id && preview) return;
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
        if (!run.level.recording || action.kind !== "pattern") audio.hit();
      }
    }
    run.result = next;
    setResults(next);
    setLast(updates.find(update => update.action.kind !== "pattern") ?? updates[updates.length - 1]);
  }

  function interruptPlayback(run: Run) {
    if (runRef.current !== run) return;
    if (!run.buffer || run.lastFrameAt === null) {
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

  // A silent camera can stay "live" without firing mute. Replay only the
  // unfinished bar, keeping grades and streaks earned before the interruption.
  function cameraStalled(run: Run) {
    if (run.paused || run.switching || run.lastFrameAt === null) return;
    // A four-beat crescendo may have begun before the current two-beat bar.
    const pending = run.level.actions.filter(action => !run.result[action.id]);
    if (!pending.length) return;
    const from = Math.min(...pending.map(action => action.from));
    run.retryFrom = Math.floor(from / run.level.meter) * run.level.meter;
    run.paused = true;
    run.capture?.pause();
    run.accepting = Infinity;
    audio.stop();
    resetDisplay();
    setCameraStatus("blocked");
    setState("paused");
  }

  function waitForCamera(run: Run, fromBeat: number) {
    run.startBeat = fromBeat;
    run.retryFrom = undefined;
    run.lastFrameAt = null;
    run.paused = false;
    run.accepting = performance.now();
    run.roles.reset("ready");
    run.judge.reset(run.result);
    setLast(null);
    setBeat(fromBeat - run.level.meter);
    setStartBeat(fromBeat);
    setCameraStatus("live");
    setState("starting");
  }

  async function start() {
    if (runRef.current) return;
    clearPresentation();
    const tracker = new HandTracker({ minHandDetectionConfidence: 0.4, minHandPresenceConfidence: 0.45 });
    const events = new AbortController();
    const { signal } = events;
    const run: Run = { tracker, events, judge: new LevelJudgment(level, bpm), roles: new TeachingHandTracker("both"), level, accepting: Infinity,
      lastFrameAt: null, startBeat: 0, paused: false, switching: false, result: {} };
    runRef.current = run;
    setState("starting");

    document.addEventListener("visibilitychange", () => {
      if (document.hidden) interruptPlayback(run);
    }, { signal });
    window.addEventListener("pagehide", cancel, { signal });

    tracker.onFrame((raw) => {
      if (runRef.current !== run || !run.buffer) return;
      const at = cameraFrameTime(raw.t, raw.capturedAt);
      const now = performance.now();
      if (run.track?.muted || now - at > STALE_FRAME_MS || document.hidden) return;
      if (run.lastFrameAt !== null && now - run.lastFrameAt > STALE_FRAME_MS) cameraStalled(run);
      if (run.paused) {
        run.lastFrameAt = now;
        setCameraStatus(run.retryFrom === undefined ? "live" : "recovered");
        return;
      }
      if (at < run.accepting || run.switching) return;
      if (run.lastFrameAt === null) {
        // Start the count-in only after MediaPipe has actually processed a
        // fresh frame. An empty frame is valid, a connected track alone isn't.
        try {
          audio.start(run.level, bpm, run.buffer, run.startBeat);
          if (run.capture) run.capture.resume();
          else run.capture = beginPracticeVideo(run.level.title, run.track, {
            context: audio.recordingContext, calibrationMs: latency ?? 0,
          });
          setCameraStatus("live");
        } catch {
          cancel();
          setError("音乐无法播放，请重新开始关卡。");
          return;
        }
        setState("playing");
      }
      run.lastFrameAt = now;
      const frame = run.roles.resolve(raw);
      const value = audio.beat(latency ?? 0, now - at);
      const display = run.roles.preview(frame, now);
      const left = !!display.left, right = !!display.right;
      setHands(old => old.left === left && old.right === right ? old : { left, right });
      const side = levelActionAt(run.level, Math.max(run.startBeat, value)).hand;
      const draw = (name: "left" | "right", target: TrailHandle | null, visible: boolean) => {
        const hand = frame[name];
        if (visible && hand) target?.move({ x: 1 - hand.x, y: hand.y, t: now }, name);
        else if (!visible || !display[name]) target?.clear();
      };
      draw("right", trail.current, side === "right" || run.level.id === "concert");
      draw("left", leftTrail.current, side === "left");
      const leftPose = display.left?.posture ? poseLabel(display.left.posture) : "";
      const rightPose = display.right?.posture ? poseLabel(display.right.posture) : "";
      setPosture(old => old.left === leftPose && old.right === rightPose ? old : { left: leftPose, right: rightPose });
      // Never expire a cue against a clock that has run ahead of the camera.
      const updates = run.judge.update(frame, value);
      updates.push(...run.judge.expire(value));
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
      track.addEventListener("mute", () => {
        cameraStalled(run);
        setCameraStatus("blocked");
      }, { signal });
      run.track = track;
      run.roles.useCamera(tracker.deviceId, "ready");
      run.buffer = buffer;
      setVideo(video);
      waitForCamera(run, 0);
    } catch (problem) {
      if (runRef.current !== run) return;
      stop();
      setState("ready");
      setError(problem instanceof Error ? problem.message : "无法启动关卡，请检查摄像头和音频。");
    }
  }

  async function togglePause() {
    const run = runRef.current;
    if (!run || run.switching) return;
    if (run.paused && (document.hidden || run.track?.muted || cameraBlocked)) return;
    run.switching = true;
    try {
      if (!run.paused) {
        run.accepting = Infinity;
        try {
          run.capture?.pause();
          await audio.pause();
        } catch (error) {
          run.capture?.resume();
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
        if (run.retryFrom !== undefined) {
          waitForCamera(run, run.retryFrom);
        } else {
          run.accepting = performance.now();
          run.lastFrameAt = run.accepting;
          run.paused = false;
          run.capture?.resume();
          setState("playing");
        }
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
      audio.stop();
      run.capture?.cancel();
      run.capture = undefined;
      run.result = {};
      clearPresentation();
      waitForCamera(run, 0);
    } finally {
      run.switching = false;
    }
    if (document.hidden || run.track?.muted) interruptPlayback(run);
  }

  useLayoutEffect(() => {
    const host = list.current;
    if (!host || ready) return;
    const row = host.querySelector<HTMLElement>('[data-current="true"]');
    if (row) host.scrollTop = Math.max(0, row.offsetTop - row.offsetHeight * 3 - 9);
  }, [active.id, ready]);

  useLayoutEffect(() => { page.current?.closest("main")?.scrollTo({ top: 0 }); }, []);

  useEffect(() => {
    if (state !== "starting" || !video) return;
    const timeout = window.setTimeout(() => {
      if (runRef.current?.lastFrameAt !== null) return;
      cancel();
      setError("摄像头没有传来可识别的画面，请检查设备后重试。");
    }, 12000);
    return () => window.clearTimeout(timeout);
  }, [state, video]);

  useEffect(() => {
    if (state !== "playing" && state !== "paused") return;
    const timer = window.setInterval(() => {
      const run = runRef.current;
      if (!run || run.switching || run.lastFrameAt === null) return;
      const stale = performance.now() - run.lastFrameAt > STALE_FRAME_MS;
      if (run.paused) {
        if (stale) setCameraStatus("blocked");
        return;
      }
      const complete = run.level.actions.every(action => run.result[action.id]);
      if (stale && !complete) {
        cameraStalled(run);
        return;
      }
      const value = audio.beat(latency ?? 0);
      setBeat(value);
      const grace = LEVEL_MAX_FRAME_AGE_MS * bpm / 60000;
      if (complete && value >= run.level.totalBeats + grace) {
        stop(true);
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
    runRef.current?.capture?.cancel();
    runRef.current?.tracker.stop();
    runRef.current = null;
    audio.close();
  }, [audio]);

  return (
    <article ref={page} className={styles.page} data-setup={ready}>
      <header className={styles.header}>
        <h1>指挥关卡</h1>
        <button type="button" className={styles.link} onClick={ready || state === "starting" ? onExit : cancel}>
          {ready || state === "starting" ? "返回上一页" : "退出本局"}
        </button>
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
            <span className={styles.stageStatus}>{state === "starting" ? (video ? "等待画面…" : "正在准备…") : state === "paused" ? "已暂停"
              : state === "finished" ? "已完成" : state === "playing" && beat < startBeat ? `预备 · ${Math.min(level.meter, Math.ceil(startBeat - beat))}`
              : state === "playing" ? `第 ${levelBarAt(level, position)} / ${barCount} 小节` : "准备就绪"}</span>
          </div>

          <div className={styles.stage}>
            <OrchestraScene region="full" cue={hits} />
            <MeteorTrail ref={trail} />
            <MeteorTrail ref={leftTrail} variant="stardust" />
            <div className={styles.camera} hidden={!video}>
              <div ref={videoMount} className={styles.cameraMount} aria-label="摄像头预览" />
              <p>{state === "paused" && !cameraBlocked ? "识别暂停" : cameraPrompt}</p>
            </div>

            {last && state === "playing" && beat - last.action.at < 1.3 &&
              <div className={styles.hitStamp} key={last.action.id} data-grade={last.grade} aria-hidden="true">
                {last.action.kind !== "pattern" && last.action.title + " · "}{grades[last.grade]}{last.grade !== "miss" && ` +${scoring[last.grade]}`}
              </div>}
          </div>
          <div className={styles.stageFoot}>
            {preview ? <span className={styles.objective}>{barCount} 小节 · 约 {Math.round(endBeat * 60 / bpm)} 秒 · 满分 {maxScore}{mode === "concert" && ` · ${Math.round(maxScore * scoring.stars[0])} 分获一星`}</span> : (
              <div className={styles.bar} aria-label="曲目进度" role="progressbar"
                aria-valuemin={0} aria-valuemax={endBeat} aria-valuenow={Math.max(0, Math.min(position, endBeat))}>
                <span style={{ width: Math.max(0, Math.min(100, position / endBeat * 100)) + "%" }} />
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
                <span>{HAND_LABEL[active.hand]}{paired && " · 右手保持两大拍"}</span>
                {!preview && active.kind !== "pattern" && <strong className={styles.entryBeat}>
                  {cueInstruction(active, beat)}
                </strong>}
              </div>
              <p>{active.hint}</p>
              {preview && mode === "rehearsal" && active.kind === "pattern" &&
                <small>{rightOnly ? "先挥两小节，再用右手提示进入和力度。" : "右手先挥两小节，左手在胸前提示进入和力度。"}</small>}
              {preview && mode === "concert" && active.kind === "pattern" &&
                <small>右手稳拍，左手提示进入和力度。最后一小节用右手收拍。</small>}
              {!preview && next && <small>接下来　第 {stepNumber(next)} 小节 · {HAND_LABEL[next.hand]}{next.title}</small>}
            </div>
            {pulse && <LevelMotionDemo action={pulse} meter={level.meter} bpm={bpm} beat={beat}
              preview={false} animate={state === "playing"} />}
          </div> : <div className={styles.outcome} role="status">
            <div>
              <strong>{["再试一次", "完成演奏", "合奏默契", "精彩演出"][stars]}</strong>
              <p>得分 {score} / {maxScore} · 命中 {hits} / {total} · 最高连击 {bestCombo}</p>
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
            {ready && mode === "rehearsal" && <div className={styles.meters} role="group" aria-label="用手方式">
              {[false, true].map(single => <button key={String(single)} type="button" aria-pressed={single === rightOnly}
                onClick={() => { setRightOnly(single); clearPresentation(); setState("ready"); }}>
                {single ? "右手单练" : "双手配合"}</button>)}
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
                  : <Button variant="primary" disabled={cameraBlocked} onClick={() => void togglePause().catch(() => setError("音频状态切换失败，请重新开始。"))}>
                      {state === "paused" ? "继续" : "暂停"}
                    </Button>}
              {preview && <Button onClick={() => setAnimate(value => !value)}>{animate ? "暂停示范" : "播放示范"}</Button>}
              {(state === "playing" || state === "paused") && <Button disabled={cameraBlocked} onClick={() => void restart().catch(() => setError("音乐无法重新播放。"))}>重新开始</Button>}
              {state === "finished" && <Button onClick={cancel}>动作示范</Button>}
            </div>
            <PracticeReplay active={!ready} />
            {(state === "paused" || state === "playing") && <button type="button" className={styles.link} onClick={() => {
              const run = runRef.current;
              if (!run) return;
              run.roles.swapDirection();
              setCorrected(value => !value);
              run.judge.reset(run.result);
              resetDisplay();
            }}>{corrected ? "已对调 · 恢复左右手" : "校正左右手"}</button>}
            {state === "paused" && cameraStatus !== "live" &&
              <p role="status" className={styles.notice}>{cameraBlocked ? "画面中断，已暂停计分。" : "画面已恢复。点「继续」，听完预备拍再接着挥。"}</p>}
            {error && <p className={styles.error} role="alert">{error}</p>}
          </div>

          {preview ? <div className={styles.rules}>
            <strong>{steps.length > 1 ? "动作预览" : "摄像头计分"}</strong><span>{grades.standard} +{scoring.standard}　{grades.close} +{scoring.close}</span>
          </div> : <div className={styles.summary}>
            <div><span>得分</span><strong>{score}</strong></div>
            <div><span>命中数</span><strong>{hits}/{total}</strong></div>
            <div><span>连击</span><strong>×{combo}</strong></div>
            <div role="status">{last ? last.action.title + " · " + grades[last.grade] : "听完预备拍再落手"}</div>
          </div>}

          {(!preview || steps.length > 1) && <ol ref={list} className={styles.steps} aria-label="关卡动作">
            {(preview ? steps : level.actions).map(action => {
              const grade = results[action.id];
              return <li key={action.id} data-current={active.id === action.id && state !== "finished"} data-pulse={pulse?.id === action.id} data-grade={grade}>
                <button type="button" disabled={!preview} onClick={() => setPreviewId(action.id)}>
                  <span className={styles.symbol} aria-hidden="true"><CueSymbol action={action} meter={level.meter} /></span>
                  <span>{action.title}{(!preview || action.kind !== "pattern") && ` · 第 ${stepNumber(action)} 小节`}</span>
                  <small>{grade ? grades[grade] : HAND_LABEL[action.hand]}</small>
                </button>
              </li>;
            })}
          </ol>}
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
