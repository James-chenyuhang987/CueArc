import type { HandFrame, HandPoint } from "./handTracker";

export type TeachingHands = "right" | "left" | "both";
type Side = "right" | "left";
export type CalibrationStep = Side | "ready";

const HOLD_MS = 350;
const TRACK_MS = 340;
export const PREVIEW_HOLD_MS = 140;
// The preview is mirrored. A hand near its centre can confirm the model's
// label, but cannot establish that a camera reverses BOTH labels.
const CENTER_MARGIN = .06;
const distance = (a: HandPoint, b: HandPoint) => Math.hypot(a.x - b.x, a.y - b.y);
type Track = { point: HandPoint; t: number; vx: number; vy: number };

// 仅在本页复用同一摄像头的标签方向。不保存任何图像或手部坐标。
const cameraMappings = new Map<string, boolean>();

/** Reuse an explicit calibration without assigning a beat hand or changing screen coordinates. */
export function calibratedFrame(frame: HandFrame, cameraId?: string): HandFrame {
  return cameraId && cameraMappings.get(cameraId)
    ? { ...frame, left: frame.right, right: frame.left }
    : frame;
}

/** 校准左右标签后，短时用运动连续性消除遮挡、交叉时的标签跳变。 */
export class TeachingHandTracker {
  step: CalibrationStep;
  private inverted = false;
  private cameraId?: string;
  private first?: Side;
  private hold?: { side: Side; since: number; last: number };
  private tracks: Partial<Record<Side, Track>> = {};

  constructor(private readonly hands: TeachingHands) {
    this.step = hands === "right" ? "ready" : "right";
  }

  get progress(): number {
    return this.hold ? (this.hold.last - this.hold.since) / HOLD_MS : 0;
  }

  useCamera(id?: string, step?: CalibrationStep): void {
    this.cameraId = id;
    this.inverted = !!id && !!cameraMappings.get(id);
    this.reset(step);
  }

  reset(step: CalibrationStep = this.hands === "right" ? "ready" : "right"): void {
    this.step = step;
    this.hold = undefined;
    this.first = undefined;
    this.tracks = {};
  }

  private confirmDirection(inverted: boolean) {
    this.inverted = inverted;
    if (this.cameraId) cameraMappings.set(this.cameraId, inverted);
    this.reset("ready");
  }

  swapDirection(): void {
    if (this.step === "ready" && this.hands !== "right") this.confirmDirection(!this.inverted);
  }

  private calibrate({ left, right, duplicate, t }: HandFrame) {
    const side = left ? "left" : "right";
    const hand = left ?? right;
    // 第二步必须换手。两手同框、手别不清或重复检出都不累计停留时间。
    if (!hand || (left && right) || duplicate || hand.score < .7 || side === this.first) {
      this.hold = undefined;
      return;
    }
    // The first hand seen may already be raised when the camera opens.
    // Check the requested shoulder side before learning a direction. In the
    // unmirrored input, the user's right is at low x. Never split live
    // conducting by screen half: either hand may cross the centre mid-phrase.
    const alignment = this.step === "right" ? .5 - hand.x : hand.x - .5;
    const minimum = side === this.step ? -CENTER_MARGIN : CENTER_MARGIN;
    if (!Number.isFinite(alignment) || alignment < minimum) {
      this.hold = undefined;
      return;
    }
    if (!this.hold || this.hold.side !== side || t - this.hold.last > 150 || t < this.hold.last) {
      this.hold = { side, since: t, last: t };
      return;
    }
    this.hold.last = t;
    if (t - this.hold.since < HOLD_MS) return;
    this.hold = undefined;
    if (this.step === "right") {
      this.first = side;
      this.step = "left";
      return;
    }
    this.confirmDirection(this.first === "left");
  }

  private remember(side: Side, point: HandPoint | null, t: number) {
    if (!point) return;
    const prev = this.tracks[side];
    const dt = prev && t - prev.t;
    const delta = (axis: "x" | "y") => prev && dt && dt > 0 && dt < 140
      ? Math.max(-.003, Math.min(.003, (point[axis] - prev.point[axis]) / dt)) : 0;
    this.tracks[side] = { point, t, vx: delta("x"), vy: delta("y") };
  }

