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
import { DualBeat, sides, type BeatSide, type DualSample } from "./dualBeat";
import { HandTracker, STALE_FRAME_MS, type HandFrame } from "./handTracker";
import { visibleHands, type RecognitionRegion } from "./recognitionRegion";
import { calibratedFrame, TeachingHandTracker, type CalibrationStep, type TeachingHands } from "./teachingHands";
export type { CalibrationStep, TeachingHands } from "./teachingHands";

const SEPARATE_PALMS = .08;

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
  exprSpread?: number;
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
  /** 现场双手模式专用。两侧均为实际观测，缺失侧为空。 */
  dual?: DualSample;
}

export class CameraIntentSource implements IntentSource {
  readonly kind: IntentSourceKind = "camera";
  readonly tracker = new HandTracker();
  readonly model: ConductingModel;
  private listeners: ((i: ConductIntent) => void)[] = [];
  private sampleListeners: ((s: ConductSample) => void)[] = [];
  private trackingReset?: (side?: BeatSide) => void;
  private duo?: DualBeat;
  private baseBpm?: number;
  private lastSeenIctusAt = 0;
  private region: RecognitionRegion = "full";
  private swapHands = false;
  private beatSide: "left" | "right" | null = null;
  private lastBeatHandAt = -Infinity;
  private lastSampleAt = -Infinity;
  private readonly liveScoring: boolean;
  readonly fixedRoles: boolean;
  private readonly liveHands?: TeachingHandTracker;
  private paired = false;
  private lastPairAt = -Infinity;
  /** 最近一帧的手部数据，供 UI 画骨架/状态用。 */
  lastFrame: HandFrame | null = null;

  readonly teachingHands?: TeachingHands;
  private readonly hands?: TeachingHandTracker;

  constructor(opts: { fixedRoles?: boolean; swapHands?: boolean; teachingHands?: TeachingHands; liveScoring?: boolean; dualBeat?: boolean } = {}) {
    this.teachingHands = opts.teachingHands;
    this.fixedRoles = !!opts.fixedRoles;
    this.liveScoring = !!opts.liveScoring;
    if (opts.teachingHands) this.hands = new TeachingHandTracker(opts.teachingHands);
    else if (this.liveScoring) {
      // 只复用身份追踪，现场无需再做课堂的两步校准。
      this.liveHands = new TeachingHandTracker("both");
      this.liveHands.reset("ready");
    }
    // Only the video preview is CSS-mirrored. Every live camera supplies raw pixels.
    this.swapHands = !this.hands && !!opts.swapHands;
    this.model = new ConductingModel({
      swapHands: this.swapHands, mirrored: false, strictHands: this.strictHands, liveScoring: this.liveScoring,
    });
    if (opts.dualBeat) this.setDualBeat(true);
  }

  private get strictHands(): boolean {
    return this.fixedRoles || this.teachingHands === "left" || this.teachingHands === "both";
  }

  get disconnected(): boolean {
    return this.tracker.disconnected;
  }

  /** 双手已经分工后，即使打拍手暂时被遮住，也不能拿表情手补拍。 */
  get requiresBeatHand(): boolean {
    return !!this.duo || this.strictHands || this.paired || (this.liveScoring && this.swapHands);
  }

  get dualBeat() { return !!this.duo; }

  beatTime(side: BeatSide) {
    return this.duo ? this.duo[side].model.lastIctusAt : this.model.lastIctusAt;
  }

  setDualBeat(enabled: boolean) {
    if (!this.liveScoring || this.hands || enabled === !!this.duo) return;
    // 先清掉旧主手，等新模式就绪后再统一通知一次，避免重复重置舞台。
    this.beatSide = null;
    this.resetMotion();
    this.duo = enabled ? new DualBeat() : undefined;
    if (this.baseBpm !== undefined) this.duo?.setBaseBpm(this.baseBpm);
    this.paired = false;
    this.lastPairAt = -Infinity;
    this.trackingReset?.();
  }

