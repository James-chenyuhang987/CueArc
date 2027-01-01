import { cubanaTimeline as timeline, crescendo } from "./cubana";
import type { Grade, JudgingFrame, Verdict } from "./conductJudge";
import { meterPosition } from "./meter";

const clamp = (n: number) => Math.max(0, Math.min(1, n));
const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return (sorted[middle] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2;
};

type Palm = { x: number; y: number; spread: number };
type Level = { height: number; open: number; volume: number };

// 四个大拍，每拍分四段。只保留挑战区的力度特征，摄像头图像不参与存储。
export class CubanaDynamics {
  private samples: Level[][] = Array.from({ length: 16 }, () => []);
  private target = .8;
  private volume = .8;
  private last = -Infinity;
  private updated = -Infinity;

  sample(seconds: number, palm: Palm, bothVisible: boolean) {
    if (![seconds, palm.x, palm.y, palm.spread].every(Number.isFinite) || seconds <= this.last) return;
    const height = clamp((palm.y - .22) / .42);
    const open = .7 * clamp(palm.spread) + .3 * clamp((.49 - palm.x) / .32);
    const volume = .72 * height + .28 * open;
    this.last = seconds;
    this.target = .38 + .62 * volume;
    const u = (seconds - crescendo.start) / (crescendo.end - crescendo.start);
    if (bothVisible && u >= 0 && u < 1) this.samples[Math.floor(u * this.samples.length)].push({ height, open, volume });
  }

  gain(seconds: number) {
    const missing = seconds - this.last > .38;
    const dt = Number.isFinite(this.updated) ? Math.max(0, seconds - this.updated) : .05;
    this.updated = seconds;
    this.volume += ((missing ? .8 : this.target) - this.volume) * (1 - Math.exp(-dt / (missing ? .55 : .14)));
    return this.volume;
  }

  result(seconds: number) {
    const points = this.samples.flatMap((bin, index) => bin.length >= 2 ? [{
      index, height: median(bin.map(s => s.height)), open: median(bin.map(s => s.open)),
      volume: median(bin.map(s => s.volume)),
    }] : []);
    const coverage = points.length;
    if (seconds < crescendo.end) return { coverage, score: null, advice: "尚未完成渐强" };
    const gap = points.some((p, i) => i > 0 && p.index - points[i - 1].index > 3);
    if (coverage < 12 || gap || points[0].index > 1 || points[coverage - 1].index < 14) {
      return { coverage, score: null, advice: "渐强追踪不足，请让双手保持入镜" };
    }
    // 最后 250 ms 已经开始收手时，保留之前完成的渐强。不能跳过更早的回落。
    const last = points[coverage - 1], prior = points[coverage - 2];
    if (last.index === 15 && prior.index === 14 && prior.volume - last.volume > .09) points.pop();
    const first = points[0], end = points[points.length - 1];
    const lift = clamp((end.height - first.height - .04) / .32);
    const spread = clamp((end.open - first.open - .025) / .22);
    const range = end.volume - first.volume;
    // 对照由弱至中强的目标曲线。按实际时间衡量进展，扣除回落与集中在一瞬间的跳变。
    let progress = 0, reverse = 0, deviation = 0;
    for (let i = 1; i < points.length; i++) {
      const p = points[i], prev = points[i - 1];
      const step = p.volume - prev.volume;
      progress += clamp((step - .004) / Math.max(.02, range / 15));
      reverse += Math.max(0, -step - .014);
      const u = (p.index - first.index) / (end.index - first.index);
      deviation += Math.abs(p.volume - first.volume - u * Math.max(.32, range));
    }
    const continuity = clamp(progress / 9) * clamp(1 - reverse / .24);
    const fit = clamp(1 - deviation / ((points.length - 1) * .16));
    const amplitude = .7 * lift + .3 * spread;
    const score = Math.round(100 * amplitude * (.2 + .5 * continuity + .3 * fit * continuity));
    const advice = reverse > .12 ? "渐强中途有回落，托到第四拍再收手" : lift < .4 ? "先放低左掌，再向上托起" : continuity < .65 ? "把抬掌分散到四个大拍"
      : spread < .55 ? "抬掌时逐渐向外展开" : fit < .55 ? "保持均匀的上升速度" : "左掌持续抬高并展开";
    return { coverage, score, advice, lift, spread, continuity, fit };
  }
}

