import { dimensions, holdEnd, targetEnd, targetIndex, type BatonChart, type Dimension, type Target } from "./chart";
import { clamp01, strokePower, type Stroke } from "./motion";

export interface Mark {
  index: number;
  grade: "perfect" | "hit" | "miss" | "extra";
  offset: number | null;
  hint: string;
  stroke?: Stroke;
}
export interface Breakdown { key: Dimension; weight: number; score: number; label: string; how: string }
export interface BatonReport {
  total: number;
  hits: number;
  perfect: number;
  early: number;
  late: number;
  missed: number;
  extra: number;
  best: number;
  typical: number;
  marks: (Mark & { extraOffsets: number[] })[];
  scores: Breakdown[];
  advice: string;
}

const feedback: Record<Dimension, string> = {
  timing: "先听一遍低音，在声音到来时把棒尖点到底，再回弹。",
  rhythm: "听清两次落点间有几个小音，让回弹占满这段时间。",
  direction: "在每次下点之间用腕部带动棒尖向内、向外转动。握法改变后重新校准。",
  clarity: "下点时略微加速，在拍点上轻巧转折。保持一次下点、一次回弹。",
  dynamics: "先把轻奏做小，强奏增加转角和下行速度，维持拍距。",
  preparation: "进拍前先提起棒尖，给下一次下挥留出半拍空间。",
  hold: "收棒后稳住手腕，等到预备提示再提起。长音里不要补拍。",
  touch: "让连奏的下挥持续更久，断奏用较小的转角迅速点过。",
};
const mean = (values: number[]) => values.reduce((s, v) => s+v, 0) / Math.max(1, values.length);
const powerOf = (mark: Mark) => mark.stroke ? strokePower(mark.stroke) : 0;
const lateralOk = (t: Target, s: Stroke) => s.lateral * t.lateral >= 1.3;
const confirmationMs = 165; // 低通、判断停稳与蓝牙成包均发生在实际转折之后

export function beatWindow(chart: BatonChart, index: number) {
  const at = chart.targets[index].at;
  const before = index ? at - chart.targets[index-1].at : Infinity;
  const gap = Math.min(before, targetEnd(chart, index) - at);
  return { exact: Math.min(65, gap * .115), hit: Math.min(210, gap * .36) };
}

interface Evidence {
  lift: number;
  holdMs: number;
  stillMs: number;
  extraOffsets: number[];
}

/** 不存储原始轨迹。每拍只留一次已确认的下点和必要的预备、停稳证据。 */
export class BatonJudge {
  readonly marks: Mark[] = [];
  private readonly evidence: Evidence[];
  private lastSample = -Infinity;
  private lastStroke = -Infinity;
  private last: Mark | null = null;
  combo = 0;
  best = 0;
  extra = 0;
  hits = 0;

  constructor(readonly chart: BatonChart) {
    this.evidence = chart.targets.map(() => ({ lift: 0, holdMs: 0, stillMs: 0, extraOffsets: [] }));
  }

  /** 时间已换算到音频时钟。缺帧不能作为静止证据。 */
  observe(ms: number, speed: number, down: number) {
    if (![ms,speed,down].every(Number.isFinite) || ms <= this.lastSample) return;
    const dt = Math.min(ms - this.lastSample, 32);
    this.lastSample = ms;
    const index = targetIndex(this.chart, ms);
    const { targets, bpm } = this.chart;
    const next = ms < 0 ? 0 : index + 1;
    const prep = targets[next];
    if (prep?.prepare && ms >= prep.at - .8 * 60000 / bpm && ms < prep.at - 35) {
      this.evidence[next].lift += Math.max(0, -down - 8) * dt / 1000;
    }
    const t = targets[index];
    if (!t.hold) return;
    const { from, to } = this.holdRange(index);
    if (ms < from || ms > to) return;
    const sample = this.evidence[index];
    sample.holdMs += dt;
    if (speed < 22) sample.stillMs += dt;
  }

  private holdRange(i: number) {
    const { targets, bpm } = this.chart;
    const t = targets[i], period = 60000 / bpm;
    return { from: t.at + Math.min(210, period * .32), to: holdEnd(this.chart,i) };
  }

  private record(mark: Mark) {
    if (mark.grade === "extra") {
      this.extra++;
      this.evidence[mark.index].extraOffsets.push(mark.offset!);
    } else this.marks.push(mark);
    if (mark.stroke) {
      this.hits++;
      this.best = Math.max(this.best, ++this.combo);
    } else this.combo = 0;
    return this.last = mark;
  }

  private miss() {
    return this.record({ index: this.marks.length, grade: "miss", offset: null, hint: "漏拍 · 下一拍继续" });
  }

  advance(ms: number): Mark | null {
    if (!Number.isFinite(ms)) return null;
    const before = this.last;
    while (this.marks.length < this.chart.targets.length) {
      const i = this.marks.length;
      if (ms <= this.chart.targets[i].at + beatWindow(this.chart, i).hit + confirmationMs) break;
      this.miss();
    }
    return before === this.last ? null : this.last;
  }

