import type { ConductStats, JudgingFrame, Verdict } from "./conductJudge";
import type { MeterTimeline } from "./meter";
import type { CrescendoResult } from "./triana";

export function liveWindows(length: number, rate: number) {
  const ms = 1000 * length / rate;
  return { perfect: Math.min(100, ms * .2), hit: Math.min(210, ms * .42) };
}

// 三拍比较同小节内相邻落点，二拍比较向外回弹的顶点和第二拍。
// 不跨拍号、不跨遮挡拼轨迹，允许小幅挥动和左右平移。
export function liveDirection(path: JudgingFrame[], stroke: JudgingFrame, length: number, meter: number, inBar: number) {
  if (inBar === 1) return "";
  const interval = length * 1000 / stroke.rate;
  const sampleX = (t: number) => {
    const nearby = path.filter(p => p.x != null && Math.abs(p.t - t) < interval * .12);
    return nearby.length ? nearby.reduce((sum, p) => sum + p.x!, 0) / nearby.length : null;
  };
  const before = sampleX(stroke.t - interval * (meter === 2 ? .5 : 1));
  const at = sampleX(stroke.t);
  if (before == null || at == null) return "";
  if (meter === 3 && inBar === 2) return at - before < .026 ? "向外带" : "";
  return before - at < .018 ? "向内收" : "";
}

export class TrianaPerformance {
  private beats = new Map<number, Verdict>();
  private coverage = new Map<number, { first: number; last: number }>();
  private extras = 0;
  private uneven = 0;

  constructor(private timeline: MeterTimeline) {}

  observe(serial: number, seconds: number) {
    const center = this.timeline.pulses[serial]?.at;
    if (center == null || Math.abs(seconds - center) > .2) return;
    const previous = this.coverage.get(serial);
    this.coverage.set(serial, { first: previous?.first ?? seconds, last: seconds });
  }

  tracked(serial: number) {
    const span = this.coverage.get(serial);
    const center = this.timeline.pulses[serial].at;
    return !!span && span.first <= center && span.last >= center + .1 && span.last - span.first >= .1;
  }

  // 三个连续落点反复抢拍、拖拍才提示不稳。固定设备延迟和单次偏差不触发。
  // 用各自拍点的误差做差，所以从三拍切到两拍本身不会被当成速度不稳。
  alternates(serial: number, offset: number) {
    const a = this.beats.get(serial - 2), b = this.beats.get(serial - 1);
    if (a?.offsetMs == null || b?.offsetMs == null || a.grade === "miss" || b.grade === "miss") return false;
    const swings = (x: number, y: number) => x * y < 0 && Math.abs(x - y) > 120;
    if (!swings(a.offsetMs, b.offsetMs) || !swings(b.offsetMs, offset)) return false;
    this.uneven++;
    return true;
  }

  record(verdict: Verdict) { this.beats.set(verdict.serial, verdict); }
  extra() { this.extras++; }

  result(seconds: number, crescendo: CrescendoResult | null) {
    const { pulses, excerpt } = this.timeline;
    const counts = { perfect: 0, hit: 0, miss: 0 };
    let expected = 0, lost = 0, combo = 0, best = 0, omitted = 0, direction = 0;
    let switches = 0, switched = 0;
    const offsets: number[] = [];
    // 提前停下时只结算已经挥过或已过回弹确认期的拍。失去追踪单独列出。
    for (let i = 0; i <= excerpt!.last; i++) {
      const beat = this.beats.get(i);
      if (!beat && seconds < pulses[i].at + .35) break;
      expected++;
      if (!beat && !this.tracked(i)) { lost++; combo = 0; continue; }
      const grade = beat?.grade ?? "miss";
      counts[grade]++;
      combo = grade === "miss" ? 0 : combo + 1;
      best = Math.max(best, combo);
      if (beat?.offsetMs == null) omitted++;
      else offsets.push(beat.offsetMs);
      if (beat?.hint === "向外带" || beat?.hint === "向内收") direction++;
      // 前四次换拍后的第一个小节，包含切回三拍后的完整小节。
      if (pulses[i].span > 0 && pulses[i].beat < this.timeline.spans[pulses[i].span].meter) {
        switches++;
        if (grade !== "miss") switched++;
      }
    }
    const total = expected - lost;
    const stats: Pick<ConductStats, "counts" | "best"> = { counts, best };
    const complete = expected === excerpt!.last + 1;
    const sorted = offsets.map(Math.abs).sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    const typical = !sorted.length ? null : Math.round((sorted[mid] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2);
    const early = offsets.filter(x => x < -83).length;
    const late = offsets.filter(x => x > 83).length;
    const extra = this.extras;
    // 同一拍的多次挥动不重复得分，每次多挥增加半拍分母。
    const points = (counts.perfect * 100 + counts.hit * 75) / Math.max(1, total + extra * .5);
    const right = total < 10 || total < expected * .8 ? null
      : counts.perfect === total && !extra ? 100 : Math.min(99, Math.round(points));
    const score = right == null ? null : !crescendo?.tracked ? right
      : Math.min(right === 100 && crescendo.score === 100 ? 100 : 99, Math.round(.9 * right + .1 * crescendo.score));
    const advice = expected < 10 ? "至少跟完开头四个小节，再看评分。"
      : total < expected * .8 ? "右手追踪不足八成，请保持手腕在画面内。"
      : total < 10 ? "还需要更多可追踪的拍点，请再跟一小节。"
      : omitted > total * .15 ? `有 ${omitted} 拍没检测到落点，落手后轻轻回弹。`
      : extra > total * .08 ? `检测到 ${extra} 次多挥，每个光点只落一次。`
      : switches >= 6 && switched / switches < .7 ? "换拍时留意第一拍，6/8 每小节只挥两次。"
      : this.uneven > total * .18 ? `有 ${this.uneven} 拍出现连续早晚交替，试着让回弹更均匀。`
      : direction >= total * .16 ? `有 ${direction} 拍横向动作不够清晰，三拍的第二拍向外带，第三拍回中。`
      : late > total * .45 && late > early * 1.5 ? `${late} 拍落点偏晚，试着提前提腕。`
      : early > total * .45 && early > late * 1.5 ? `${early} 拍落点偏早，等光点触底再落手。`
      : early + late > total * .42 ? "落点时早时晚，试着让手腕和光点同时触底。"
      : `跟上了 ${counts.perfect + counts.hit} 拍，最长连续 ${best} 拍。`;
    return { stats, expected, total, lost, complete, switched, switches, typical, extra, omitted,
      direction, uneven: this.uneven, right, score, advice, crescendo };
  }
}

export type LiveReport = ReturnType<TrianaPerformance["result"]>;
