import { useEffect, useRef, useState } from "react";
import { Button } from "../../components/Button/Button";
import { CameraPreview } from "../../components/CameraPreview/CameraPreview";
import { PageHeader } from "../../components/PageHeader/PageHeader";
import { LatencyCalibration } from "../../components/LatencyCalibration/LatencyCalibration";
import { PracticeRunner } from "../../components/PracticeRunner/PracticeRunner";
import { RenderBar } from "../../components/RenderBar/RenderBar";
import { CameraIntentSource } from "../../lib/camera/cameraIntentSource";
import { HandTracker } from "../../lib/camera/handTracker";
import { findLesson } from "../../lib/teaching/curriculum";
import {
  EXAM_PIECES, GOOD_SCORE, PASS_SCORE, examBars, examDimensions, examDurationSec, type ExamPiece,
} from "../../lib/teaching/exam";
import { buildSpec } from "../../lib/teaching/piece";
import type { SessionScore } from "../../lib/teaching/scoring";
import { usePracticePiece } from "../../lib/teaching/usePracticePiece";
import { useAppStore } from "../../state/store";
import styles from "./ExamPage.module.css";

/**
 * 「考试」：用固定的曲目给用户打分，摄像头采集。
 *
 * 和「课程」里的跟练分开，是因为**可比性**：练习曲跟着本课的拍号速度走，换一课
 * 就换一首，分数没法横向比；考试用同一批曲目、同一个速度，分数才有意义。
 *
 * 「固定」不是靠往仓库里塞音频文件，而是靠 `exam.ts` 里写死的曲目规格 +
 * 后端可复现的写谱渲染（见 `backend/practice.py`）。所以这三首曲子不需要配密钥、
 * 不需要联网，第一次考的时候渲染几秒，之后永远秒开。
 *
 * 考前**先自检再开考**：环境检查、开摄像头、认手、看帧率。考到一半发现摄像头
 * 认不到手，那一次就白考了。
 */

type CamState = "idle" | "starting" | "checking" | "ready" | "error";

/** 认到手之后再等这么久才判定「就绪」，避免一帧误检就报绿灯。 */
const CONFIRM_MS = 800;

