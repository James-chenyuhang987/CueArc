import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { CameraIntentSource } from "../../lib/camera/cameraIntentSource";
import { beginPracticeVideo, type PracticeVideo } from "../../lib/camera/practiceVideo";
import { PracticeReplay } from "../PracticeReplay/PracticeReplay";
import { HandTracker } from "../../lib/camera/handTracker";
import { ExpressivePractice, type ExpressionResult } from "../../lib/teaching/expressivePractice";
import { studyLength, studyPosition } from "../../lib/teaching/advanced";
import { studyCue, studyGesture } from "../../lib/teaching/advancedGesture";
import { StudyPractice } from "../../lib/teaching/advancedPractice";
import { LessonPlayer } from "../../lib/teaching/lessonAudio";
import { LESSON_PATTERNS } from "../../lib/teaching/wristPatterns";
import { demoTempo } from "../../lib/teaching/lessonGuide";
import { practiceHand } from "../../lib/teaching/handTechnique";
import type { CalibrationStep } from "../../lib/camera/cameraIntentSource";
import type { Lesson, RubricItem } from "../../lib/teaching/curriculum";
import { getLatencyMs, shiftGrid } from "../../lib/teaching/latency";
import { beatIndexAt, Metronome, type BeatGrid } from "../../lib/teaching/metronome";
import { PiecePlayer } from "../../lib/teaching/piecePlayer";
import { SessionRecorder, type Recording } from "../../lib/teaching/recorder";
import { scoreSession, type SessionScore } from "../../lib/teaching/scoring";
import type { PreparedPiece } from "../../lib/teaching/usePracticePiece";
import type { Meter } from "../../lib/teaching/patterns";
import { countInBarsFor } from "../../lib/teaching/piece";
import { BeatPatternDemo } from "../BeatPatternDemo/BeatPatternDemo";
import { StudyGuide } from "../VisualLessonDemo/StudyMusic";
import { Button } from "../Button/Button";
import { CameraPreview } from "../CameraPreview/CameraPreview";
import { LeftHandGuide } from "./LeftHandGuide";
import { HandShapeDiagram } from "../HandShapePractice/HandShapeDiagram";
import { ScoreReport } from "../ScoreReport/ScoreReport";
import { PracticeFeedback } from "../ScoreReport/PracticeFeedback";
import styles from "./PracticeRunner.module.css";

/**
 * 跟练：采集 + 出声 + 录制 + 打分，一整轮。
 *
 * 教学用练习曲或实时钢琴伴奏，左右手共用音频时钟。考试保留原曲与节拍器。
 * 左手和双手课先确认手的身份，再开始数拍。专项评分只计算完整可见的乐句。
 */

interface Props {
  meter: Meter;
  bpm: number;
  rubric: RubricItem[];
  /** 练习曲。没有或还没就绪就退到节拍器。 */
  piece?: PreparedPiece | null;
  /** 打满这么多小节自动停。给了 piece 时以曲子的长度为准。 */
  targetBars?: number;
  /**
   * 节拍器的数拍小节数。跟练习曲时以曲子为准（`piece.countInBars`）。
   *
   * 默认取 `countInBarsFor(meter)`，和练习曲用的是同一个函数 —— 不这么写的话，
   * 同一课「跟曲子」给两小节数拍、「跟节拍器」给一小节，同一个人两次练习的
   * 起手时机不一样，而他会以为是自己没数准。
   */
  countInBars?: number;
  exam?: {
    setup: (start: () => void) => ReactNode;
    onActiveChange: (active: boolean) => void;
    focusSelection: () => void;
  };
  lesson?: Lesson;
  onComplete?: (points: number) => void;
  onScored?: (score: SessionScore | null) => void;
}

type Phase = "idle" | "calibrate" | "arming" | "countIn" | "running" | "done" | "incomplete" | "error";