const { pulses, spans } = timeline;
const isTwo = (i: number) => spans[pulses[i].span].meter === 2;
export const cubanaTiming = { exactMs: 55, twoMs: 225, threeMs: 180 } as const;
const windowMs = (i: number) => isTwo(i) ? cubanaTiming.twoMs : cubanaTiming.threeMs;
const { exactMs } = cubanaTiming;
type Evidence = {
  serial: number; offset: number | null; hit: boolean; unknown: boolean;
  direction: "向外带" | "向内收" | "正确" | null;
};
type Frame = { seconds: number; x: number; epoch: number };

// 固定谱速。只由传感器确认的真实落腕进入配对，播放时钟只负责关闭已过去的窗口。
export class CubanaJudge {
  readonly tempoRatio = 1;
  readonly left = new CubanaDynamics();
  private powers = new Map<number, number>();
  constructor(private baton = false) {}

  // 四个大拍各取一次真实命中的挥幅与速度。漏拍不补零，防止把漏掉的弱拍算成渐强。
  notePower(serial: number, power: number) {
    const at = pulses[serial]?.at;
    if (this.baton && at >= crescendo.start && at < crescendo.end && Number.isFinite(power)) {
      this.powers.set(serial, clamp(power));
    }
  }

  private batonDynamics(seconds: number) {
    const values = [...this.powers.values()];
    const coverage = values.length;
    if (seconds < crescendo.end) return { score: null, coverage, advice: "尚未完成渐强" };
    if (coverage !== 4) return { score: 0, coverage, advice: "四个大拍都要落棒，逐拍加大挥幅" };
    const range = values[3] - values[0];
    const continuity = values.slice(1).reduce((sum, v, i) => sum + clamp((v - values[i]) / .06), 0) / 3;
    const score = Math.round(100 * clamp(range / .32) * (.3 + .7 * continuity));
    return { score, coverage, advice: range < .18 ? "第一拍轻点，给后面三拍留出加大的空间"
      : continuity < .8 ? "把渐强分散到四次下挥中" : "逐拍加大挥幅，渐强清晰" };
  }
  private path: Frame[] = [];
  private epoch = 0;
  private lastStroke = -Infinity;
  private accentAt = -Infinity;

  // 右手落点带出随后的拨弦和沙槌，左手独立控制整团。保持谱速和等长八分音符。
  rhythmGain(seconds: number) {
    const elapsed = Math.max(0, seconds - this.accentAt);
    return .76 + .24 * Math.exp(-elapsed / .55);
  }
  private next = 0;
  private earlyOffset: number | null = null;
  private extras: number[] = [];
  private log: Evidence[] = [];
  private counts = { perfect: 0, hit: 0, miss: 0 };
  private reasons = { "偏早": 0, "偏晚": 0, "漏拍": 0, "向内收": 0, "向外带": 0 };
  private recent: Grade[] = [];
  private best = 0;
  private combo = 0;

  pause() { this.epoch++; this.combo = 0; }

  private near(at: number, radius: number) {
    return this.path.filter(p => Math.abs(p.seconds - at) <= radius);
  }

  private direction(i: number, at: number): Evidence["direction"] {
    const pulse = pulses[i];
    if (pulse.inBar === 1) return null;
    // 两拍检查外侧回弹后向中线落手。三拍检查相邻实际落点的横向走向。
    const two = isTwo(i);
    const previous = this.log[this.log.length - 1];
    const ref = !two && previous?.serial === i - 1 && previous.hit && previous.offset != null
      ? pulses[i - 1].at + previous.offset / 1000 : at - pulse.length * (two ? .5 : 1);
    const a = this.near(ref, .09), b = this.near(at, .07);
    if (!a.length || !b.length || a[0].epoch !== b[b.length - 1].epoch) return null;
    const dx = median(b.map(p => p.x)) - median(a.map(p => p.x));
    const outward = !two && pulse.inBar === 2;
    return (outward ? dx : -dx) >= .021 ? "正确" : outward ? "向外带" : "向内收";
  }

  private record(i: number, offset: number | null): Verdict {
    const pulse = pulses[i], span = spans[pulse.span];
    const distance = Math.abs(offset ?? Infinity);
    const hit = distance <= windowMs(i);
    const direction = hit ? this.direction(i, pulse.at + offset! / 1000) : null;
    const correction = direction === "向外带" || direction === "向内收" ? direction : null;
    const clear = pulse.inBar === 1 || direction === "正确";
    const grade: Grade = !hit ? "miss" : distance <= exactMs && clear ? "perfect" : "hit";
    const hint = offset == null ? "漏拍" : distance <= exactMs && !correction ? "正拍"
      : (hit && correction) || (offset < 0 ? "偏早" : "偏晚");
    this.log.push({ serial: i, offset, hit, direction, unknown: hit && pulse.inBar > 1 && direction == null });
    this.counts[grade]++;
    if (hint !== "正拍") this.reasons[hint]++;
    this.combo = hit ? this.combo + 1 : 0;
    this.best = Math.max(this.best, this.combo);
    this.recent = [...this.recent.slice(-5), grade];
    return { serial: i, signature: span.timeSignature, inBar: pulse.inBar, unit: span.meter === 2 ? "大拍" : "拍",
      grade, hint, offsetMs: offset, counts: { ...this.counts }, reasons: { ...this.reasons },
      best: this.best, combo: this.combo, recent: this.recent, previousMisses: [] };
  }

