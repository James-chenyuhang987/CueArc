import { BatonRunner } from "../../components/Baton/BatonRunner";
import { BatonLink } from "../../components/Baton/BatonSettings";
import { examChart } from "../../lib/baton/chart";
import { batonLesson } from "../../lib/baton/curriculum";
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
import { examSource } from "../../lib/teaching/pieceSources";
import { usePracticePiece } from "../../lib/teaching/usePracticePiece";
import { useAppStore } from "../../state/store";
import styles from "./ExamPage.module.css";

type CamState = "idle" | "starting" | "checking" | "ready" | "error";

/** 认到手之后再等这么久才判定「就绪」，避免一帧误检就报绿灯。 */
const CONFIRM_MS = 800;

/** 每次任选一首，使用该曲的固定速度、拍号和评分项。 */
export function ExamPage() {
  const stick = useAppStore(s => s.conductMode === "baton");
  const openLesson = useAppStore((s) => s.openLesson);
  const [selected, setSelected] = useState<ExamPiece>(EXAM_PIECES[0]);
  const [active, setActive] = useState(false);
  const selectedButton = useRef<HTMLButtonElement>(null);

  const [cam, setCam] = useState<CamState>("idle");
  const [camError, setCamError] = useState("");
  const [hands, setHands] = useState({ left: false, right: false, fps: 0 });
  const sourceRef = useRef<CameraIntentSource | null>(null);
  const cameraOpen = cam === "checking" || cam === "ready";

  // 选中哪一首就渲染哪一首。切曲目时上一首已经在缓存里，切回去是秒开。
  // 写谱的与真实曲目走的是两条不同的发起路径，但产出同形 —— 底下一律不分辨。
  const piece = usePracticePiece(examSource(selected));

  // 环境检查是同步的，不用开摄像头就知道结果 —— 先把「这台机器根本不行」挡在前面
  const envProblem = stick ? "" : !HandTracker.isSupported()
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
      if (src.disconnected) {
        stopCamera();
        setCamError("摄像头已断开。请重新连接并自检。");
        setCam("error");
        return;
      }
      const f = src.previewFrame(performance.now());
      const left = !!f?.left;
      const right = !!f?.right;
      setHands({ left, right, fps: f ? src.tracker.fps : 0 });
      if (left || right) {
        if (!seenSince) seenSince = performance.now();
        if (performance.now() - seenSince > CONFIRM_MS) setCam("ready");
      } else {
        seenSince = 0;
        setCam("checking");
      }
    }, 200);
    return () => clearInterval(id);
  }, [cameraOpen]);

  const startCamera = async () => {
    if (sourceRef.current) return;
    setCamError("");
    setCam("starting");
    const src = new CameraIntentSource();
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

  const dims = examDimensions(selected);
  const renderSetup = (start: () => void) => (
    <>
      <p className={styles.checkHint}>
        {cam === "ready" ? "已识别手部。听完预备拍再落手。" : "站到上半身和双手都能入镜的位置。"}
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
          onClick={() => {
            // 自检和正式考试共用一个摄像头，先释放再开始采集。
            stopCamera();
            start();
          }}
          disabled={piece.state !== "ready" || !piece.piece}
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
  );

  return (
    <div>
      {!(stick && active) && <PageHeader
        eyebrow="指挥教学"
        title="考试"
        meta={
          <>
            <span className="mono-chip">{EXAM_PIECES.length} 首任选 1 首</span>
            <span className="mono-chip">及格 {PASS_SCORE} · 优秀 {GOOD_SCORE}</span>
          </>
        }
      />}

      <div className={styles.body} data-playing={stick && active}>
        <div className={styles.grid}>
          <section className={styles.col}>
            <p className="eyebrow">选择曲目</p>
            <p className={styles.selectionHint} role="status">
              {active ? "考试进行中，结束后可换曲。" : "任选一首，完整演奏即可获得本次成绩。"}
            </p>
            <div className={styles.pieces} role="group" aria-label="考试选曲">
              {EXAM_PIECES.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  ref={p.id === selected.id ? selectedButton : undefined}
                  disabled={active}
                  className={`${styles.piece} ${selected.id === p.id ? styles.pieceActive : ""}`}
                  aria-pressed={selected.id === p.id}
                  onClick={() => setSelected(p)}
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

            {stick ? <p className={styles.pieceTests}>
              {selected.id === "exam-march" ? "四拍等长。第二拍向内，第三拍向外，末拍回中。下点后自然回弹。" :
                selected.id === "exam-waltz" ? "三拍连贯。逐渐增加挥幅，再跟随音乐慢慢收小。" :
                selected.id === "exam-lyric" ? "弱起时提腕，正拍落棒。每小节第一拍前做好预备，用挥幅带出强弱。" :
                "两大拍保持等长。随弦乐加入，加大下点的速度与转角。"}
            </p> : <details className={styles.criteria}>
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
            </details>}

            <p className={styles.covers}>
              复习课程　
              {selected.covers.map((id, i) => {
                const l = findLesson(id);
                if (!l) return null;
                return (
                  <span key={id}>
                    {i > 0 && "、"}
                    <button type="button" className={styles.link} onClick={() => openLesson(id)}>
                      {stick ? batonLesson(l).title : l.title}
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

          <section className={stick ? styles.stick : styles.col}>
            <p className="eyebrow">考试曲目 · {selected.title}</p>
            {stick ? piece.state === "ready" && piece.piece ? (
              <BatonRunner key={selected.id} kind="exam" chart={examChart(selected.id,piece.piece)}
                audio={{piece:piece.piece}} onActive={setActive}
                next={<Button onClick={() => {
                  selectedButton.current?.focus();
                  selectedButton.current?.scrollIntoView({block:"center"});
                }}>换一首</Button>} />
            ) : <>
              <BatonLink />
              {piece.state === "error" ? <div role="alert">
                <p className={styles.error}>{piece.error}</p>
                <Button onClick={piece.retry}>重新准备曲目</Button>
              </div> : <RenderBar progress={piece.progress} hint="正在准备曲目…" />}
            </> : envProblem ? <p className={styles.error}>{envProblem}</p> : (
              <PracticeRunner
                key={selected.id}
                meter={selected.meter}
                bpm={selected.bpm}
                rubric={selected.rubric}
                piece={piece.piece}
                exam={{
                  setup: renderSetup,
                  onActiveChange: setActive,
                  focusSelection: () => {
                    selectedButton.current?.focus({ preventScroll: true });
                    selectedButton.current?.scrollIntoView({ block: "center" });
                  },
                }}
              />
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