function handCheck(source: CameraIntentSource): string {
  const frame = source.previewFrame(performance.now());
  const left = frame?.left;
  const right = frame?.right;
  if (source.teachingHands === "left") {
    if (left) return "已识别左手，右手休息";
    return right ? "只识别到右手，请换左手" : "请举起左手";
  }
  if (left && right) return "已识别双手，右手准备打拍";
  return left ? "已识别左手，请举起右手" : right ? "已识别右手，请举起左手" : "请举起双手";
}

export function PracticeRunner({
  meter, bpm, rubric, piece: preparedPiece = null, targetBars = 8,
  countInBars = countInBarsFor(meter), exam, lesson, onComplete, onScored,
}: Props) {
  const mode = exam ? "exam" : "practice";
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState("");
  const [beat, setBeat] = useState<number | null>(null);
  const [practiceGrid, setPracticeGrid] = useState<BeatGrid | null>(null);
  const [ictusCount, setIctusCount] = useState(0);
  const [lastOffset, setLastOffset] = useState<number | null>(null);
  const [score, setScore] = useState<SessionScore | null>(null);
  const [roundPiece, setRoundPiece] = useState<PreparedPiece | null>(null);
  const expressive = lesson && lesson.hands !== "right";
  const study = lesson?.study;
  const [guideOpen, setGuideOpen] = useState(lesson?.id !== "finale");
  const [calibration, setCalibration] = useState<CalibrationStep>("right");
  const [handStatus, setHandStatus] = useState("");
  const [response, setResponse] = useState("");
  const [feedback, setFeedback] = useState<ExpressionResult | null>(null);
  const backing = useRef<LessonPlayer | null>(null);
  const expression = useRef<ExpressivePractice | StudyPractice | null>(null);
  const events = useRef<AbortController | null>(null);
  const starting = useRef(false);
  /** 上一个已经显示过的拍点时刻，用来只对「新的那一拍」做反馈。 */
  const seenIctusRef = useRef(0);

  const sourceRef = useRef<CameraIntentSource | null>(null);
  const metroRef = useRef<Metronome | null>(null);
  const playerRef = useRef<PiecePlayer | null>(null);
  const videoRef = useRef<PracticeVideo | null>(null);
  const recorderRef = useRef<SessionRecorder | null>(null);
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // 跟着曲子练时，拍号速度小节数全部以曲子为准 —— 曲子是照着某一份 spec 渲染的，
  // 用别处的数字去解释它，差一点就是整段评分错位。
  const running = phase === "countIn" || phase === "running";
  // 选曲锁只跟随实际占用设备的阶段。出分、取消、提前结束和启动失败均解锁。
  const active = running || phase === "arming" || phase === "calibrate";
  const onActiveChange = exam?.onActiveChange;
  useLayoutEffect(() => { onActiveChange?.(active); }, [active, onActiveChange]);
  const piece = active ? roundPiece : preparedPiece;
  const useBpm = piece?.bpm ?? bpm;
  const useMeter = (piece?.meter as Meter) ?? meter;
  const useBars = piece?.bars ?? targetBars;
  const totalBeats = study ? studyLength(study, useBars) : useBars * useMeter;

  const cleanup = () => {
    starting.current = false;
    events.current?.abort();
    events.current = null;
    expression.current?.stop();
    expression.current = null;
    backing.current?.stop();
    backing.current = null;
    if (tickRef.current) clearInterval(tickRef.current);
    tickRef.current = null;
    metroRef.current?.stop();
    metroRef.current = null;
    playerRef.current?.stop();
    playerRef.current = null;
    videoRef.current?.cancel();
    videoRef.current = null;
    sourceRef.current?.stop();
    sourceRef.current = null;
    recorderRef.current = null;
  };

  useEffect(() => cleanup, []);
  const finish = (autoFinished = false) => {
    if (!recorderRef.current) return;
    const raw = recorderRef.current.stop();
    const rec: Recording | null = raw && backing.current ? backing.current.timeline.normalize(raw) : raw;
    const result = expression.current?.score(raw?.endedAt);
    const inCount = phase === "countIn";
    if (autoFinished || (rec ? rec.endedAt >= rec.grid.originPerf : !inCount)) {
      videoRef.current?.finish();
      videoRef.current = null;
    }
    cleanup();

    if ((mode === "exam" || lesson?.id === "finale") && !autoFinished && (!rec || beatIndexAt(rec.grid, rec.endedAt) < totalBeats)) {
      setPhase("incomplete");
      return;
    }
    if (!autoFinished && (rec ? rec.endedAt < rec.grid.originPerf : inCount)) {
      setPhase("incomplete");
      return;
    }
    if (study || expressive) {
      if (!result) {
        const hand = lesson?.hands === "left" ? "左手" : expressive ? "双手" : "右手";
        const prompt = study ? `跟着重音打满 ${study.cycle.length} 小节` : "至少练完两个小节";
        setError(`本轮未计分。请让${hand}连续入镜，${prompt}。`);
        setPhase("error");
        return;
      }
      const complete = autoFinished && result.complete;
      const note = autoFinished ? "本轮成绩未保存" : "提前结束，成绩未保存";
      setFeedback(complete ? result : { ...result, complete, evidence: result.evidence + " · " + note });
      if (complete) onComplete?.(result.total);
      setPhase("done");
      return;
    }
    if (!rec) {
      setError("未记录到动作。请将打拍手放在画面内，再试一次。");
      setPhase("error");
      return;
    }
    const s = scoreSession(rec, {
      meter: useMeter,
      totalBeats,
      rubric,
      loudnessPerBar: piece?.loudnessPerBar,
      lessonId: lesson?.id,
    });
    if (autoFinished && s.scorable) onComplete?.(s.total);
    setScore(s);
    setPhase("done");
    onScored?.(s);
  };

  const start = async () => {
    if (sourceRef.current || (mode === "exam" && !preparedPiece)) return;
    setError("");
    setScore(null);
    setFeedback(null);
    setResponse("");
    onScored?.(null);
    setRoundPiece(preparedPiece);
    setBeat(null);
    setIctusCount(0);
    setPhase("arming");

    const src = new CameraIntentSource({ teachingHands: lesson?.hands });
    const controller = new AbortController();
    events.current = controller;
    const interrupt = () => {
      if (src !== sourceRef.current) return;
      cleanup();
      setPhase("error");
      setError("摄像头或页面已暂停，本轮未计分。请重新开始。");
    };
    document.addEventListener("visibilitychange", () => { if (document.hidden) interrupt(); }, { signal: controller.signal });
    window.addEventListener("pagehide", interrupt, { signal: controller.signal });
    sourceRef.current = src;
    src.setBaseBpm(useBpm);

    try {
      await src.start();
    } catch (e) {
      if (sourceRef.current !== src) return;
      cleanup();
      setError(e instanceof Error ? e.message : String(e));
      setPhase("error");
      return;
    }
    if (sourceRef.current !== src) return;

    const track = (src.tracker.videoElement?.srcObject as MediaStream | null)?.getVideoTracks()[0];
    track?.addEventListener("ended", interrupt, { signal: controller.signal });
    if (expressive) {
      const update = () => {
        setCalibration(src.calibration);
        if (src.calibration === "ready") setHandStatus(handCheck(src));
      };
      update();
      setPhase("calibrate");
      tickRef.current = setInterval(update, 80);
    } else await begin(src);
  };

  const begin = async (src: CameraIntentSource | null) => {
    if (!src || starting.current || src !== sourceRef.current || src.calibration !== "ready") return;
    starting.current = true;
    if (tickRef.current) clearInterval(tickRef.current);
    tickRef.current = null;
    setPhase("arming");
    let grid: BeatGrid;
    let playback: PiecePlayer | Metronome | LessonPlayer | null = null;
    try {
      if (piece) {
        const player = new PiecePlayer();
        playback = player;
        playerRef.current = player;
        grid = await player.start(piece.audioUrl, {
          bpm: piece.bpm,
          meter: piece.meter,
          gridOffsetSec: piece.gridOffsetSec,
          signal: events.current?.signal,
        });
      } else if (lesson) {
        const piano = new LessonPlayer(lesson, meter, bpm);
        playback = piano;
        backing.current = piano;
        grid = await piano.start(countInBars);
      } else {
        const metro = new Metronome();
        playback = metro;
        metroRef.current = metro;
        grid = await metro.start(useBpm, useMeter, countInBars);
      }
    } catch (e) {
      if (sourceRef.current !== src) {
        playback?.stop();
        return;
      }
      cleanup();
      setError(`${piece || lesson ? "练习曲" : "节拍器"}启动失败：${e instanceof Error ? e.message : e}`);
      setPhase("error");
      return;
    }
    if (sourceRef.current !== src) {
      playback.stop();
      return;
    }

    // 把校准出来的音画延迟加到网格原点上。不做这一步，戴蓝牙耳机的人每一拍
    // 都会被判成拖了两百毫秒（见 lib/teaching/latency.ts）。
    const calibrationMs = getLatencyMs();
    grid = shiftGrid(grid, calibrationMs);
    setPracticeGrid(grid);

    const rec = new SessionRecorder();
    recorderRef.current = rec;
    rec.start(grid);
    if (lesson && (expressive || study) && backing.current) {
      try {
        expression.current = study
          ? new StudyPractice(study, grid, useBars, backing.current.context)
          : new ExpressivePractice(lesson.id, grid, backing.current.context, useBars);
        src.onSample(expression.current.push);
      } catch {
        cleanup();
        setError("弦乐声部未能启动，请重试。");
        setPhase("error");
        return;
      }
    }
    src.onSample(rec.push);
    if (!exam) {
      const stream = src.tracker.videoElement?.srcObject;
      videoRef.current = beginPracticeVideo(lesson?.title ?? "课程跟练",
        stream instanceof MediaStream ? stream.getVideoTracks()[0] : undefined,
        { context: playback.context, calibrationMs });
    }

    setPhase("countIn");
    setBeat(Math.floor(beatIndexAt(grid, performance.now())));
    setLastOffset(null);
    seenIctusRef.current = 0;
    tickRef.current = setInterval(() => {
      const now = performance.now();
      const b = backing.current?.timeline.beatAt(grid, now) ?? beatIndexAt(grid, now);
      if (expression.current) setResponse(expression.current.status);
      setBeat(study && b >= 0 ? Math.floor(b * study.division) / study.division : Math.floor(b));
      if (mode === "exam") {
        setIctusCount(rec.ictusCount);

        const at = rec.lastIctusAt;
        if (at !== null && at !== seenIctusRef.current) {
          seenIctusRef.current = at;
          const idx = beatIndexAt(grid, at);
          const off = (idx - Math.round(idx)) * (60000 / grid.bpm);
          if (Math.abs(off) < 30000 / grid.bpm) setLastOffset(off);
        }
      }

      if (b >= 0) setPhase("running");
      if (b >= totalBeats) finish(true);
    }, 40);
  };

  const studyPos = study && phase === "running" && beat !== null ? studyPosition(study, beat) : null;
  const barsDone = studyPos?.absoluteBar ?? (beat !== null && beat >= 0 ? Math.floor(beat / useMeter) : 0);
  // 跟曲子时数拍长度由曲子定；跟节拍器时用传进来的
  const useCountIn = piece?.countInBars ?? countInBars;
  const countdown = Math.min(useCountIn * useMeter, Math.max(0, -(beat ?? 0)));

  let status = "";
  if (phase === "arming") status = "正在准备摄像头和音频…";
  if (phase === "incomplete") {
    status = lesson?.id === "finale" ? "请指挥完十六小节，演出结束后统一计分。" : mode === "exam" ? "考试未完成，本次不计分。" : "本轮在预备拍中结束。倒数后的第一拍再落手。";
  }

  if (phase === "idle" && !lesson && !piece && rubric.some((item) => item.dimension === "dynamicsMatch")) {
    status = "跟节拍器练习时，力度变化不计分。";
  }

  /**
   * 小窗里的光点跟谁走：正曲期间跟真实网格，数拍期间停在预备位置。
   *
   * 数拍那几拍不计分，光点跟着跑只会让人以为该打了。而正曲一旦开始就必须交给
   * 网格 —— 让小窗自己按 BPM 转的话，它和用户真正在跟的那条音轨是两个时间源，
   * 几十秒下来必然错开，那时它指的就是另一拍了。
   */
  const guideBeat = phase === "running" && beat !== null && beat >= 0 ? beat : null;

  const calibrating = phase === "calibrate";
  const previewHeight = "min(clamp(220px, 49vh, 510px), max(155px, 100cqw / var(--camera-ratio)))";
  const cue = expressive ? "" : study ? guideBeat === null ? "听预备拍" : studyCue(study, guideBeat)
    : lesson ? movementHint(lesson, guideBeat ?? 0, useMeter) : "";
  const hideGuide = !!lesson && !guideOpen;
  const actualTempo = lesson?.id === "tempo-change" && guideBeat !== null
    ? Math.round(demoTempo(guideBeat, lesson.id, meter, bpm)) : useBpm;
  const envProblem = !HandTracker.isSupported()
    ? "请用支持摄像头的浏览器打开跟练。"
    : !HandTracker.isSecureContextOk()
      ? "请用本机地址或 HTTPS 打开 CueArc 后再启用摄像头。"
      : "";
  if (envProblem) return <p className={styles.error}>{envProblem}</p>;
  if (exam && phase === "idle") return exam.setup(start);

  return (
    <div className={styles.wrap}>
      {/*
        这一首是几拍子，在**按下开始之前**就要说清楚。
        跟练时人是听着音乐挥手的，拍号错了整段都白打，而听出拍号并不是初学者
        该在跟练时顺便完成的任务 —— 那是另一门功课。
      */}
      <div className={styles.brief}>
        <span className={styles.meterBadge}>{study ? studyPos?.bar.signature ?? study.cycle[0].signature
          : useMeter === 1 ? "合拍" : `${useMeter}/4`}</span>
        <div>
          <p className={styles.briefTitle}>
            {piece ? "配乐" : expressive && lesson.id !== "independence" ? "钢琴与弦乐" : lesson ? "钢琴伴奏" : "节拍器"}
            <span className={styles.briefDim}>
              {" · "}{study && (study.division === 3 ? "附点四分音符 " : "四分音符 ")}{actualTempo} BPM{" · "}{useBars} 小节
            </span>
          </p>
          {phase === "idle" && (
            <p className={styles.briefSub}>
              {hideGuide ? "独立指挥 · 听完预备拍，跟着音乐完成全曲。" : lesson ? lesson.goal : useCountIn > 0 ? `先听 ${useCountIn * useMeter} 声预备拍，下一拍落手。` : "第一拍落手。"}
            </p>
          )}
        </div>
        {lesson && <button type="button" className={styles.guidance}
          role="switch" aria-checked={guideOpen} title={guideOpen ? "隐藏指导，独立指挥" : "显示指导"}
          onClick={() => setGuideOpen(open => !open)}>
          <span aria-hidden="true" />
          动作指导
        </button>}
      </div>

      {calibrating && <div className={styles.calibration} role="status">
        <strong>{calibration === "right" ? "1 / 2　只举起右手，停留半秒"
          : calibration === "left" ? "2 / 2　放下右手，只举起左手，停留半秒"
          : handStatus}</strong>
        <span>{calibration === "right" ? "右手放在画面右侧" : calibration === "left" ? "左手放在画面左侧"
          : lesson?.hands === "left" ? "金色光点跟随左手" : "左手金色 · 右手蓝色"}</span>
      </div>}
      {phase !== "done" && <div className={styles.stage}>
        <CameraPreview
          source={running || calibrating ? sourceRef.current : null}
          swapHands={false}
          quiet={mode === "practice"}
          showPosture={!!lesson && (calibrating || guideOpen)}
          height={lesson && (running || calibrating) ? previewHeight : running ? undefined : 150}
          placeholder={expressive ? "先校准左右手，再听预备拍" : "让打拍手完整入镜"}
        />

        {running && !hideGuide && (
          <div className={guideOpen ? styles.guide : styles.closedGuide}
            aria-label="实时指导" role="group"
            data-expression={expressive && guideOpen ? lesson.hands : undefined}>
            {exam && <button
              type="button"
              className={styles.guideToggle}
              aria-expanded={guideOpen}
              onClick={() => setGuideOpen(open => !open)}
            >
              {guideOpen ? "隐藏指导" : "显示指导"}
            </button>}
            {guideOpen && (
              <>
                {study ? <StudyGuide study={study} beat={guideBeat} /> : lesson?.hands !== "left" &&
                  <BeatPatternDemo meter={useMeter} bpm={actualTempo} playing compact beat={guideBeat} height={104} />}
                {expressive
                  ? practiceGrid && <LeftHandGuide lesson={lesson} grid={practiceGrid} totalBeats={totalBeats} />
                  : <>
                    {lesson && mode === "practice" && <RightHandCue lesson={lesson} beat={guideBeat} meter={useMeter} />}
                    <p className={styles.guideMnemonic}>
                      {cue || LESSON_PATTERNS[useMeter].mnemonic.join(" → ")}
                    </p>
                  </>}
              </>
            )}
          </div>
        )}
      </div>}

      {running && (
        <div className={styles.hud}>
          <span className={`mono-chip ${styles.big}`}>
            {phase === "countIn" ? `预备拍倒数 ${countdown}` : hideGuide ? "独立指挥"
              : studyPos ? studyPos.breath ? "休止" : studyPos.holding ? "延长"
                : `第 ${studyPos.group + 1} ${expressive ? "拍" : "组"} · ${studyPos.spot - studyPos.start + 1} / ${studyPos.size}`
              : `第 ${(beat! % useMeter) + 1} 拍`}
          </span>
          {phase === "running" && (
            <>
              <span className="mono-chip">第 {barsDone + 1} / {useBars} 小节</span>
              {!hideGuide && response && <span className={styles.voice}>{response}</span>}
              {mode === "exam" && <span className="mono-chip">已识别 {ictusCount} 拍</span>}
            </>
          )}
        </div>
      )}

      {mode === "exam" && phase === "running" && <OffsetMeter offsetMs={lastOffset} beatMs={60000 / useBpm} />}

      {error && <p className={styles.error}>{error}</p>}

      <div className={styles.actions}>
        {calibrating ? <>
          {calibration === "ready" ? <>
            <Button variant="primary" onClick={() => void begin(sourceRef.current)}>开始演奏</Button>
            <Button onClick={() => { sourceRef.current?.swapCalibration(); setHandStatus("已对调，举手确认方向"); }}>对调左右手</Button>
            <Button onClick={() => { sourceRef.current?.restartCalibration(); setCalibration("right"); }}>重新校准</Button>
          </> : <Button onClick={() => { sourceRef.current?.skipCalibration(); setCalibration("ready"); setHandStatus("请举手确认方向"); }}>跳过校准</Button>}
          <Button onClick={() => { cleanup(); setPhase("idle"); }}>取消</Button>
        </> : running ? (
          <Button onClick={() => finish()}>{mode === "exam" ? "提前结束考试" : lesson?.id === "finale" ? "提前结束演出" : phase === "countIn" ? "结束跟练" : "结束并评分"}</Button>
        ) : phase === "arming" ? (
          <Button onClick={() => {
            cleanup();
            setPhase("idle");
          }}>取消启动</Button>
        ) : (
          <>
            <Button variant="primary" onClick={start}>{mode === "exam" ? "重考本曲" : score || feedback || phase === "incomplete" ? "再来一次"
              : phase === "error" ? "重新启动" : expressive ? "开启摄像头校准" : "开启摄像头跟练"}</Button>
            {exam && <Button onClick={() => {
              setPhase("idle");
              setScore(null);
              setError("");
              exam.focusSelection();
            }}>换一首</Button>}
          </>
        )}
        <span className={styles.hint} role="status">
          {status}
        </span>
      </div>

      {!exam && <PracticeReplay active={active} />}
      {feedback && <PracticeFeedback {...feedback} />}
      {score && (mode === "exam" || !score.scorable ? <ScoreReport score={score} beatMs={60000 / useBpm} /> : (
        <>
          <PracticeFeedback total={score.total} evidence={`匹配 ${score.beats.matched} / ${score.beats.expected} 拍`}
            measures={score.dimensions.flatMap(({ label, score, detail, advice }) =>
              score === null ? [] : [{ label, score, detail, advice }])} />
          <details>
            <summary>查看逐拍数据</summary>
            <ScoreReport score={score} beatMs={60000 / useBpm} />
          </details>
        </>
      ))}
    </div>
  );
}

