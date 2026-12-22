import { useEffect, useRef, useState } from "react";
import type { Project } from "./api";
import { sharedAudioEngine } from "./audioEngine";
import { mixIntent, type GestureParams, type InstrumentRole } from "./gesture";
import { VOLUME_GAMMA } from "./gestureConstants";
import type { IntentSource } from "./intentSource";
import { currentTake } from "./projectFlow";
import { ConductJudge, ExpressionJudge, expressionPhase, TRACK_GAP_MS, type ExpressionResult, type Verdict } from "./conductJudge";
import { scorePhase, scoreSections } from "./repertoireGuide";
import { sectionPosition } from "./formation";
import { matchesTempo, meterPosition, type MeterTimeline } from "./meter";
import { getLatencyMs } from "./teaching/latency";
import { seatPan } from "./cubana";
import { CubanaJudge, type LiveReport } from "./cubanaJudge";
import { DualJudge, emptyFeedback } from "./dualJudge";

type Stopped = "idle" | "finished" | "disconnected";
export type ConductorStatus = Stopped | "requesting" | "waiting" | "active" | "nodata" | "error";

const ROLE_PAN: Record<InstrumentRole, number> = { melody: -0.7, harmony: 0.7, bass: -0.3, rhythm: 0.3 };

/** 起播后多久还没收到任何采样，就认为这台设备没有传感器（或手机还没连上）。 */
const NO_DATA_TIMEOUT_MS = 5000;

/**
 * 指挥编排（移植自 legacy/js/app.js 的 startConducting/_applyToAudio + stage2.js）。
 *
 * M4 起「传感器从哪来」由调用方通过 SensorSource 注入（见 lib/sensorSource.ts），
 * 因此单机模式和电脑模式共用这一份逻辑：这里只负责装载音轨、解析手势、
 * 把参数写进音频引擎，不关心采样是本机采的还是手机发来的。
 *
 * 手势解析始终跑在这一侧，因为节拍检测依赖 60 帧历史窗口和项目 baseBpm。
 */
