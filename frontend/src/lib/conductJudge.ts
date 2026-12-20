import { meterPosition, type MeterTimeline } from "./meter";
import { lessonPointAt } from "./teaching/wristPatterns";

export type Grade = "perfect" | "hit" | "miss";
export const gradeText = { perfect: "完美", hit: "中等命中", miss: "未命中" } as const;

export interface ExpressionResult {
  t: number;
  grade: Grade;
  cue: "渐强" | "渐弱";
}

export interface Verdict {
  grade: Grade;
  /** 每个落拍的唯一编号，跨小节和全曲循环都不会重用。 */
  serial: number;
  signature: string;
  inBar: number;
  offsetMs: number | null;
  hint: string;
  combo: number;
  best: number;
  counts: Record<Grade, number>;
  recent: Grade[];
}

export interface JudgingFrame {
  t: number;
  seconds: number;
  rate: number;
  /** 摄像头手腕的横向位移。左手打拍时已镜像。 */
  x?: number;
}

const TRACK_GAP_MS = 350;
const CONFIRM_MS = 320;

/** 窗口按实际听到的速度计算。快拍收窄到相邻拍之间，慢拍有上限。 */
export function windows(lengthSeconds: number, rate: number) {
  const length = lengthSeconds / rate * 1000;
  return { perfect: Math.min(90, length * .2), hit: Math.min(190, length * .41) };
}

function targetAt(timeline: MeterTimeline, serial: number) {
  const { pulses, spans, duration } = timeline;
  const pulse = pulses[serial % pulses.length];
  return { ...pulse, serial, at: pulse.at + Math.floor(serial / pulses.length) * duration, info: spans[pulse.span] };
}

function closest(timeline: MeterTimeline, seconds: number) {
  const { serial } = meterPosition(timeline, seconds);
  // 换拍前不足半拍的尾音只用于准备。提前落下的新强拍不能被它截走。
  let current = targetAt(timeline, serial);
  let next = targetAt(timeline, serial + 1);
  const end = serial + timeline.pulses.length;
  while (!current.gradeable && current.serial > 0) current = targetAt(timeline, current.serial - 1);
  while (!next.gradeable && next.serial < end) next = targetAt(timeline, next.serial + 1);
  if (!current.gradeable) return next.gradeable ? next : null;
  if (!next.gradeable) return current;
  return seconds - current.at <= next.at - seconds ? current : next;
}

/**
 * 输入来自已确认的指挥落点。第一下才开始计分，遮挡、离开区域、后台冻结期间都不补判。
 * 帧到达时刻只用于等候识别，命中偏差永远按动作拐点回查。
 */
export class ConductJudge {
  private next: number | null = null;
  private lastFrame = -Infinity;
  private lastGesture = -Infinity;
  private settled = -1;
  private path: JudgingFrame[] = [];
  private combo = 0;
  private best = 0;
  private counts = { perfect: 0, hit: 0, miss: 0 };
  private recent: Grade[] = [];
  private omissions = 0;

  constructor(private timeline: MeterTimeline, private camera: boolean) {}

  pause() {
    this.next = null;
    this.path = [];
    this.lastFrame = -Infinity;
    this.omissions = 0;
  }

  private record(target: ReturnType<typeof targetAt>, grade: Grade, hint: string, offsetMs: number | null): Verdict {
    this.counts[grade]++;
    this.combo = grade === "miss" ? 0 : this.combo + 1;
    this.best = Math.max(this.best, this.combo);
    this.settled = target.serial;
    this.recent = [...this.recent.slice(-5), grade];
    return { grade, hint, serial: target.serial, signature: target.info.timeSignature, inBar: target.inBar,
      offsetMs, combo: this.combo, best: this.best, counts: { ...this.counts }, recent: this.recent };
  }

  /** 只在有清晰反向横移时把完美降一档。小幅动作和单纯的落腕仍可正常命中。 */
  private directionHint(target: ReturnType<typeof targetAt>, stroke: JudgingFrame) {
    if (!this.camera || !target.beat || target.info.meter === 1) return "";
    const previous = targetAt(this.timeline, target.serial - 1);
    const delta = previous.length / stroke.rate * 350;
    const before = this.path.find(p => p.t >= stroke.t - delta);
    const at = this.path.find(p => p.t >= stroke.t);
    if (before?.x == null || at?.x == null || at.t - before.t < delta * .55) return "";
    const expected = lessonPointAt(target.info.meter, target.beat).x
      - lessonPointAt(target.info.meter, target.beat - .35).x;
    const dx = at.x - before.x;
    if (Math.abs(dx) < .055 || Math.abs(expected) < .12 || dx * expected >= 0) return "";
    return expected > 0 ? "向外带" : "向内收";
  }