  /** 单手指挥允许另一只手先起拍，示范也要跟随实际打拍的那一侧。 */
  get conductingLeft(): boolean {
    return this.requiresBeatHand || !this.beatSide ? this.swapHands : this.beatSide === "left";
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

  // 只纠正相机给出的左右标签，打拍的职责始终在实际右手。
  correctLabels() {
    if (!this.fixedRoles) return;
    this.liveHands?.swapDirection();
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
    if (this.duo) {
      if (this.lastFrame) {
        const visible = visibleHands(this.lastFrame, region);
        for (const side of sides) {
          if (!visible[side] && this.duo[side].reset()) this.trackingReset?.(side);
        }
        this.lastFrame = visible;
      }
      return;
    }
    // 半屏只改变识别范围，已经分工的两只手不能因为其中一只在暗区就交换职责。
    this.lastPairAt = -Infinity;
    if (this.liveScoring && this.lastFrame && this.beatSide) {
      const visible = visibleHands(this.lastFrame, region);
      // 打拍手一直处于亮区时，保留落手到回弹之间的轨迹。
      if (visible[this.beatSide]) {
        this.lastFrame = visible;
        return;
      }
    }
    this.resetMotion();
  }

  private resetMotion(): void {
    const wasTracking = this.beatSide !== null;
    this.model.reset();
    this.duo?.reset();
    this.lastSeenIctusAt = 0;
    this.lastFrame = null;
    this.beatSide = null;
    this.lastBeatHandAt = -Infinity;
    this.lastSampleAt = -Infinity;
    if (wasTracking) this.trackingReset?.();
  }

  setBaseBpm(bpm: number): void {
    this.baseBpm = bpm;
    this.duo?.setBaseBpm(bpm);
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

  /** 单手快速折返时，模型偶尔把同一手掌报两次。只续接已知手别，不猜测交叉的双手。 */
  private singlePalm(frame: HandFrame): HandFrame {
    if (!this.beatSide || this.paired || frame.t - this.lastBeatHandAt > STALE_FRAME_MS) return frame;
    const hand = frame[this.beatSide];
    const other = frame.duplicate ?? frame[this.beatSide === "left" ? "right" : "left"];
    if (!hand || !other || Math.hypot(hand.x - other.x, hand.y - other.y) >= SEPARATE_PALMS) return frame;
    const palm = frame.duplicate && other.score > hand.score ? other : hand;
    return { t: frame.t, capturedAt: frame.capturedAt, left: null, right: null, [this.beatSide]: palm };
  }

  private sampleTime(frame: HandFrame) {
    const captured = frame.capturedAt;
    const t = this.liveScoring && captured != null && captured > 0 && captured > this.lastSampleAt
      && captured <= frame.t && frame.t - captured <= 120 ? captured : frame.t;
    this.lastSampleAt = t;
    return t;
  }

  private readFrame = (raw: HandFrame): void => {
    let calibrated = this.hands?.resolve(raw) ?? calibratedFrame(raw, this.tracker.deviceId);
    // 两个近乎重合的检测框无法可靠区分左右手。沿用短暂遮挡的处理，不给同一掌记两次。
    const first = calibrated.left ?? calibrated.right;
    const second = calibrated.duplicate ?? (calibrated.left ? calibrated.right : null);
    if ((this.duo || this.fixedRoles) && first && second
      && Math.hypot(first.x - second.x, first.y - second.y) < SEPARATE_PALMS) {
      calibrated = { t: raw.t, capturedAt: raw.capturedAt, left: null, right: null };
    }
    const resolved = this.liveHands?.resolve(this.singlePalm(calibrated)) ?? calibrated;
    const preview = visibleHands(resolved, this.region);
    if (this.calibration !== "ready") return;
    if (this.duo) {
      const t = this.sampleTime(preview);
      this.lastFrame = preview;
      const pair = this.duo.read(preview, resolved, t, side => this.trackingReset?.(side));
      if (!pair) return;
      this.sampleListeners.forEach(cb => cb({ ...pair, t, beat: null, expr: null, ictus: false, ictusAt: null }));
      this.listeners.forEach(cb => cb(pair.intent));
      return;
    }
    // An idle right hand can explain a missing left hand in the preview.
    // It must never drive the music, beat detector or score in a left-only lesson.
    const frame = this.teachingHands === "left" && preview.right ? { ...preview, right: null } : preview;
    const primary = this.swapHands ? "left" : "right";
    const secondary = this.swapHands ? "right" : "left";
    if (this.liveScoring && frame.left && frame.right
      && Math.hypot(frame.left.x - frame.right.x, frame.left.y - frame.right.y) >= SEPARATE_PALMS) {
      // 连续两次见到分开的两只手再确认，避免偶尔的重影锁定手别。
      if (frame.t - this.lastPairAt <= 180) this.paired = true;
      this.lastPairAt = frame.t;
    }
    const side = frame[primary] ? primary : !this.requiresBeatHand && frame[secondary] ? secondary : null;
    // Clearing the old hand's trajectory avoids inventing a beat on re-entry or handoff.
    if (this.beatSide && (this.region !== "full" || this.teachingHands || this.sampleListeners.length)) {
      const crossedBoundary = this.region !== "full" && resolved[this.beatSide] && !frame[this.beatSide];
      const changedHand = side && side !== this.beatSide;
      if (crossedBoundary || changedHand || frame.t - this.lastBeatHandAt > STALE_FRAME_MS) this.resetMotion();
    }
    if (side) {
      this.beatSide = side;
      this.lastBeatHandAt = frame.t;
    }
    this.lastFrame = preview;
    // 一只手都没看到时不产出意图 —— 让 useConductor 的「无数据」检测接管，
    // 而不是喂一串空意图把音量悄悄压下去。
    // 双手跟练显式记录遮挡，评分可跳过缺失区间。
    if (!side && (!this.strictHands || (this.fixedRoles && !frame.left))) return;
    // 有采样时间时扣除摄像头排队延迟，预览超时仍以收到帧的时间计算。
    const t = this.sampleTime(frame);
    const intent = this.model.read(t === frame.t ? frame : { ...frame, t });
    if (!this.liveScoring) this.listeners.forEach((cb) => cb(intent));

    if (this.sampleListeners.length) {
      // 拍点靠 lastIctusAt 变没变来判断，不是靠 beatPulse 的大小 ——
      // 脉冲有 200ms 衰减尾巴，用阈值判会把同一个拍点连报好几帧。
      const ictus = this.model.lastIctusAt > 0 && this.model.lastIctusAt !== this.lastSeenIctusAt;
      if (ictus) this.lastSeenIctusAt = this.model.lastIctusAt;
      const view = this.model.lastView;
      const ictusAt = ictus ? this.model.lastIctusAt : null;
      this.sampleListeners.forEach((cb) =>
        cb({ t, intent, beat: view.beat, beatSide: side, expr: view.expr, exprSpread: frame[secondary]?.spread,
          bothVisible: !!(frame.left && frame.right), ictus, ictusAt }),
      );
    }
    // 现场由 onSample 计算音乐速度。同一帧回写音频，避免再落后一帧。
    if (this.liveScoring && (!this.fixedRoles || side)) this.listeners.forEach((cb) => cb(intent));
  };

  stop(): void {
    this.trackingReset = undefined;
    this.tracker.stop();
    this.hands?.reset();
    this.liveHands?.reset("ready");
    this.paired = false;
    this.lastPairAt = -Infinity;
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

  onTrackingReset(cb: (side?: BeatSide) => void): void {
    this.trackingReset = cb;
  }
}
