import type { ImuReading, Vec } from "./joyCon";

const mag = (a: Vec) => Math.hypot(...a);
const dot = (a: Vec, b: Vec) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
const plus = (a: Vec, b: Vec, s: number): Vec => [a[0]+s*b[0], a[1]+s*b[1], a[2]+s*b[2]];
const zero = (): Vec => [0, 0, 0];
const unit = (v: Vec) => plus(zero(), v, 1 / mag(v));
export const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

export type Calibration = "still" | "down" | "return" | "right" | "ready";
export interface Stroke {
  /** 反转的时刻而非确认回弹的时刻。 */
  at: number;
  speed: number; // 下行峰值 °/s
  arc: number; // 此次下行转角 °
  lateral: number; // 两次落棒之间的横向转角 °，正值向右
  clarity: number; // 转折清晰度 0..1
  duration: number; // 下行时长 ms
}

/** 强弱看下点速度与转角，避免把快速小抖动当成大幅强拍。 */
export function strokePower(s: Pick<Stroke, "arc" | "speed">) {
  return .55 * clamp01((s.speed - 30) / 205) + .45 * clamp01((s.arc - 2) / 26);
}

export interface BatonFrame {
  t: number;
  speed: number;
  down: number;
  right: number;
  /** 短时方向变化，仅用于显示。IMU 无法确定棒尖的绝对位置。 */
  x: number;
  y: number;
  effort: number;
  stroke: Stroke | null;
}

interface Sweep {
  from: number;
  axis: Vec;
  count: number;
}

/**
 * 从持棒人的两次示范学习坐标轴。换壳、握持角度、兼容手柄的正负号都不必硬编码。
 * 静置估计零偏，先下挥，再向右扫。第二次剔除与第一轴平行的成分。
 */
export class BatonMotion {
  step: Calibration = "still";
  private bias = zero();
  private resting = zero();
  private n = 0;
  private stillSince = -Infinity;
  private sweep: Sweep | null = null;
  private downAxis = zero();
  private rightAxis = zero();
  private lastT = -Infinity;
  private lastHit = -Infinity;
  private filtered = zero();
  private swing: { from: number; arc: number; peak: number; halfPeak: number; turn: number; turnX: number; up: number } | null = null;
  private lateral = 0;
  private x = 0;
  private y = 0;
  private effort = 0;
  private peak = 0;

  resetSwing() {
    this.swing = null;
    this.filtered = zero();
    this.lastHit = -Infinity;
    this.lateral = this.x = this.y = this.peak = this.effort = 0;
  }

  private resetRest() {
    this.stillSince = -Infinity;
    this.n = 0;
    this.resting = zero();
  }

  private calibrate(t: number, gyro: Vec, accel: Vec) {
    if (this.step === "still" || this.step === "return") {
      const first = this.step === "still";
      if (mag(gyro) > (first ? 12 : 17) || (first && Math.abs(mag(accel) - 1) > .6)) {
        this.resetRest();
        return;
      }
      if (!this.n) this.stillSince = t;
      this.resting = plus(this.resting, gyro, 1);
      this.n++;
      if (t - this.stillSince >= (first ? 850 : 420) && this.n >= 12) {
        if (first) this.bias = plus(zero(), this.resting, 1 / this.n);
        this.step = first ? "down" : "right";
        this.resetRest();
      }
      return;
    }
    const first = this.step === "down";
    const v = first ? gyro : plus(gyro, this.downAxis, -dot(gyro, this.downAxis));
    if (mag(v) < 24 || mag(v) < mag(gyro) * .55) { this.sweep = null; return; }
    const stroke = this.sweep ??= { from: t, axis: zero(), count: 0 };
    stroke.axis = plus(stroke.axis, v, 1);
    stroke.count++;
    if (t - stroke.from < 55 || stroke.count < 4) return;
    if (mag(stroke.axis) / stroke.count > 30) {
      if (first) {
        this.downAxis = unit(stroke.axis);
        this.step = "return";
      } else {
        this.rightAxis = unit(stroke.axis);
        this.step = "ready";
        this.resetSwing();
      }
    }
    this.sweep = null;
  }