  sample(frame: JudgingFrame, stroke?: JudgingFrame): Verdict[] {
    if (frame.t - this.lastFrame > TRACK_GAP_MS || frame.t < this.lastFrame) this.pause();
    this.lastFrame = frame.t;
    if (frame.x != null) {
      this.path.push(frame);
      while (this.path[0].t < frame.t - 1600) this.path.shift();
    }

    const results: Verdict[] = [];
    const valid = stroke && stroke.t > this.lastGesture && frame.t >= stroke.t && frame.t - stroke.t <= 450;
    const target = valid ? closest(this.timeline, stroke.seconds) : null;
    // 连续跟踪时才结算漏拍。下一击已确认时立即结算跳过的拍，避免迟来的漏拍覆盖它。
    while (this.next !== null) {
      const due = targetAt(this.timeline, this.next);
      const late = (frame.seconds - due.at) * 1000 / frame.rate;
      const confirmation = Math.min(450, Math.max(CONFIRM_MS, due.length * 240 / frame.rate));
      const deadline = windows(due.length, frame.rate).hit + (this.camera ? confirmation : 30);
      if (target ? due.serial >= target.serial : late <= deadline) break;
      if (due.gradeable) {
        results.push(this.record(due, "miss", "漏拍", null));
        // 手一直在画面里但已经停下时，等下一次挥拍再继续。
        if (++this.omissions >= 2) { this.next = null; break; }
      }
      this.next++;
    }

    if (!target || !stroke || !target.gradeable || target.serial <= this.settled) return results;
    const offset = (stroke.seconds - target.at) * 1000 / stroke.rate;
    const window = windows(target.length, stroke.rate);
    if (stroke.seconds < 0 && offset < -window.hit) return results;
    this.lastGesture = stroke.t;
    this.omissions = 0;
    this.next = target.serial + 1;
    const direction = this.directionHint(target, stroke);
    const grade = Math.abs(offset) <= window.perfect && !direction ? "perfect"
      : Math.abs(offset) <= window.hit ? "hit" : "miss";
    const hint = grade === "perfect" ? "正拍"
      : direction && Math.abs(offset) <= window.perfect ? direction : offset < 0 ? "偏早" : "偏晚";
    results.push(this.record(target, grade, hint, Math.round(offset)));
    return results;
  }
}

/**
 * 表情手只看乐句要求的抬高或放低，不借打拍手的高度评分。一次持续动作只反馈一次，
 * 反向后可以重新尝试。平稳段和缺手时不要求动作，也不影响挥拍连击。
 */
export class ExpressionJudge {
  private phase = "";
  private last = -Infinity;
  private origin = 0;
  private height = 0;
  private extreme = 0;
  private moved = 0;
  private state: "moving" | "done" | "returning" = "moving";

  reset() {
    this.phase = "";
    this.last = -Infinity;
  }

  sample(t: number, y: number, phase: string, rising: boolean): ExpressionResult | null {
    const dt = t - this.last;
    this.last = t;
    if (this.phase !== phase || dt > TRACK_GAP_MS || dt <= 0) {
      this.phase = phase;
      this.origin = this.height = this.extreme = y;
      this.moved = t;
      this.state = "moving";
      return null;
    }
    this.height += (y - this.height) * (1 - Math.exp(-dt / 55));
    const direction = rising ? 1 : -1;
    if (this.state === "done") {
      // 抬起后的自然回位不扣分，回位结束后可以再做一次。
      if ((this.height - this.extreme) * direction > 0) this.extreme = this.height;
      else if ((this.extreme - this.height) * direction > .055) {
        this.origin = this.extreme = this.height;
        this.state = "returning";
        this.moved = t;
      }
      return null;
    }
    if (this.state === "returning") {
      if ((this.height - this.origin) * direction < 0) this.origin = this.height;
      if ((this.height - this.origin) * direction < .025) return null;
      this.state = "moving";
    }
    if (Math.abs(this.height - this.extreme) > .008) {
      this.extreme = this.height;
      this.moved = t;
    }
    const distance = (this.height - this.origin) * direction;
    let grade: Grade;
    if (distance >= .09) grade = "perfect";
    else if (distance >= .045 && t - this.moved >= 130) grade = "hit";
    else if (distance <= -.1) grade = "miss";
    else return null;
    this.extreme = this.origin = this.height;
    this.state = grade === "miss" ? "returning" : "done";
    this.moved = t;
    return { t, grade, cue: rising ? "渐强" : "渐弱" };
  }
}
