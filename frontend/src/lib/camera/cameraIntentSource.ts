/**
 * 摄像头意图源：HandTracker + ConductingModel 组装成一个 IntentSource。
 *
 * 对 useConductor 而言，它和 IMU 源没有任何区别 —— 两者都只产出 ConductIntent。
 * 这正是 M4c 把手势解析拆成两层时预留的接口。
 */
import type { ConductIntent } from "../gesture";
import type { IntentSource, IntentSourceKind } from "../intentSource";
import type { Point } from "../teaching/patterns";
import { ConductingModel } from "./conductingModel";
import { HandTracker, STALE_FRAME_MS, type HandFrame } from "./handTracker";
import { visibleHands, type RecognitionRegion } from "./recognitionRegion";
import { calibratedFrame, TeachingHandTracker, type CalibrationStep, type TeachingHands } from "./teachingHands";
export type { CalibrationStep, TeachingHands } from "./teachingHands";

/**
 * 一帧的完整产出，给录制与评分用。
 *
 * `IntentSource` 的 `onIntent` 只给 ConductIntent —— 混音需要的就是这些。但评分
 * 还要坐标和「这一帧是不是拍点」，而 ConductIntent 里没有时间戳、轨迹也是 private。
 * 所以另开一条 `onSample`，混音路径完全不受影响。
 *
 * 只有摄像头源产出它：评分的六个维度里有三个需要手的位置，加速度计给不出来，
 * 所以教学与考试都只走摄像头（见 docs/M6_PLAN.md 里第 6 步为什么被砍掉）。
 */
export interface ConductSample {
  /** performance.now()，和 HandFrame.t 同源。 */
  t: number;
  intent: ConductIntent;
  /** 指挥视角坐标（x 左→右、y 下→上），与 lib/teaching/patterns.ts 同坐标系。 */
  beat: Point | null;
  beatSide?: "left" | "right" | null;
  bothVisible?: boolean;
  expr: Point | null;
  /** 这一帧是否**确认**了一个拍点。 */
  ictus: boolean;
  /**
   * 该拍点的真实时刻（拐角本身，不是确认它的这一帧）。没有拍点时为 null。
   *
   * 必须单独带出来：多边形拐角要等出边够长才敢认，确认得比实际晚约 120ms。
   * 拿 `t` 当拍点时刻的话，每一拍都会被系统性地记晚 120ms，评分会一致地
   * 判成「你在拖拍」—— 而人其实没拖。
   */
  ictusAt: number | null;
}

export class CameraIntentSource implements IntentSource {
  readonly kind: IntentSourceKind = "camera";
  readonly tracker = new HandTracker();
  readonly model: ConductingModel;
  private listeners: ((i: ConductIntent) => void)[] = [];
  private sampleListeners: ((s: ConductSample) => void)[] = [];
  private lastSeenIctusAt = 0;
  private region: RecognitionRegion = "full";
  private swapHands = false;
  private beatSide: "left" | "right" | null = null;
  private lastBeatHandAt = -Infinity;
  private lastSampleAt = -Infinity;
  private readonly liveScoring: boolean;
  /** 最近一帧的手部数据，供 UI 画骨架/状态用。 */
  lastFrame: HandFrame | null = null;

  readonly teachingHands?: TeachingHands;
  private readonly hands?: TeachingHandTracker;

  constructor(opts: { swapHands?: boolean; teachingHands?: TeachingHands; liveScoring?: boolean } = {}) {
    this.teachingHands = opts.teachingHands;
    this.liveScoring = !!opts.liveScoring;
    if (opts.teachingHands) this.hands = new TeachingHandTracker(opts.teachingHands);
    // Only the video preview is CSS-mirrored. Every live camera supplies raw pixels.
    this.swapHands = !this.hands && !!opts.swapHands;
    this.model = new ConductingModel({
      swapHands: this.swapHands, mirrored: false, strictHands: this.strictHands, liveScoring: this.liveScoring,
    });
  }

  private get strictHands(): boolean {
    return this.teachingHands === "left" || this.teachingHands === "both";
  }

  get calibration(): CalibrationStep {
    return this.hands?.step ?? "ready";
  }

  get calibrationProgress(): number {
    return this.hands?.progress ?? 0;
  }

  previewFrame(now: number): HandFrame | null {
    const frame = this.lastFrame;
    if (!frame || now - frame.t >= STALE_FRAME_MS) return null;
    const display = this.hands?.preview(frame, now) ?? frame;
    return display === frame ? frame : visibleHands(display, this.region);
  }

  restartCalibration(): void {
    if (!this.hands) return;
    this.hands.reset("right");
    this.resetMotion();
  }