  /** 去抖以毫秒为单位。回弹是同一次动作的一部分，纯横移和持续静止都不会触发。 */
  push(reading: ImuReading, sensitivity = 1, vibrating = false): BatonFrame | null {
    const { t, accel, gyro } = reading;
    if (![t, ...accel, ...gyro].every(Number.isFinite) || t <= this.lastT) return null;
    const gap = t - this.lastT;
    this.lastT = t;
    if (gap > 110) {
      this.resetRest();
      this.resetSwing();
      this.sweep = null;
    }
    const dt = Math.min(gap, 32);
    const raw = plus(gyro, this.bias, -1);
    if (this.step !== "ready") {
      if (!vibrating) this.calibrate(t, raw, accel);
      return null;
    }
    // 安静时才缓慢更新零偏，避免长音出现漂移。震动期间屏蔽落点，但保留下拍所需的横向回弹。
    if (!vibrating && mag(raw) < 3 && Math.abs(mag(accel) - 1) < .12) {
      this.bias = plus(this.bias, raw, 1 - Math.exp(-dt / 3500));
    }
    const k = 1 - Math.exp(-dt / 14);
    // 不能在震动时将所有轴清零。二拍子的向外回弹恰在强拍后，丢掉它会把下一拍判成向内。
    const sample = vibrating ? plus(zero(), this.rightAxis, Math.max(-320, Math.min(320, dot(raw, this.rightAxis)))) : raw;
    const previousDown = dot(this.filtered, this.downAxis);
    this.filtered = plus(this.filtered, plus(sample, this.filtered, -1), k);
    const speed = mag(this.filtered);
    const down = dot(this.filtered, this.downAxis);
    const right = dot(this.filtered, this.rightAxis);
    this.x = this.x * Math.exp(-dt / 620) + right * dt / 1000;
    this.y = this.y * Math.exp(-dt / 620) + down * dt / 1000;
    this.lateral = Math.max(-90, Math.min(90, this.lateral + right * dt / 1000));
    this.peak = Math.max(this.peak * Math.exp(-dt / 850), speed);
    this.effort += (clamp01((this.peak - 6) / 220) - this.effort) * (1 - Math.exp(-dt / 115));
    const gate = 13 / Math.max(.5, Math.min(2, sensitivity));
    let stroke: Stroke | null = null;
    // 两段短促下挥之间已经反向，不能把各自的转角叠成一个有效落点。
    if (vibrating || (this.swing?.turn && down > gate * .5 && this.swing.up > .05)) this.swing = null;
    if (!vibrating && !this.swing && down > gate && t - this.lastHit > 125) {
      this.swing = { from: t, arc: 0, peak: 0, halfPeak: t, turn: 0, turnX: 0, up: 0 };
    }
    const swing = this.swing;
    if (swing) {
      const since = t - swing.from;
      if (since > 1050 || (swing.turn && t - swing.turn > 110)) this.swing = null;
      else if (down > Math.min(8, gate * .28)) {
        swing.arc += down * dt / 1000;
        swing.peak = Math.max(swing.peak, down);
        if (down >= swing.peak * .5) swing.halfPeak = t;
        if (down > gate * .5) swing.turn = swing.up = 0;
      } else {
        if (!swing.turn) {
          // 插值到竖直速度过零的时刻，避免把下一拍的横向回弹算到上一拍。
          // 在部分兼容手柄只有 50 Hz 读数的情况下，整帧误差足以改变二拍子的转向。
          const over = down < 0 && previousDown > 0 ? dt * -down / (previousDown - down) : 0;
          swing.turn = t - over;
          swing.turnX = this.lateral - right * over / 1000;
        }
        swing.up += Math.max(0, -down) * dt / 1000;
        // 真实落点在低通滤波前约 14ms。收棒允许减速后停住，不强求大幅度回弹。
        const rebound = -down > gate * .55 && swing.up > .28;
        const stop = t - swing.turn >= 65 && speed < 12;
        if (rebound || stop) {
          const at = swing.turn - 14;
          const duration = swing.turn - swing.from;
          if (duration >= 35 && swing.arc > 1.8 / sensitivity && at - this.lastHit >= 175) {
            this.lastHit = at;
            this.lateral -= swing.turnX;
            // 轻奏和渐慢本来就要降低角速度。按下行时长的比例衡量减速是否利落。
            const tail = (swing.turn - swing.halfPeak) / duration;
            const crisp = 1 - clamp01((tail - .2) / .45);
            const clarity = .4 * crisp + .2 * clamp01(swing.peak / 70) + (rebound ? .4 : .32);
            stroke = { at, speed: swing.peak, arc: swing.arc, lateral: swing.turnX, duration, clarity };
          }
          this.swing = null;
        }
      }
    }
    return { t, speed, down, right, effort: this.effort,
      x: .5 + .44 * Math.tanh(this.x / 22), y: .5 - .42 * Math.tanh(this.y / 20), stroke };
  }
}
