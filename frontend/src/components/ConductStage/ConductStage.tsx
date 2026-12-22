import type { CSSProperties } from "react";
import { gradeText, type ExpressionResult, type Verdict } from "../../lib/conductJudge";
import { sides } from "../../lib/camera/dualBeat";
import type { DualFeedback } from "../../lib/dualJudge";
import { CameraPreview } from "../CameraPreview/CameraPreview";
import type { CameraIntentSource } from "../../lib/camera/cameraIntentSource";
import type { RecognitionRegion } from "../../lib/camera/recognitionRegion";
import { OrchestraScene } from "../OrchestraScene/OrchestraScene";
import type { ConductMode } from "../../lib/conductMode";
import { roleNames } from "../../lib/musicLabels";
import type { InstrumentRole } from "../../lib/gesture";
import styles from "./ConductStage.module.css";
import { ConductGuide } from "../ConductGuide/ConductGuide";
import { ConductRecap } from "./ConductRecap";
import type { FormationSection } from "../../lib/api";
import type { LiveReport } from "../../lib/cubanaJudge";
import type { MeterTimeline } from "../../lib/meter";

/**
 * 指挥台：占满整屏宽度的一块，指挥时该看的东西全在这里面。
 *
 * ## 为什么要铺满整屏
 *
 * 指挥时人是站着的、手在动、眼睛离屏幕一两米。这个距离上，一列 14px 宽、140px
 * 高的音量条基本等于不存在 —— 原来的四条音量条挤在页面正中央、一根手指就能盖住。
 * 而指挥恰恰是**余光**在工作：视线要跟着自己的手走，界面只能靠画面边缘的明暗
 * 变化传信息。所以音量条搬到屏幕最左最右两条边、拉到整屏高，拍点确认闪的是整块
 * 屏幕的边框。这些都是余光看得见的东西。
 *
 * ## 音量条为什么是这个左右顺序
 *
 * 摄像头画面里画着席位分区线（见 `CameraPreview` 的 `ZONES`）：主旋律在左
 * (x=0.16)、和声居中 (0.5)、低音在右 (0.84)。所以最外侧那两条留给主旋律（最左）
 * 和低音（最右）——**手往哪边指，哪边的边条就亮**，位置对得上。和声在正中、节奏
 * 跟拍点走没有方位，两者放内侧。
 *
 * ## 两个「拍」不是一回事，所以分开显示
 *
 * - **乐曲的拍**（左上角的实时指导）：曲子现在放到第几小节第几拍，来自播放位置。
 * - **你打的拍**（整块屏幕闪一下）：手势解析确认了一个拍点，来自 `beatCount`。
 *
 * 两者对齐的时候就是跟上了。合成一个显示的话，这件最要紧的事恰恰看不出来。
 */

/** 外侧 → 内侧。最外那条对应画面里最靠边的那个席位区。 */
const LEFT_RAIL: InstrumentRole[] = ["melody", "harmony"];
const RIGHT_RAIL: InstrumentRole[] = ["rhythm", "bass"];

interface Props {
  mode: ConductMode;
  region: RecognitionRegion;
  running: boolean;
  phase: "prepare" | "play" | "release";
  /** 摄像头模式的意图源；没开摄像头时传 null，预览会显示占位文字。 */
  camera: CameraIntentSource | null;
  swapHands: boolean;
  dualBeat: boolean;
  hands: DualFeedback;
  roleActivation: Record<InstrumentRole, number>;
  dynamics: number;
  /** 相对基准速度的倍率。 */
  tempo: number;
  baseBpm: number;
  timeline: MeterTimeline;
  calibration: number;
  verdict: Verdict | null;
  showVerdict: boolean;
  onCloseRecap?: () => void;
  expressionResult: ExpressionResult | null;
  tracking: boolean;
  /** 用户打完的拍数，每确认一拍 +1。只用它的「变没变」。 */
  beatCount: number;
  /** 画面中央该说的一句话。调用方按状态给（它才知道手机接没接进来）。 */
  hint: string;
  sections?: FormationSection[];
  liveReport?: LiveReport | null;
  leftVisible?: boolean;

}

function Meter({ role, level }: { role: InstrumentRole; level: number }) {
  const pct = Math.round(Math.min(1, Math.max(0, level)) * 100);
  return (
    <div className={styles.meter}>
      <div className={styles.meterTrack}>
        <div className={styles.meterFill} style={{ height: `${pct}%` }} />
      </div>
      <span className={styles.meterLabel}>{roleNames[role]}</span>
    </div>
  );
}

