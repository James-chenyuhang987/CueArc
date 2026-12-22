import { liveDirection, liveWindows, TrianaPerformance } from "./trianaJudge";
import { meterPosition, type MeterTimeline } from "./meter";
import { lessonPointAt } from "./teaching/wristPatterns";
import { liveConfirmationMs } from "./camera/ictusDetector";

export type Grade = "perfect" | "hit" | "miss";
export const gradeText = { perfect: "完美", hit: "命中", miss: "未命中" } as const;
const corrections = {
  "偏早": "晚一点落手，和光点一起触底。",
  "偏晚": "提前抬腕，让手和光点一起落下。",
  "漏拍": "跟着光点，每次落下都轻轻回弹。",
  "向内收": "落手时，手腕朝身体中线轻收。",
  "向外带": "落手时，手腕向身体外侧轻带。",
} as const;
type Correction = keyof typeof corrections;
type Reason = "正拍" | Correction;

/** 只汇总已判定的挥拍，不把开场等待、遮挡或未演奏的部分算成失误。 */
export interface ConductStats {
  counts: Record<Grade, number>;
  best: number;
  reasons: Record<Correction, number>;
}

export function performanceFeedback({ counts, reasons }: ConductStats) {
  const { perfect, hit, miss } = counts;
  const total = perfect + hit + miss;
  if (!total) return null;
  // 满分保留给全完美，长曲只有一两处偏差时也不能四舍五入成 100。
  const score = perfect === total ? 100 : Math.min(99, Math.round((100 * perfect + 70 * hit) / total));
  const priority = (Object.keys(corrections) as Correction[]).sort((a, b) => reasons[b] - reasons[a]);
  const [first] = priority;
  let advice = total === 1 ? "这一拍落得准。试着连打一个小节。" : "每一拍都落得准，保持这样的回弹。";
  if (reasons[first]) {
    advice = reasons["偏早"] === reasons[first] && reasons["偏晚"] === reasons[first]
      ? "落点有早有晚。试着让每次回弹都跟上光点。"
      : reasons[first] + " 次" + (first === "向内收" || first === "向外带" ? "方向相反" : first) + "。" + corrections[first];
  }
  return { total, score, advice };
}

export interface ExpressionResult {
  t: number;
  grade: Grade;
  cue: "渐强" | "渐弱";
  phase: string;
}

export const expressionPhase = (loop: number, index: number, direction: string) =>
  [loop, index, direction].join("/");

interface MissedBeat {
  serial: number;
  signature: string;
  inBar: number;
  unit: "拍" | "大拍";
  t: number;
}

export interface Verdict extends ConductStats {
  grade: Grade;
  /** 每个落拍的唯一编号，跨小节和全曲循环都不会重用。 */
  serial: number;
  signature: string;
  inBar: number;
  unit: "拍" | "大拍";
  offsetMs: number | null;
  hint: Reason;
  combo: number;
  recent: Grade[];
  /** 与下一次判定几乎同时出现的漏拍。避免同一帧只有最后一个结果可见。 */
  previousMisses: MissedBeat[];
}

export interface JudgingFrame {
  t: number;
  seconds: number;
  rate: number;
  /** 摄像头手腕的横向位移。左手打拍时已镜像。 */
  x?: number;
}

interface TimedStroke {
  serial: number;
  /** 乐谱位置与落点偏差按音乐秒计算，t 是手腕实际转折的毫秒时间。 */
  at: number;
  error: number;
  t: number;
}