  strike(ms: number, stroke: Stroke): Mark | null {
    if (![ms,stroke.speed,stroke.arc,stroke.clarity,stroke.duration,stroke.lateral].every(Number.isFinite)
      || ms <= this.lastStroke || ms < -beatWindow(this.chart,0).hit || ms >= this.chart.duration) return null;
    this.lastStroke = ms;
    let i = targetIndex(this.chart, ms);
    const { targets, weights } = this.chart;
    if (targets[i+1] && targets[i+1].at - ms < ms - targets[i].at) i++;
    const target = targets[i], { hit, exact } = beatWindow(this.chart, i);
    const diff = ms - target.at;
    if (i < this.marks.length || Math.abs(diff) > hit) {
      return this.record({ index: i, grade: "extra", offset: Math.round(diff),
        hint: Math.abs(diff) > hit ? (diff < 0 ? "过早 · 等下一拍" : "过晚 · 提前准备") : "多挥 · 一拍一次" });
    }
    while (this.marks.length < i) this.miss();
    const onTime = Math.abs(diff) <= exact;
    const hint = !onTime ? (diff < 0 ? "偏早" : "偏晚") :
      weights.direction && target.lateral && !lateralOk(target, stroke) ? (target.lateral < 0 ? "向内收" : "向外带") :
      target.prepare && this.evidence[i].lift < 2 ? "先提腕" :
      target.power != null && Math.abs(strokePower(stroke) - target.power) > .26 ?
        (strokePower(stroke) < target.power ? "加大挥幅" : "收小挥幅") :
      target.hold ? "稳住棒尖" : "正拍";
    return this.record({ index: i, grade: onTime ? "perfect" : "hit", stroke, offset: Math.round(diff), hint });
  }

  private score(key: Dimension): number {
    const { targets } = this.chart;
    const values: number[] = [];
    this.marks.forEach((mark, i) => {
      const t = targets[i], s = mark.stroke, prev = this.marks[i-1];
      const { exact, hit } = beatWindow(this.chart,i);
      const evidence = this.evidence[i];
      switch (key) {
        case "timing":
          values.push(s ? 1 - .65 * clamp01((Math.abs(mark.offset!) - exact) / (hit - exact)) : 0);
          break;
        case "rhythm":
          if (prev) {
            const distance = t.at - targets[i-1].at;
            values.push(s && prev.stroke ? 1 - clamp01((Math.abs(mark.offset! - prev.offset!) / distance - .045) / .24) : 0);
          }
          break;
        case "direction":
          if (t.lateral) values.push(s && prev?.stroke && lateralOk(t,s) ? 1 : 0);
          break;
        case "clarity": values.push(s ? clamp01(s.clarity) : 0); break;
        case "dynamics": {
          if (t.power == null) break;
          if (!s) { values.push(0); break; }
          const match = 1 - clamp01((Math.abs(powerOf(mark) - t.power) - .13) / .42);
          const before = targets[i-1]?.power;
          const trend = before != null && prev?.stroke && Math.abs(t.power - before) > .04
            ? clamp01((powerOf(mark)-powerOf(prev)) / (t.power-before) * 2) : match;
          values.push(match * .7 + trend * .3);
          break;
        }
        case "preparation": if (t.prepare) values.push(s ? clamp01(evidence.lift / 4) : 0); break;
        case "hold": {
          if (!t.hold) break;
          const { from, to } = this.holdRange(i);
          const coverage = clamp01(evidence.holdMs / Math.max(1, (to - from) * .8));
          values.push(s ? coverage * clamp01(evidence.stillMs / Math.max(1, evidence.holdMs) / .82) : 0);
          break;
        }
        case "touch": {
          if (!t.touch) break;
          const length = s ? s.duration / (targetEnd(this.chart, i) - t.at) : 0;
          values.push(!s ? 0 : t.touch === "short" ? 1 - clamp01((length - .2) / .18) : clamp01((length - .16) / .17));
          break;
        }
      }
    });
    return Math.round(100 * mean(values));
  }

  finish(ms: number): BatonReport | null {
    if (!Number.isFinite(ms) || ms < this.chart.duration || !this.hits) return null;
    while (this.marks.length < this.chart.targets.length) this.miss();
    const scores = (Object.keys(this.chart.weights) as Dimension[]).map(key => ({
      key, label: dimensions[key][0], how: dimensions[key][1], weight: this.chart.weights[key]!, score: this.score(key),
    }));
    const total = Math.round(scores.reduce((n, s) => n + s.weight*s.score, 0) / 100 * this.marks.length / (this.marks.length + this.extra));
    const offsets = this.marks.flatMap(m => m.offset == null ? [] : [Math.abs(m.offset)]).sort((a,b) => a-b);
    const typical = Math.round((offsets[Math.floor(offsets.length/2)] + offsets[Math.floor((offsets.length-1)/2)]) / 2);
    const early = this.marks.filter(m => m.grade === "hit" && m.offset! < 0).length;
    const late = this.marks.filter(m => m.grade === "hit" && m.offset! >= 0).length;
    const missed = this.marks.length - this.hits;
    const weakest = scores.reduce((a,b) => a.score <= b.score ? a : b);
    const gap = this.marks.find(m => !m.stroke);
    const advice = gap && missed > this.marks.length * .12 ?
      "从第 " + this.chart.targets[gap.index].bar + " 小节开始检查漏拍。下点后轻抬，若试挥也漏计可提高灵敏度。" :
      this.extra > this.marks.length * .08 ? "一次下点接一次回弹。请减少多挥，或调低灵敏度。" :
      Math.max(early,late) > this.hits * .4 ? (early > late ? "落棒偏早，回弹多留一点时间。" : "落棒偏晚，试着提前提腕。若始终偏晚，请检查音画延迟。") :
      weakest.score < 90 ? feedback[weakest.key] : "落点和动作都很稳定。试着减少对示范的依赖，听乐句继续挥棒。";
    const marks = this.marks.map(m => ({ ...m, extraOffsets: this.evidence[m.index].extraOffsets.slice() }));
    return { total, hits: this.hits, perfect: this.hits - early - late, early, late, missed, extra: this.extra,
      best: this.best, scores, marks, typical, advice };
  }
}