export function useConductor() {
  const [status, setStatus] = useState<ConductorStatus>("idle");
  const [failedTracks, setFailedTracks] = useState<string[]>([]);
  const [roleActivation, setRoleActivation] = useState<Record<InstrumentRole, number>>({
    melody: 0, harmony: 0, bass: 0, rhythm: 0,
  });
  const [dynamics, setDynamics] = useState(0);
  /** 相对项目基准速度的倍率。指挥台把它乘回 bpm 显示成「你现在打的速度」。 */
  const [phase, setPhase] = useState<ReturnType<typeof scorePhase>>("play");
  const [liveReport, setLiveReport] = useState<LiveReport | null>(null);
  const [leftVisible, setLeftVisible] = useState(false);
  const [pulseBpm, setPulseBpm] = useState(0);
  const [tempo, setTempo] = useState(1);
  /**
   * 用户打完的拍数，每确认一个拍点 +1。
   *
   * 给界面当**事件**用：值本身没有意义，变了才有意义（指挥台靠它闪一下）。
   * 不直接把 `beatPulse` 交出去 —— 那是个每帧都在衰减的连续量，界面拿它去判
   * 「是不是新的一拍」只能设阈值，而一拍之内它会在阈值上停留好几帧。
   */
  const [beatCount, setBeatCount] = useState(0);
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [hands, setHands] = useState(emptyFeedback);
  // 统计保留整场，屏幕上的判定只在当前手还在跟踪时短暂出现。
  const [showVerdict, setShowVerdict] = useState(false);
  useEffect(() => {
    if (!verdict || !showVerdict) return;
    const timer = window.setTimeout(() => setShowVerdict(false), 1600);
    return () => window.clearTimeout(timer);
  }, [verdict, showVerdict]);
  const [expressionResult, setExpressionResult] = useState<ExpressionResult | null>(null);
  const [calibration, setCalibration] = useState(0);
  const sourceRef = useRef<IntentSource | null>(null);
  const watchRef = useRef<(() => void) | null>(null);
  /**
   * 第几次启动。`stop()` 把它 +1，在飞的那次 `start()` 就此作废。
   *
   * **不能只靠 `sourceRef` 判断**：`start()` 从头到尾全是 await —— 十四条音轨串行
   * 下载解码，再是 `getUserMedia`（权限弹窗，用户不点就一直等），再是 MediaPipe 的
   * wasm 与模型（一到三秒）。这整段时间里按钮已经显示「停止」了（`status` 一进门就
   * 变成 requesting），而用户这时点停止，`start()` 并不会因此中断：它会继续走到
   * `playAll()`，摄像头亮灯、音乐起播 —— 如果人已经切去别的页，`OutputPage` 连同
   * 它持有的 `cameraRef` 一起卸载了，就再也没有任何东西能停下这台摄像头。
   */
  const runIdRef = useRef(0);
  const tracksRef = useRef<AbortController | null>(null);

  /**
   * M4b：每个乐器每帧只写一次音量。
   *
   * 原实现先按 activation*dynamics 写一遍，density 条件成立时又对部分乐器写第二次 0，
   * 同帧两次调用各自触发一段 gain ramp、互相打断，是"乱响"里那层咔哒声的来源。
   * 现在先把最终值算出来再统一写。
   *
   * cutoff 也不再在这里动主音量：原来是 setMasterVolume(0) 之后 100ms 无条件拉回 1，
   * 既不管用户是不是还在指挥、也不管当前该是什么音量，和每帧持续写入的 trackVolume
   * 直接冲突 —— 这就是"完全停止之后又直接没有声音了"。收势现在由 GestureInterpreter
   * 自己走 dynamics 的 release 曲线，全系统只有那一套衰减机制。
   *
   * M4c：删掉了原来"density<0.3 时按当前帧四个角色的相对大小排序、把最低的两个强制
   * 静音"那段。排序逐帧重算，稍有抖动名次就翻转，刚静音的声部下一帧又起播 —— 这是
   * "乐器乱响"最直接的来源。声部音量现在由 mixIntent 各自独立算出，不比名次、不关声部。
   */
  const applyToAudio = (project: Project, params: GestureParams) => {
    for (const inst of project.instruments) {
      if (!inst.current_take_id) continue;
      const activation = params.roles[inst.role] ?? 0;
      // 响度曲线：只抬中间，顶不动。理由和实测数字见 VOLUME_GAMMA。
      sharedAudioEngine.setTrackVolume(inst.id, (activation * params.dynamics) ** VOLUME_GAMMA);
    }
    sharedAudioEngine.setPlaybackRate(params.tempo);
  };

  const start = async (project: Project, source: IntentSource, timeline: MeterTimeline) => {
    // 这一轮的编号。每个 await 之后都要问一次「我还是当前这一轮吗」，不是了就
    // 收摊走人：既不能再 setStatus（会把界面从 idle 拽回 active），也不能起播。
    const runId = ++runIdRef.current;
    const cancelled = () => runIdRef.current !== runId;

    const live = timeline.excerpt?.id === "cubana" ? new CubanaJudge() : null;
    setLiveReport(null);
    setLeftVisible(false);
    setPulseBpm(timeline.spans[0].pulseBpm);
    setVerdict(null);
    setHands(emptyFeedback());
    setShowVerdict(false);
    setExpressionResult(null);
    setStatus("requesting");
    setFailedTracks([]);
    try {
      await sharedAudioEngine.init();
      await sharedAudioEngine.resume();
    } catch (error) {
      if (cancelled()) return;
      setStatus("error");
      throw error;
    }
    if (cancelled()) return;

    // 一条声部加载不出来**不能拖垮整场指挥**。原来这里是裸的 await，任何一条抛出
    // （解码偶发失败、文件被删）都会让 start() 整个挂掉，用户看到的是「点了开始指挥
    // 没反应」，而真实交响乐有十四条轨、撞上的概率是单条的十四倍。
    // 逐条串行加载不改：十几条同时解码正是解码器最容易失手的时候。
    const failed: string[] = [];
    const controller = new AbortController();
    tracksRef.current = controller;
    // 每次指挥只播放本次成功装入的音轨，避免上次的版本在重试失败时混进来。
    sharedAudioEngine.keepOnly([]);
    for (const inst of project.instruments) {
      const take = currentTake(inst);
      if (!take || !matchesTempo(project, take)) continue;
      try {
        const pan = live ? seatPan.get(inst.id) : ROLE_PAN[inst.role];
        await sharedAudioEngine.loadTrack(inst.id, take.url, pan ?? 0, controller.signal, false, take.silence_before);
      } catch (e) {
        if (cancelled()) return;
        failed.push(inst.display_name || inst.library_key);
        console.error("指挥前加载音轨失败", inst.id, e);
      }
      // 十四条轨串行下载解码，是整个启动流程里最长的一段等待
      if (cancelled()) return;
    }
    tracksRef.current = null;
    setFailedTracks(failed);
    if (live && failed.length) {
      setStatus("error");
      throw new Error("内置音轨未完整载入，请重试。" + failed.join("、"));
    }
    if (sharedAudioEngine.trackIds().length === 0) {
      if (!failed.length) {
        setStatus("error");
        throw new Error("请按当前拍号和速度生成至少一条音轨。");
      }
      setStatus("error");
      throw new Error(`音轨加载失败（${failed.join("、")}）。请到「浏览」重试。`);
    }

    let span = timeline.spans[0];
    source.setBaseBpm(span.pulseBpm);
    // **先挂上再启动。** `stop()` 唯一够得着源的手段就是 `sourceRef`，晚一步挂，
    // 就等于 `source.start()` 那几秒里怎么点停止都没用。两种源的 `stop()` 都只是
    // 清 listener、对 null 做空操作，没启动就停是安全的。
    sourceRef.current = source;
    try {
      await source.start();
    } catch (e) {
      if (sourceRef.current === source) sourceRef.current = null;
      // 已经被叫停就不要再报错：用户主动取消不是失败，弹一句「启动失败」是在说谎
      if (cancelled()) return;
      setStatus("error");
      throw e;
    }
    /*
     * 到这里摄像头已经真的打开了。若这期间用户点过停止，`stop()` 那一次
     * `source.stop()` 很可能什么都没关掉 —— HandTracker 的 stream 与 landmarker
     * 都是 await 之后才赋值的，停的时候它们还是 null。所以必须在这里再收一次，
     * 这一次才真的关得掉设备；并且绝不能往下走到 `playAll()`。
     */
    if (cancelled()) {
      source.stop();
      if (sourceRef.current === source) sourceRef.current = null;
      return;
    }

    if (source.disconnected) {
      stop("disconnected");
      return;
    }
    const sections = scoreSections(timeline) ?? project.formation?.sections ?? [];
    setPhase(scorePhase(timeline, -Infinity));
    setStatus("waiting");
    sharedAudioEngine.playAll(undefined, {
      duration: timeline.duration, leadIn: timeline.excerpt?.leadIn,
      onFinished: () => { if (!cancelled()) stop("finished"); },
    });

    const compensation = getLatencyMs();
    setCalibration(compensation);
    const point = (t: number) => ({ t, ...sharedAudioEngine.heardAt(t, compensation) });
    const judge = live ?? new ConductJudge(timeline, !!source.onSample);
    const dual = new DualJudge(timeline);
    const tempoRatio = () => source.dualBeat ? dual.tempoRatio : judge.tempoRatio;
    const expression = new ExpressionJudge();
    let lastData = performance.now();
    let trackingLost = false;
    let previousPulse = 0;
    let side: "left" | "right" | null = null;
    const pause = () => {
      judge.pause();
      dual.pause();
      setHands(dual.feedback);
      setShowVerdict(false);
      // 离开识别区时没有后续 onIntent。马上撤掉临时追拍的变速，保留已经建立的速度。
      sharedAudioEngine.setPlaybackRate(tempoRatio());
      expression.reset();
      setExpressionResult(null);
    };
    source.onTrackingReset?.((lost) => {
      if (cancelled()) return;
      if (lost) {
        dual.pause(lost);
        setHands(dual.feedback);
        if (dual.feedback.left.tracked || dual.feedback.right.tracked) return;
      }
      side = null;
      trackingLost = true;
      pause();
      setStatus("waiting");
    });
    let leftSeen = -Infinity;
    // 在解码后的单声道分轨上取最近 80 ms 的电平，避免把同一个总音量画四次。
    const stems = live ? project.instruments.map(({ id, role }) => {
      const buffer = sharedAudioEngine.getBuffer(id)!;
      return { id, role, samples: buffer.getChannelData(0), rate: buffer.sampleRate };
    }) : [];
    const monitor = () => {
      if (cancelled()) return;
      if (source.disconnected) {
        stop("disconnected");
        return;
      }
      const now = performance.now();
      if (source.dualBeat) {
        const before = dual.feedback;
        dual.expire(now);
        if (dual.feedback !== before) setHands(dual.feedback);
      }
      // BPM 与光点共用听到的播放位置，包含变速斜坡和设备输出延迟。
      const heard = point(now);
      setTempo(heard.rate);
      setPhase(scorePhase(timeline, heard.seconds));
      const nextSpan = meterPosition(timeline, heard.seconds).span;
      if (nextSpan !== span) {
        if (nextSpan.pulseBpm !== span.pulseBpm) source.setBaseBpm(nextSpan.pulseBpm);
        span = nextSpan;
        setPulseBpm(span.pulseBpm);
      }
      if (live) {
        const gain = live.left.gain(heard.seconds);
        setLeftVisible(now - leftSeen < TRACK_GAP_MS);
        setDynamics(gain);
        // 按谱固定速度和声部平衡，左掌控制整团。掉帧时仍让增益平滑过渡。
        const levels = { melody: 0, harmony: 0, bass: 0, rhythm: 0 };
        for (const { id, role, samples, rate } of stems) {
          const accent = role === "rhythm" ? live.rhythmGain(heard.seconds) : 1;
          sharedAudioEngine.setTrackVolume(id, gain * accent);
          const end = Math.min(samples.length, Math.floor(heard.seconds * rate));
          let peak = 0;
          for (let i = Math.max(0, end - Math.round(.08 * rate)); i < end; i += 8) {
            peak = Math.max(peak, Math.abs(samples[i]));
          }
          levels[role] = Math.max(levels[role], Math.min(1, Math.sqrt(peak * accent / .28)));
        }
        setRoleActivation(levels);
      }
      if (now - lastData > TRACK_GAP_MS) {
        if (!trackingLost) pause();
        trackingLost = true;
        setStatus(now - lastData > NO_DATA_TIMEOUT_MS ? "nodata" : "waiting");
      }
    };
    const monitorId = window.setInterval(monitor, 50);
    document.addEventListener("visibilitychange", pause);
    watchRef.current = () => {
      if (live) {
        // 自然结束时播放时钟已经归零，手动结束时仍能读取实际听到的位置。
        const seconds = sharedAudioEngine.isPlaying ? point(performance.now()).seconds : timeline.duration;
        setLiveReport(live.finish(seconds));
      }
      window.clearInterval(monitorId);
      document.removeEventListener("visibilitychange", pause);
    };

    const observe = (now: number, ictusAt: number | null, x?: number) => {
      if (cancelled() || document.hidden || sharedAudioEngine.ctx?.state !== "running") return;
      const frame = { ...point(now), x };
      const stroke = ictusAt == null ? undefined : point(ictusAt);
      const results = judge.sample(frame, stroke);
      const last = results[results.length - 1];
      if (last) {
        setVerdict(last);
        setShowVerdict(true);
      }
      if (last?.offsetMs != null) setBeatCount(n => n + 1);
    };

    source.onSample?.(sample => {
      if (cancelled()) return;
      if (sample.dual) {
        if (document.hidden || sharedAudioEngine.ctx?.state !== "running") return;
        const before = dual.feedback;
        if (dual.sample(point(sample.t), sample.dual, point)) setBeatCount(n => n + 1);
        if (before !== dual.feedback) setHands(dual.feedback);
        return;
      }
      if (live && sample.expr && !document.hidden && sharedAudioEngine.ctx?.state === "running") {
        leftSeen = sample.t;
        live.left.sample(point(sample.t).seconds, { ...sample.expr, spread: sample.exprSpread ?? 0 }, !!sample.bothVisible && sample.exprSpread != null);
      }
      if (!sample.beat) { if (!live) pause(); return; }
      if (side && side !== sample.beatSide) pause();
      side = sample.beatSide ?? null;
      observe(sample.t, sample.ictus ? sample.ictusAt ?? sample.t : null,
        side === "left" ? 1 - sample.beat.x : sample.beat.x);
      // 偶发漏检时保留来路，超过跟踪窗口后 ExpressionJudge 自动重置。
      if (live || !sample.bothVisible || !sample.expr || document.hidden || cancelled()) return;
      const heard = point(sample.t);
      if (scorePhase(timeline, heard.seconds) !== "play") { expression.reset(); return; }
      const { seconds, loop } = meterPosition(timeline, heard.seconds);
      const section = sectionPosition(sections, seconds);
      if (section?.direction !== "rise" && section?.direction !== "fall") { expression.reset(); return; }
      const key = expressionPhase(loop, section.index, section.direction);
      const result = expression.sample(sample.t, sample.expr.y, key, section.direction === "rise");
      if (result) setExpressionResult(result);
    });

    source.onIntent((intent) => {
      if (cancelled()) return;
      lastData = performance.now();
      trackingLost = false;
      // 摄像头只在 onSample 结算，不能让同一次挥手再被脉冲上升沿计一次。
      if (!source.onSample) observe(lastData, intent.beatPulse > previousPulse ? lastData : null);
      previousPulse = intent.beatPulse;
      setStatus("active");
      if (live) return;
      const params = mixIntent(intent);
      params.tempo = tempoRatio();
      setRoleActivation(params.roles);
      setDynamics(params.dynamics);
      applyToAudio(project, params);
    });
  };

  const stop = (end: Stopped = "idle") => {
    // 先作废在飞的那次 start()，再收摊。顺序反了的话，它还能走完剩下的 await 起播。
    runIdRef.current++;
    tracksRef.current?.abort();
    tracksRef.current = null;
    watchRef.current?.();
    watchRef.current = null;
    sourceRef.current?.stop();
    sourceRef.current = null;
    sharedAudioEngine.stop();
    setRoleActivation({ melody: 0, harmony: 0, bass: 0, rhythm: 0 });
    setDynamics(0);
    setBeatCount(0);
    setShowVerdict(false);
    setExpressionResult(null);
    setTempo(1);
    setStatus(end);
  };

  const running = status === "requesting" || status === "waiting" || status === "active" || status === "nodata";
  const showRecap = status === "finished" || (status === "disconnected" && !!(liveReport || verdict || hands.left.verdict || hands.right.verdict));
  const dismissRecap = () => {
    if (!showRecap) return;
    setVerdict(null);
    setLiveReport(null);
    setHands(emptyFeedback());
    if (status === "finished") setStatus("idle");
  };
  return { status, phase, running, showRecap, failedTracks, roleActivation, dynamics, tempo, beatCount, calibration,
    verdict, hands, showVerdict, expressionResult, start, stop, dismissRecap, liveReport, leftVisible, pulseBpm };
}