export function ExamPage() {
  const openLesson = useAppStore((s) => s.openLesson);
  const [selected, setSelected] = useState<ExamPiece>(EXAM_PIECES[0]);
  const [examing, setExaming] = useState(false);
  const [result, setResult] = useState<SessionScore | null>(null);

  const [cam, setCam] = useState<CamState>("idle");
  const [camError, setCamError] = useState("");
  const [hands, setHands] = useState({ left: false, right: false, fps: 0 });
  const sourceRef = useRef<CameraIntentSource | null>(null);
  const cameraOpen = cam === "checking" || cam === "ready";

  // 选中哪一首就渲染哪一首。切曲目时上一首已经在缓存里，切回去是秒开。
  // 写谱的与真实曲目走的是两条不同的发起路径，但产出同形 —— 底下一律不分辨。
  const piece = usePracticePiece(
    selected.source.kind === "spec"
      ? {
          kind: "spec",
          spec: buildSpec(selected.source.music, {
            meter: selected.meter, bpm: selected.bpm, id: selected.id,
          }),
        }
      : { kind: "repertoire", id: selected.source.id },
  );

  // 环境检查是同步的，不用开摄像头就知道结果 —— 先把「这台机器根本不行」挡在前面
  const envProblem = !HandTracker.isSupported()
    ? "请用支持摄像头的浏览器打开考试。"
    : !HandTracker.isSecureContextOk()
      ? "请用本机地址或 HTTPS 打开 CueArc 后再启用摄像头。"
      : "";

  useEffect(() => {
    return () => {
      sourceRef.current?.stop();
      sourceRef.current = null;
    };
  }, []);

  // 摄像头开着时轮询状态。用轮询而不是每帧回调：这里只是给人看的指示灯，
  // 30fps 刷新一个「已认到手」的绿点没有意义，反而每帧都触发 React 重渲染。
  useEffect(() => {
    if (!cameraOpen) return;
    let seenSince = 0;
    const id = setInterval(() => {
      const src = sourceRef.current;
      if (!src) return;
      const f = src.lastFrame;
      const left = !!f?.left;
      const right = !!f?.right;
      setHands({ left, right, fps: src.tracker.fps });
      if (left || right) {
        if (!seenSince) seenSince = performance.now();
        if (performance.now() - seenSince > CONFIRM_MS) setCam("ready");
      } else {
        seenSince = 0;
      }
    }, 200);
    return () => clearInterval(id);
  }, [cameraOpen]);

  const startCamera = async () => {
    if (sourceRef.current) return;
    setCamError("");
    setCam("starting");
    const src = new CameraIntentSource({ mirrored: true });
    sourceRef.current = src;
    try {
      await src.start();
    } catch (e) {
      if (sourceRef.current !== src) return;
      src.stop();
      sourceRef.current = null;
      setCamError(e instanceof Error ? e.message : String(e));
      setCam("error");
      return;
    }
    if (sourceRef.current === src) setCam("checking");
  };

  const stopCamera = () => {
    sourceRef.current?.stop();
    sourceRef.current = null;
    setCamError("");
    setHands({ left: false, right: false, fps: 0 });
    setCam("idle");
  };

  const pickPiece = (p: ExamPiece) => {
    if (examing) return; // 考到一半换卷子就没有可比性了
    setSelected(p);
    setResult(null);
  };

  const beginExam = () => {
    // 自检占着摄像头，考试要自己开一路 —— 同一个设备开两次会失败
    stopCamera();
    setResult(null);
    setExaming(true);
  };

  const dims = examDimensions(selected);
  const verdict =
    result === null ? null : result.total >= GOOD_SCORE ? "优秀" : result.total >= PASS_SCORE ? "及格" : "不及格";

  return (
    <div>
      <PageHeader
        eyebrow="指挥教学"
        title="考试"
        meta={
          <>
            <span className="mono-chip">{EXAM_PIECES.length} 首曲目</span>
            <span className="mono-chip">及格 {PASS_SCORE} · 优秀 {GOOD_SCORE}</span>
          </>
        }
      />

      <div className={styles.body}>
        <div className={styles.grid}>
          <section className={styles.col}>
            <p className="eyebrow">选择曲目</p>
            <div className={styles.pieces}>
              {EXAM_PIECES.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  disabled={examing && p.id !== selected.id}
                  className={`${styles.piece} ${selected.id === p.id ? styles.pieceActive : ""}`}
                  aria-pressed={selected.id === p.id}
                  onClick={() => pickPiece(p)}
                >
                  <div className={styles.pieceHead}>
                    <span className={styles.pieceTitle}>{p.title}</span>
                    <span className="mono-chip">{p.levelLabel}</span>
                  </div>
                  <div className={styles.pieceMeta}>
                    <span className="mono-chip">
                      {p.meter}/4 · {p.bpm} BPM
                    </span>
                    <span className="mono-chip">{examBars(p)} 小节 · {examDurationSec(p)} 秒</span>
                    {p.source.kind === "repertoire" && (
                      <span className={`mono-chip ${styles.realWork}`}>作品选段</span>
                    )}
                  </div>
                </button>
              ))}
            </div>

            {/*
              力度来源只在**已经知道**的时候说。曲子还没准备好时 dynamicsSource
              是 undefined，那时候写「力度取自乐谱」就是在断言一件没核实的事 ——
              而这一首恰好相反，它的力度是推导的。
            */}
            {selected.source.kind === "repertoire" && (
              <p className={styles.provenance}>
                作品属公有领域。乐谱来自 Mutopia Project（CC0）。
                {piece.piece?.dynamicsSource === "derived" &&
                  " 本次考试的力度依据配器估算。"}
                {piece.piece?.dynamicsSource === "score" && " 力度取自乐谱。"}
              </p>
            )}

            <details className={styles.criteria}>
              <summary>《{selected.title}》的评分要点</summary>
              <p className={styles.pieceTests}>{selected.tests}</p>
              <ul className={styles.dims}>
                {dims.map((d) => (
                  <li key={d.key}>
                    <div className={styles.dimHead}>
                      <span className={styles.dimLabel}>{d.label}</span>
                      <span className="mono-chip">{Math.round(d.weight * 100)}%</span>
                    </div>
                    <p className={styles.dimHow}>{d.how}</p>
                  </li>
                ))}
              </ul>
            </details>

            <p className={styles.covers}>
              复习课程　
              {selected.covers.map((id, i) => {
                const l = findLesson(id);
                if (!l) return null;
                return (
                  <span key={id}>
                    {i > 0 && "、"}
                    <button type="button" className={styles.link} onClick={() => openLesson(id)}>
                      {l.title}
                    </button>
                  </span>
                );
              })}
            </p>

            {piece.state === "ready" && piece.piece && (
              <p className={styles.covers}>
                <a className={styles.link} href={piece.piece.midiUrl} download>
                  下载 MIDI 乐谱
                </a>
              </p>
            )}
          </section>

          <section className={styles.col}>
            {envProblem ? (
              <>
                <p className="eyebrow">摄像头自检</p>
                <p className={styles.error}>{envProblem}</p>
              </>
            ) : examing ? (
              <>
                <p className="eyebrow">考试曲目 · 《{selected.title}》</p>
                <PracticeRunner
                  mode="exam"
                  meter={selected.meter}
                  bpm={selected.bpm}
                  rubric={selected.rubric}
                  piece={piece.piece}
                  onScored={setResult}
                />
                {verdict && (
                  <p className={`${styles.verdict} ${result!.total >= PASS_SCORE ? styles.pass : styles.fail}`}>
                    {verdict} · {result!.total} 分
                  </p>
                )}
                <div className={styles.camActions}>
                  <Button onClick={() => setExaming(false)}>退出考试</Button>
                </div>
              </>
            ) : (
              <>
                <p className="eyebrow">摄像头自检</p>
                <p className={styles.checkHint}>
                  站到上半身和双手都能入镜的位置。
                </p>

                <CameraPreview
                  source={cameraOpen ? sourceRef.current : null}
                  swapHands={false}
                  placeholder={cam === "starting" ? "正在打开摄像头…" : "打开摄像头后可预览手部位置"}
                />

                <div className={styles.checks}>
                  <Check on={cameraOpen} label="摄像头已打开" />
                  <Check on={hands.right} label="右手（打拍）" />
                  <Check on={hands.left} label="左手（表情）" />
                  <Check on={hands.fps >= 20} label={`${hands.fps} 帧/秒（建议至少 20）`} />
                  {piece.state === "ready" && <Check on label="曲目就绪" />}
                </div>

                {/*
                  真实乐曲首次要逐声部渲十几条音轨，几十秒。这段时间里用户完全可以
                  接着做摄像头自检和延迟校准 —— 前提是他知道曲子在动而不是卡住了。
                */}
                {piece.state === "preparing" && (
                  <RenderBar progress={piece.progress} hint="正在准备曲目…" />
                )}

                {camError && <p className={styles.error}>{camError}</p>}
                {piece.state === "error" && <p className={styles.error}>{piece.error}</p>}

                <div className={styles.camActions}>
                  {cam === "idle" || cam === "error" ? (
                    <Button variant="primary" onClick={startCamera}>
                      打开摄像头自检
                    </Button>
                  ) : (
                    <Button onClick={stopCamera}>关闭摄像头</Button>
                  )}
                  <Button
                    variant="primary"
                    onClick={beginExam}
                    disabled={piece.state !== "ready"}
                    title={piece.state === "ready" ? undefined : "曲目准备好后可开始考试"}
                  >
                    开始考试
                  </Button>
                  {piece.state === "error" && (
                    <Button onClick={piece.retry}>重新准备曲目</Button>
                  )}
                </div>

                <p className="eyebrow" style={{ marginTop: 26 }}>音画延迟校准</p>
                <p className={styles.checkHint}>
                  使用无线耳机或外接音箱时，可先校准。
                </p>
                <LatencyCalibration compact />


              </>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

function Check({ on, label }: { on: boolean; label: string }) {
  return (
    <div className={`${styles.check} ${on ? styles.checkOn : ""}`}>
      <span className={styles.dot} />
      {label}
    </div>
  );
}