  /** 最多外推两帧。只用于判断身份，评分始终使用实际观测点。 */
  private gap(side: Side, hand: HandPoint, t: number) {
    const track = this.tracks[side];
    if (!track) return Infinity;
    const dt = t - track.t;
    if (dt < 0 || dt > TRACK_MS) return Infinity;
    const lead = Math.min(dt, 65);
    return Math.hypot(hand.x - track.point.x - lead * track.vx, hand.y - track.point.y - lead * track.vy);
  }

  /** Display only. Briefly keep the last marker through a missed frame.
   * Never draw a second hand on top of a palm that just crossed the first. */
  preview(frame: HandFrame, now: number): HandFrame {
    if (this.step !== "ready" || this.hands === "right" || (frame.left && frame.right)) return frame;
    const recent = (side: Side, other: HandPoint | null) => {
      const track = this.tracks[side];
      if (!track || now < track.t || now - track.t > PREVIEW_HOLD_MS) return null;
      if (other && distance(other, track.point) < .12) return null;
      return track.point;
    };
    const left = frame.left ?? recent("left", frame.right);
    const right = frame.right ?? (this.hands === "both" ? recent("right", frame.left) : null);
    return left === frame.left && right === frame.right ? frame : { ...frame, left, right };
  }

  resolve(frame: HandFrame): HandFrame {
    const { t, capturedAt, duplicate } = frame;
    const empty = { t, capturedAt, left: null, right: null };
    if (this.step !== "ready") {
      this.calibrate(frame);
      return empty;
    }
    let left = this.inverted ? frame.right : frame.left;
    let right = this.inverted ? frame.left : frame.right;
    // 两掌偶尔被模型贴上相同标签。没有上帧参照时宁可等下一帧。
    if (duplicate) {
      if (!left) left = duplicate;
      else right = duplicate;
    }
    if (left && right) {
      const separation = distance(left, right);
      if (separation < .045) return empty;
      const leftGap = this.gap("left", left, t), rightGap = this.gap("right", right, t);
      const leftCross = this.gap("left", right, t), rightCross = this.gap("right", left, t);
      // 另一只手刚入镜或遮挡较久时，只用仍在跟踪的一侧匹配同标签的两掌。
      // 必须有两处明确分开的实测点，且其中一处紧邻已知轨迹。
      const oneTrack = this.hands === "both" && duplicate && (Number.isFinite(leftGap) !== Number.isFinite(rightGap));
      if (oneTrack && separation < .12) return empty;
      const direct = oneTrack ? Math.min(leftGap, rightGap) : leftGap + rightGap;
      const crossed = oneTrack ? Math.min(leftCross, rightCross) : leftCross + rightCross;
      const limit = oneTrack ? .12 : .34;
      if (duplicate && (Math.min(direct, crossed) >= limit || Math.abs(direct - crossed) < .06)) return empty;
      // 两手间距变化比两次标签都翻转更常见，只有连续轨迹足够明确才覆盖标签。
      const margin = duplicate ? 0 : .04 + .12 * Math.min(left.score, right.score);
      if (crossed < limit && crossed + margin < direct) [left, right] = [right, left];
    } else if (left || right) {
      const point = (left ?? right)!;
      const same = this.gap(left ? "left" : "right", point, t);
      const other = this.gap(left ? "right" : "left", point, t);
      // 遮挡时不能仅靠最近位置把仅存的左手当成打拍手。身份冲突的帧留空。
      if (other < .09 && other + .075 < same) return empty;
      if (point.score < .63 && same > .13) return empty;
    }
    this.remember("left", left, t);
    this.remember("right", right, t);
    // Retain both identities for the preview. The lesson selects which
    // observations enter the conducting model and score.
    return { t, capturedAt, left, right };
  }
}