  private closeBefore(limit: number) {
    const results: Verdict[] = [];
    while (this.next < limit) {
      const i = this.next++, at = pulses[i].at;
      if (this.earlyOffset != null) {
        results.push(this.record(i, this.earlyOffset));
        this.earlyOffset = null;
        continue;
      }
      const samples = this.near(at, .23);
      // 落点附近连续丢帧时，不能用遮挡两侧的帧断言用户停手。
      if (samples.length >= 4 && samples.some(s => Math.abs(s.seconds - at) <= .08)
        && samples[0].seconds <= at && samples[samples.length - 1].seconds >= at + .09
        && samples[0].epoch === samples[samples.length - 1].epoch) results.push(this.record(i, null));
      else this.combo = 0;
    }
    return results;
  }

  sample(frame: JudgingFrame, stroke?: JudgingFrame) {
    if (frame.x == null || !Number.isFinite(frame.x) || !Number.isFinite(frame.seconds) || !Number.isFinite(frame.t)) return [];
    const latest = this.path[this.path.length - 1];
    if (latest && frame.seconds <= latest.seconds) return [];
    if (latest && frame.seconds - latest.seconds > .35) this.pause();
    this.path.push({ seconds: frame.seconds, x: frame.x, epoch: this.epoch });
    const results: Verdict[] = [];
    if (stroke && stroke.t > this.lastStroke && frame.t >= stroke.t && frame.t - stroke.t <= 450
      && stroke.seconds >= -windowMs(0)/1000 && stroke.seconds < timeline.duration) {
      // 单帧、跨遮挡拼接的转折或无对应右手轨迹的事件都不作为有效落拍。
      const around = this.near(stroke.seconds, .25).filter(p => p.epoch === this.epoch);
      if (around.length < 3 || around[0].seconds >= stroke.seconds || frame.seconds <= stroke.seconds) return [];
      this.lastStroke = stroke.t;
      let i = meterPosition(timeline, stroke.seconds).serial;
      if (pulses[i+1] && stroke.seconds - pulses[i].at > pulses[i+1].at - stroke.seconds) i++;
      const offset = Math.round((stroke.seconds - pulses[i].at)*1000);
      if (i < this.next) this.extras.push(i);
      else {
        results.push(...this.closeBefore(i));
        // 窗口外的抢拍先挂起，不能抢占随后真正命中的落点。只有窗口关闭
        // 或进入下一拍时才结算，额外落腕单独记一次多挥。
        if (this.earlyOffset != null) this.extras.push(i);
        if (offset < -windowMs(i)) this.earlyOffset = offset;
        else {
          const best = this.earlyOffset != null && -this.earlyOffset < offset ? this.earlyOffset : offset;
          this.earlyOffset = null;
          const verdict = this.record(i, best);
          if (verdict.grade !== "miss") this.accentAt = frame.seconds;
          results.push(verdict);
          this.next = i + 1;
        }
      }
    }
    // 给落点检测器保留回弹确认时间。失去跟踪的拍不补记为漏拍。
    while (this.next < pulses.length && frame.seconds > pulses[this.next].at + windowMs(this.next)/1000 + .45) {
      results.push(...this.closeBefore(this.next + 1));
    }
    return results;
  }