function JudgeCard({ verdict, show, bpm, ready, hand }: {
  verdict: Verdict | null; show: boolean; bpm: number; ready: string; hand?: string;
}) {
  const showResult = show && verdict;
  return (
    <div className={styles.judge} aria-label={(hand ?? "") + "挥拍判定"} data-grade={showResult ? verdict.grade : "ready"}>
      <div className={styles.judgeTop}>
        <span>{hand ?? bpm + " BPM"}</span>
        {verdict && <b>{verdict.combo} 连击</b>}
      </div>
      {showResult ? (
        <div role="status" aria-atomic="true" key={verdict.serial} className={styles.result}
          data-judgment={verdict.grade} data-serial={verdict.serial}>
          <div className={styles.burst} aria-hidden="true">
            <i /><i /><i /><i />
          </div>
          <strong>{gradeText[verdict.grade]}</strong>
          <span>{!hand && "刚才 · "}{verdict.signature} 第 {verdict.inBar} {verdict.unit}</span>
          {verdict.hint !== "正拍" && <span className={styles.reason}>{verdict.hint}
            {verdict.offsetMs != null && (verdict.hint === "偏早" || verdict.hint === "偏晚") &&
              <span className={styles.offset}> {Math.abs(verdict.offsetMs)} ms</span>}
          </span>}
          {verdict.previousMisses.map(beat => (
            <small key={beat.serial} data-omission={beat.serial}>漏拍 · {beat.signature} 第 {beat.inBar} {beat.unit}</small>
          ))}
        </div>
      ) : <span className={styles.ready} role="status">{ready}</span>}
      {verdict && (
        <div className={styles.history} aria-label={"最近挥拍 " + verdict.recent.map(g => gradeText[g]).join("、")}>
          {verdict.recent.map((g, i) => <i key={i} data-mark={g} />)}
        </div>
      )}
    </div>
  );
}

export function ConductStage({
  mode, region, running, phase, camera, swapHands, dualBeat, hands, roleActivation, dynamics,
  tempo, baseBpm, timeline, beatCount, liveReport, leftVisible, hint, sections, calibration, verdict, showVerdict, tracking, expressionResult, onCloseRecap,
}: Props) {
  const level = (role: InstrumentRole) => roleActivation[role] * dynamics;
  const bpm = Math.round(baseBpm * tempo);
  const left = camera?.conductingLeft ?? swapHands;
  const required = camera?.requiresBeatHand ? left ? "左手" : "右手" : "手掌";
  const target = region === "left" ? "左半屏" : region === "right" ? "右半屏" : "画面";
  const prompt = phase === "release" ? "收拍 · 等余音结束" : phase === "prepare" ? "预备 · 不计分" : null;
  const ready = !tracking
    ? mode === "camera" ? `请将${required}移入${target}` : "等待手机动作"
    : timeline.excerpt?.id === "cubana" ? "听乐句，落腕回弹" : verdict ? "跟随光点继续" : "落手回弹起拍";

  return (
    <div
      className={`${styles.stage} ${running ? styles.stageLive : ""}`}
      // 力度直接驱动整块的辉光。手挥大一点整个屏幕就亮一点 —— 这是余光唯一
      // 读得到的「我现在给的力度」，比任何数字都快。
      style={{ "--dyn": dynamics } as CSSProperties}
    >
      {/*
        拍点提示：整块屏幕的边框闪一下。
        用 key 强制换节点来重放动画 —— 同一个节点上改 class 的话，两拍打得快时
        第二拍的动画不会从头开始（浏览器认为它已经在跑了），快速段落里就没反馈了。
      */}
      {running && beatCount > 0 && (
        <span key={beatCount} className={styles.beatFlash} aria-hidden="true" />
      )}

      <div className={styles.rail}>
        {LEFT_RAIL.map((r) => <Meter key={r} role={r} level={level(r)} />)}
      </div>

      <div className={styles.center}>
        <div className={styles.viewport}>
          {mode === "camera" ? (
            <CameraPreview
              source={camera}
              swapHands={swapHands}
              sceneRegion={region}
              cue={running ? beatCount : undefined}
              height="100%"
              quiet
              placeholder={onCloseRecap ? "" : hint}
            />
          ) : (
            <div className={styles.pulse}>
              <OrchestraScene region="full" cue={running ? beatCount : undefined} />
              {/*
                电脑模式下没有画面可看：手机给的是姿态和加速度，没有「手在哪儿」
                这回事，画一条轨迹出来就是编的。所以这里只呈现引擎**真的**收到的
                东西 —— 力度（光晕大小）和拍点（闪一下）。
              */}
              <div
                className={styles.pulseHalo}
                style={{ transform: `scale(${0.55 + dynamics * 0.85})`, opacity: 0.2 + dynamics * 0.65 }}
              />
              <div className={styles.pulseCore} />
              {!onCloseRecap && !running && <span className={styles.pulseHint}>{hint}</span>}
            </div>
          )}

          {onCloseRecap ? <ConductRecap liveReport={liveReport} stats={verdict} hands={hands} dualBeat={dualBeat} camera={mode === "camera"} onClose={onCloseRecap} /> :
            <ConductGuide leftVisible={leftVisible} level={dynamics} timeline={timeline} running={running} sections={sections} expressionResult={tracking ? expressionResult : null}
              swapHands={left} dualBeat={dualBeat} calibration={calibration} />}

          {running && (dualBeat ? (
            <div className={styles.dualJudge} aria-label="双手挥拍判定">
              <div className={styles.pairTempo}>{bpm} BPM</div>
              {sides.map(side => {
                const state = hands[side];
                const handPrompt = !tracking || !state.tracked ? "请移入" + target
                  : state.verdict ? "跟随光点" : "落手回弹";
                return <JudgeCard key={side} hand={side === "left" ? "左手" : "右手"} bpm={bpm}
                  show={tracking && state.visible} verdict={state.verdict} ready={prompt ?? handPrompt} />;
              })}
            </div>
          ) : <JudgeCard bpm={bpm} show={tracking && showVerdict} verdict={verdict} ready={prompt ?? ready} />)}
        </div>
      </div>

      <div className={styles.rail}>
        {RIGHT_RAIL.map((r) => <Meter key={r} role={r} level={level(r)} />)}
      </div>
    </div>
  );
}