/**
 * 「刚才那一下」偏了多少 —— 一根指针，左边抢拍右边拖拍，中间那段是准。
 *
 * 学节拍靠的是**闭环**：打一下、立刻看到偏在哪边、下一拍改过来。一轮打完才给
 * 一个「平均晚了 60ms」是学不会的 —— 那时候人已经不记得是哪几下晚了。
 *
 * 刻度用拍长的百分比而不是固定毫秒：慢曲子里偏 60ms 几乎看不出来，快曲子里
 * 同样的 60ms 已经是四分之一拍。指针要和「听起来差多少」一致，不是和绝对时间一致。
 */
function OffsetMeter({ offsetMs, beatMs }: { offsetMs: number | null; beatMs: number }) {
  // 满量程 = 四分之一拍。再远就不是「偏了」而是「打错拍了」
  const full = beatMs * 0.25;
  const pos = offsetMs === null ? 0 : clampPct((offsetMs / full) * 50);
  // 免罚区和评分里的 TIMING 满分容差同源，别让指针说「准」而分数说「不准」
  const goodHalf = clampPct((Math.max(45, beatMs * 0.07) / full) * 50);
  return (
    <div className={styles.meter} aria-hidden>
      <div className={styles.meterTrack}>
        <span className={styles.meterGood} style={{ left: `${50 - goodHalf}%`, width: `${goodHalf * 2}%` }} />
        <span className={styles.meterCenter} />
        {offsetMs !== null && (
          <span className={styles.meterNeedle} style={{ left: `${50 + pos}%` }} />
        )}
      </div>
      <div className={styles.meterLabels}>
        <span>抢拍</span>
        <span className={styles.meterValue}>
          {offsetMs === null
            ? "等待落拍"
            : Math.abs(offsetMs) <= Math.max(45, beatMs * 0.07)
              ? "准"
              : `${offsetMs > 0 ? "晚" : "早"} ${Math.abs(offsetMs).toFixed(0)} 毫秒`}
        </span>
        <span>拖拍</span>
      </div>
    </div>
  );
}

const clampPct = (v: number) => Math.max(-50, Math.min(50, v));

/** A reference on the music clock, independent of camera input and scoring. */
function RightHandCue({ lesson, beat, meter }: { lesson: Lesson; beat: number | null; meter: Meter }) {
  const advanced = lesson.study && studyGesture(lesson.study, "right", beat ?? 0,
    1, beat === null ? lesson.study.steps[0] : undefined);
  const { pose, label } = advanced
    ? { pose: advanced, label: beat === null ? "手型准备" : advanced.cue }
    : practiceHand(lesson, meter, beat);
  return (
    <div className={styles.handCue} role="img" aria-label={`右手示范，${label}`}>
      <HandShapeDiagram left={false} curl={pose.curl} spread={pose.spread} tilt={pose.tilt} />
      <span>{label}</span>
    </div>
  );
}

function movementHint(lesson: Lesson, beat: number, meter: Meter): string {
  const p = beat % 8;
  switch (lesson.id) {
    case "articulation": return p < 4 ? "连奏 · 平滑带过" : "断奏 · 轻快回弹";
    case "tempo-change": return beat % (4 * meter) < 2 * meter ? "渐慢" : "渐快";
    case "one-beat": return "心里数三拍";
    default: return "";
  }
}