  finish(seconds: number) {
    const due = pulses.filter((p, i) => p.at + windowMs(i)/1000 + .24 <= seconds).length;
    this.closeBefore(due);
    const total = this.log.length, expected = this.next;
    const hits = this.log.filter(b => b.hit);
    const offsets = this.log.flatMap(b => b.offset == null ? [] : [b.offset]);
    const typical = offsets.length ? Math.round(median(offsets.map(Math.abs))) : null;
    const early = offsets.filter(ms => ms < -exactMs).length;
    const late = offsets.filter(ms => ms > exactMs).length;
    const pattern = this.log.filter(b => pulses[b.serial].inBar > 1);
    const correct = pattern.filter(b => b.direction === "正确").length;
    const observed = pattern.filter(b => b.direction != null).length;
    // 仅相邻、都命中且明显一早一晚的两拍才算一次不稳。漏拍与丢帧不跨段比较。
    let swings = 0;
    const timing = hits.reduce((sum, b, i) => {
      const prev = hits[i - 1], ms = b.offset!;
      const reversal = prev?.serial === b.serial - 1 && Math.sign(prev.offset!) !== Math.sign(ms)
        ? clamp((Math.min(Math.abs(prev.offset!), Math.abs(ms)) - exactMs) / 65) : 0;
      if (reversal > 0) swings++;
      return sum + 1 - .42 * clamp((Math.abs(ms) - exactMs) / (windowMs(b.serial) - exactMs)) - .1 * reversal;
    }, 0);
    // 换拍必须在新小节打全两拍或三拍，落点、横向走向和拍数都要吻合。
    const changes = spans.slice(1).flatMap(span => {
      if (span.start + span.barSeconds > seconds + 1e-6) return [];
      const beats = this.log.filter(b => spans[pulses[b.serial].span] === span && pulses[b.serial].beat < span.meter);
      if (beats.length !== span.meter || beats.some(b => b.unknown)) return [];
      const reason = beats.some(b => b.offset == null) ? "漏拍"
        : beats.some(b => !b.hit) ? "超出时限"
        : this.extras.some(i => beats.some(b => b.serial === i)) ? "多挥"
        : beats.some(b => b.direction != null && b.direction !== "正确") ? "方向有误" : null;
      return [{ bar: Math.round(span.start / span.barSeconds) + 1, ok: !reason, reason }];
    });
    const switched = changes.filter(c => c.ok).length;
    const firstError = changes.find(c => !c.ok);
    const left = this.left.result(seconds);
    const eligible = pattern.filter(b => b.hit).length;
    const enough = (!this.baton || hits.length > 0) && total >= 8 && total >= expected * .8 && observed >= eligible * .65;
    const rhythm = timing / Math.max(1, total);
    const assessable = pattern.length - (eligible - observed);
    const shape = correct / Math.max(1, assessable);
    const precision = total / Math.max(1, total + this.extras.length);
    const points = (70*rhythm + 20*shape + (changes.length ? 10*switched/changes.length : 0))
      / (changes.length ? 1 : .9) * precision;
    const right = enough ? Math.min(points < 100 - 1e-8 ? 99 : 100, Math.round(points)) : null;
    const stick = this.baton ? this.batonDynamics(seconds) : null;
    const dynamics = stick ? stick.score : left.score;
    const score = right == null || dynamics == null ? null : Math.min(right === 100 && dynamics === 100 ? 100 : 99, Math.round(.9*right + .1*dynamics));
    const advice = expected < 8 ? "请先完成三个小节，再看右手成绩。"
      : this.baton && !hits.length ? "没有命中落点，请先在设置中校准右手柄，再试挥四次。"
      : !enough ? this.baton ? "体感样本不足，请检查连接，重新校准下点和右扫。" : "右手追踪不足，请让整段挥拍轨迹留在画面中。"
      : this.reasons.漏拍 > total*.15 ? this.baton ? "让棒尖清楚地下点并回弹，每个大拍一次。" : "每拍落手后轻轻回弹，让摄像头看清手腕转折。"
      : this.extras.length > total*.08 ? "每拍只落一次，回弹时放松手腕。"
      : observed - correct > assessable*.2 ? "两拍向外回中，三拍第二拍向外、第三拍回中。"
      : swings >= Math.max(2, total*.15) || Math.min(early, late) > total*.2 ? "落点时早时晚，保持均匀的八分音符。"
      : Math.max(early, late) > total*.2 ? (late > early ? "落点偏晚，提前提腕。" : "落点偏早，留足回弹时间。")
      : firstError ? `第 ${firstError.bar} 小节换拍时${firstError.reason}，试试提前一拍准备。`
      : this.extras.length ? `多挥了 ${this.extras.length} 次，落腕后自然回弹即可。`
      : observed > correct ? `有 ${observed - correct} 拍走向不符，留意每小节最后一拍向内收。`
      : total < expected || observed < eligible ? this.baton ? "仅统计有体感数据的拍，请保持手柄连接。" : "仅统计可追踪的动作，请让右手全程入镜。"
      : `右手连续命中最长 ${this.best} 拍。`;
    return { score, right, left, stick, total, expected, complete: seconds >= timeline.duration - 1e-6,
      hits: hits.length, typical, early, late, swings, outside: offsets.length - hits.length,
      extra: this.extras.length, omitted: this.reasons.漏拍, correct, pattern: assessable, unknown: eligible - observed,
      switched, changes, advice, log: this.log };
  }
}
export type LiveReport = ReturnType<CubanaJudge["finish"]>;