  skipCalibration(): void {
    if (!this.hands || this.calibration === "ready") return;
    this.hands.reset("ready");
    this.resetMotion();
  }

  swapCalibration(): void {
    if (!this.strictHands || this.calibration !== "ready") return;
    this.hands?.swapDirection();
    this.resetMotion();
  }

  setOptions(opts: { swapHands: boolean }): void {
    if (this.hands) return;
    if (opts.swapHands !== undefined && this.swapHands !== opts.swapHands) {
      this.swapHands = opts.swapHands;
      this.resetMotion();
    }
    this.model.setOptions({ swapHands: opts.swapHands });
  }

  setRegion(region: RecognitionRegion): void {
    if (this.region === region) return;
    this.region = region;
    this.resetMotion();
  }

  private resetMotion(): void {
    this.model.reset();
    this.lastSeenIctusAt = 0;
    this.lastFrame = null;
    this.beatSide = null;
    this.lastBeatHandAt = -Infinity;
    this.lastSampleAt = -Infinity;
  }

  setBaseBpm(bpm: number): void {
    this.model.setBaseBpm(bpm);
  }

  start(): Promise<void> {
    this.tracker.onFrame(this.readFrame);
    const opening = this.tracker.start();
    if (!this.hands) return opening;
    return opening.then(() => {
      this.hands?.useCamera(this.tracker.deviceId);
    });
  }

  private readFrame = (raw: HandFrame): void => {
    const resolved = this.hands?.resolve(raw) ?? calibratedFrame(raw, this.tracker.deviceId);
    const preview = visibleHands(resolved, this.region);
    if (this.calibration !== "ready") return;
    // An idle right hand can explain a missing left hand in the preview.
    // It must never drive the music, beat detector or score in a left-only lesson.
    const frame = this.teachingHands === "left" && preview.right ? { ...preview, right: null } : preview;
    const primary = this.swapHands ? "left" : "right";
    const secondary = this.swapHands ? "right" : "left";
    const side = frame[primary] ? primary : !this.strictHands && frame[secondary] ? secondary : null;
    // Clearing the old hand's trajectory avoids inventing a beat on re-entry or handoff.
    if (this.beatSide && (this.region !== "full" || this.teachingHands || this.sampleListeners.length)) {
      const crossedBoundary = this.region !== "full" && resolved[this.beatSide] && !frame[this.beatSide];
      const changedHand = side && side !== this.beatSide;
      if (crossedBoundary || changedHand || frame.t - this.lastBeatHandAt > 360) this.resetMotion();
    }
    if (side) {
      this.beatSide = side;
      this.lastBeatHandAt = frame.t;
    }
    this.lastFrame = preview;
    // 一只手都没看到时不产出意图 —— 让 useConductor 的「无数据」检测接管，
    // 而不是喂一串空意图把音量悄悄压下去。
    // 双手跟练显式记录遮挡，评分可跳过缺失区间。
    if (!this.strictHands && !frame.left && !frame.right) return;
    // 有采样时间时扣除摄像头排队延迟，预览超时仍以收到帧的时间计算。
    const captured = frame.capturedAt;
    const t = this.liveScoring && captured != null && captured > 0 && captured > this.lastSampleAt
      && captured <= frame.t && frame.t - captured <= 120 ? captured : frame.t;
    this.lastSampleAt = t;
    const intent = this.model.read(t === frame.t ? frame : { ...frame, t });
    this.listeners.forEach((cb) => cb(intent));

    if (this.sampleListeners.length) {
      // 拍点靠 lastIctusAt 变没变来判断，不是靠 beatPulse 的大小 ——
      // 脉冲有 200ms 衰减尾巴，用阈值判会把同一个拍点连报好几帧。
      const ictus = this.model.lastIctusAt > 0 && this.model.lastIctusAt !== this.lastSeenIctusAt;
      if (ictus) this.lastSeenIctusAt = this.model.lastIctusAt;
      const view = this.model.lastView;
      const ictusAt = ictus ? this.model.lastIctusAt : null;
      this.sampleListeners.forEach((cb) =>
        cb({ t, intent, beat: view.beat, beatSide: side, expr: view.expr, bothVisible: !!(frame.left && frame.right), ictus, ictusAt }),
      );
    }
  };

  stop(): void {
    this.tracker.stop();
    this.hands?.reset();
    this.resetMotion();
    this.listeners = [];
    this.sampleListeners = [];
  }

  onIntent(cb: (intent: ConductIntent) => void): void {
    this.listeners.push(cb);
  }

  /** 录制与评分用。混音只关心 ConductIntent，那条路走 onIntent。 */
  onSample(cb: (s: ConductSample) => void): void {
    this.sampleListeners.push(cb);
  }
}