export const TRACK_GAP_MS = 350;
// 秒转毫秒会带入浮点误差。正好踩在窗口边界上时，早拍和晚拍应同档。
const EPS_MS = 1e-6;
const STEADY_TEMPO_BAND = .02;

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
  // 换拍前过短的尾音只用于准备。提前落下的新强拍不能被它截走。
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
  private reasons = { "偏早": 0, "偏晚": 0, "漏拍": 0, "向内收": 0, "向外带": 0 };
  private recent: Grade[] = [];
  private omissions = 0;
  private pendingMisses: MissedBeat[] = [];
  private previousStroke: TimedStroke | null = null;
  private windowStart: TimedStroke | null = null;
  private holdBaseTempo = true;
  private meanOffset = 0;
  private jitter = 0;
  private period = 1;
  private typicalOffset = 0;
  private correction = 0;

  get tempoRatio() {
    if (this.holdBaseTempo) return 1;
    const ratio = (1 - this.correction) / this.period;
    // 原速附近的微小帧差不反复开关音高补偿。持续加减速仍会由拍长与相位共同跟随。
    return Math.abs(ratio - 1) < STEADY_TEMPO_BAND ? 1 : Math.max(.7, Math.min(1.3, ratio));
  }

  readonly live?: TrianaPerformance;
  constructor(private timeline: MeterTimeline, private camera: boolean) {
    if (timeline.excerpt?.id === "triana") this.live = new TrianaPerformance(timeline);
  }

  private tolerance(length: number, rate: number) {
    return this.live ? liveWindows(length, rate) : windows(length, rate);
  }

  pause() {
    if (this.live) this.combo = 0;
    this.next = null;
    this.path = [];
    this.lastFrame = -Infinity;
    this.omissions = 0;
    this.pendingMisses = [];
    this.previousStroke = null;
    this.windowStart = null;
    this.correction = 0;
    if (this.holdBaseTempo || Math.abs(this.period - 1) < STEADY_TEMPO_BAND) this.period = 1;
  }

  private record(target: ReturnType<typeof targetAt>, grade: Grade, hint: Reason, offsetMs: number | null): Verdict {
    this.counts[grade]++;
    if (hint !== "正拍") this.reasons[hint]++;
    this.combo = grade === "miss" ? 0 : this.combo + 1;
    this.best = Math.max(this.best, this.combo);
    this.settled = target.serial;
    this.recent = [...this.recent.slice(-5), grade];
    const previousMisses = this.pendingMisses.filter(miss => this.lastFrame - miss.t < 380);
    const step = this.timeline.excerpt?.step ?? 1;
    const beat = { serial: target.serial, signature: target.info.timeSignature, inBar: (target.inBar - 1) * step + 1,
      unit: target.info.grouping && step === 1 ? "大拍" : "拍" } as const;
    this.pendingMisses = offsetMs === null
      ? [...previousMisses, { ...beat, t: this.lastFrame }]
      : [];
    const result = { grade, hint, ...beat,
      offsetMs, combo: this.combo, best: this.best, counts: { ...this.counts }, reasons: { ...this.reasons },
      recent: this.recent, previousMisses };
    this.live?.record(result);
    return result;
  }

  /** 只用同一拍号区间内的连续落点估速，漏拍、换拍和循环都重新取样。 */
  private followTempo(target: ReturnType<typeof targetAt>, stroke: JudgingFrame) {
    const { t } = stroke;
    const error = stroke.seconds - target.at;
    const prev = this.previousStroke;
    const begin = this.windowStart;
    this.previousStroke = { serial: target.serial, at: target.at, t, error };
    this.windowStart = null;
    this.correction = 0;
    if (!prev) {
      this.meanOffset = error;
      this.typicalOffset = Math.abs(error);
      this.jitter = 0;
      return;
    }
    // 换拍清掉估速窗口，保留同一位演奏者的习惯和设备抖动估计。
    if (target.serial !== prev.serial + 1 || target.beat === 0) return;
    // 合看两次挥拍的总时长。5/8 的短拍稍晚、长拍稍早，不应让整首曲子越走越快。
    this.windowStart = prev;
    const first = begin ?? prev;
    const period = (t - first.t) / ((target.at - first.at) * 1000);
    if (period < 1 / 1.45 || period > 1 / .6) return;
    this.period += (Math.min(1 / .7, Math.max(1 / 1.3, period)) - this.period) * .45;

    // 跟随光点时，小幅早晚往往来自取样抖动和个人习惯。后台继续估速，只有连续
    // 偏离平时落点才带动乐队。评分仍采用原始转折时间，不扣除个人偏差。
    this.meanOffset += (prev.error - this.meanOffset) * .085;
    const deviation = error - this.meanOffset;
    const priorInDirection = Math.sign(deviation) * (prev.error - this.meanOffset);
    // 这一挥偏离至少 60 ms，上一挥也已向同一方向偏离超过平时的抖动。
    const sustained = begin && Math.abs(deviation) >= .06 && priorInDirection >= .015 + 1.4 * this.jitter;
    this.holdBaseTempo = Math.abs(stroke.rate - 1) < .001 && !sustained;
    if (begin) this.jitter += (Math.abs(prev.error - begin.error) - this.jitter) * .16;

    // 平滑变速会积累相位差，即使 BPM 已跟上，乐队也可能一直晚半拍。
    // 只对连续同向、超出平时偏差的部分微调后续播放，不回改当前拍的评分。
    // 稳定的设备延迟或习惯性早拍不能让音乐不停加速。
    if (prev.error * error <= 0) { this.typicalOffset = 0; return; }
    const distance = Math.abs(error);
    this.typicalOffset = Math.min(distance, .975 * this.typicalOffset + .025 * distance);
    const drift = Math.abs((prev.error + error) / 2) - this.typicalOffset;
    const tolerance = Math.min(.03, target.length * .1);
    this.correction = Math.sign(error) * Math.min(.07, .48 * Math.max(0, drift - tolerance) / target.length);
  }

  /** 现场曲目检查拍型走向，普通作品只在明显反向时提示。 */
  private directionHint(target: ReturnType<typeof targetAt>, stroke: JudgingFrame) {
    if (this.live) return liveDirection(this.path, stroke, target.length, target.info.meter, target.inBar);
    if (!this.camera || !target.beat || target.serial === this.timeline.excerpt?.first || target.info.meter === 1) return "";
    const previous = targetAt(this.timeline, target.serial - 1);
    const delta = previous.length / stroke.rate * 350;
    const before = this.path.find(p => p.t >= stroke.t - delta);
    const at = this.path.find(p => p.t >= stroke.t);
    if (before?.x == null || at?.x == null || at.t - before.t < delta * .55) return "";
    const expected = lessonPointAt(target.info.meter, target.beat).x
      - lessonPointAt(target.info.meter, target.beat - .35).x;
    const dx = at.x - before.x;
    if (Math.abs(dx) < .055 || Math.abs(expected) < .11 || dx * expected >= 0) return "";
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
    let target = valid ? closest(this.timeline, stroke.seconds) : null;
    // 最后一挥的回弹可能落入下一轮首拍的提前窗口。单次演奏到曲末为止。
    // 按落点所属的谱面拍判断，允许收拍后才确认的最后一次动作。预备和余音
    // 仍保留完整的动画网格，但既不计分、补判漏拍，也不参与跟随变速。
    const { excerpt } = this.timeline;
    const limit = excerpt ? excerpt.last + 1 : this.timeline.looping ? Infinity : this.timeline.pulses.length;
    if (target && (target.serial >= limit || target.serial < (excerpt?.first ?? 0)
      || (excerpt && stroke && stroke.seconds >= excerpt.release))) target = null;
    if (target && stroke && target.serial > 0 && stroke.seconds < target.at
      && !targetAt(this.timeline, target.serial - 1).gradeable
      && (target.at - stroke.seconds) * 1000 / stroke.rate > this.tolerance(target.length, stroke.rate).hit + EPS_MS) {
      // 预备段内尚未到新拍的可命中窗口。不能抢先消耗下一拍。
      target = null;
    }
    if (this.live) {
      const near = closest(this.timeline, frame.seconds);
      if (near && near.serial < limit) {
        this.live.observe(near.serial, frame.seconds);
        if (this.next === null && near.serial > this.settled) this.next = near.serial;
      }
      if (target && stroke && target.serial <= this.settled) {
        this.lastGesture = stroke.t;
        this.live.extra();
      }
    }
    // 连续跟踪时才结算漏拍。下一击已确认时立即结算跳过的拍，避免迟来的漏拍覆盖它。
    while (this.next !== null && this.next < limit) {
      const due = targetAt(this.timeline, this.next);
      const late = (frame.seconds - due.at) * 1000 / frame.rate;
      // 保留摄像头原有的 320 ms 容差。慢拍回弹更迟，至少等过检测器的回看窗口。
      const confirmation = Math.max(320, liveConfirmationMs(60000 / due.info.pulseBpm));
      const deadline = this.tolerance(due.length, frame.rate).hit + (this.camera ? confirmation : 30);
      if (target ? due.serial >= target.serial : late <= deadline) break;
      if (due.gradeable && (!this.live || this.live.tracked(due.serial))) {
        this.correction = 0;
        results.push(this.record(due, "miss", "漏拍", null));
        // 手一直在画面里但已经停下时，等下一次挥拍再继续。
        if (!this.live && ++this.omissions >= 2) { this.next = null; break; }
      }
      this.next++;
    }

    if (!target || !stroke || !target.gradeable || target.serial <= this.settled) return results;
    const offset = (stroke.seconds - target.at) * 1000 / stroke.rate;
    const window = this.tolerance(target.length, stroke.rate);
    if (stroke.seconds < (this.timeline.excerpt?.start ?? 0) && offset < -window.hit - EPS_MS) return results;
    this.lastGesture = stroke.t;
    if (!this.live) this.followTempo(target, stroke);
    this.omissions = 0;
    this.next = target.serial + 1;
    const direction = this.directionHint(target, stroke);
    const onTime = Math.abs(offset) <= window.perfect + EPS_MS;
    const uneven = Math.abs(offset) <= window.hit && this.live?.alternates(target.serial, offset);
    const grade = onTime && !direction && !uneven ? "perfect"
      : Math.abs(offset) <= window.hit + EPS_MS ? "hit" : "miss";
    const hint = grade === "perfect" ? "正拍"
      : direction && onTime ? direction : offset < 0 ? "偏早" : "偏晚";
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
  private progress = 0;
  private started = 0;
  private moved = 0;
  private state: "moving" | "done" | "returning" = "moving";

  reset() {
    this.phase = "";
    this.last = -Infinity;
  }

  private begin(t: number) {
    this.extreme = this.origin;
    this.progress = 0;
    this.started = this.moved = t;
    this.state = "moving";
  }

  sample(t: number, y: number, phase: string, rising: boolean): ExpressionResult | null {
    const dt = t - this.last;
    this.last = t;
    if (this.phase !== phase || dt > TRACK_GAP_MS || dt <= 0) {
      this.phase = phase;
      this.origin = this.height = y;
      this.begin(t);
      return null;
    }
    this.height += (y - this.height) * (1 - Math.exp(-dt / 55));
    const direction = rising ? 1 : -1;
    if (this.state === "done") {
      // 抬起后的自然回位不扣分，回位结束后可以再做一次。
      if ((this.height - this.extreme) * direction > 0) this.extreme = this.height;
      else if ((this.extreme - this.height) * direction > .04) {
        this.origin = this.height;
        this.state = "returning";
      }
      return null;
    }
    if (this.state === "returning") {
      if ((this.height - this.origin) * direction < 0) this.origin = this.height;
      if ((this.height - this.origin) * direction < .025) return null;
      this.begin(t);
    }
    const distance = (this.height - this.origin) * direction;
    if ((this.height - this.extreme) * direction > 0) this.extreme = this.height;
    const peak = (this.extreme - this.origin) * direction;
    // 只跟踪朝提示方向的进展。慢乐句中，手还在移动时不能按固定的静止时间抢判。
    if (peak < .01) this.started = t;
    if (peak - this.progress >= .003) {
      this.progress = peak;
      this.moved = t;
    }
    const settle = Math.max(150, Math.min(2000, .009 * (this.moved - this.started) / Math.max(.01, peak - .01)));
    let grade: Grade;
    if (peak >= .09) grade = "perfect";
    else if (peak >= .045 && (peak - distance >= .014 || t - this.moved >= settle)) grade = "hit";
    else if (distance <= -.1) grade = "miss";
    else return null;
    this.origin = this.height;
    this.state = grade === "miss" ? "returning" : "done";
    return { t, phase, grade, cue: rising ? "渐强" : "渐弱" };
  }
}
