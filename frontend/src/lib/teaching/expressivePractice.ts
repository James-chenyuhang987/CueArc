import type { ConductSample } from "../camera/cameraIntentSource";
import type { RubricDimension, RubricItem } from "./curriculum";
import { ExpressionVoice } from "./expressionVoice";
import { beatIndexAt, type BeatGrid } from "./metronome";
import type { FeedbackMeasure } from "./mirrorFeedback";
import type { Point } from "./patterns";

type Exercise = "cue" | "release" | "dynamics" | "rest" | "ensemble";

interface Profile {
  task: Exercise;
  weights: Partial<Record<RubricDimension, number>>;
}

const concert: Profile = {
  task: "ensemble", weights: { cueAccuracy: 30, gesturePurpose: 30, tempoStability: 25, handIndependence: 15 },
};

const profiles: Record<string, Profile | undefined> = {
  "left-hand": { task: "cue", weights: { cueAccuracy: 60, gesturePurpose: 40 } },
  "left-release": { task: "release", weights: { cueAccuracy: 60, gesturePurpose: 40 } },
  "left-dynamics": { task: "dynamics", weights: { dynamicsMatch: 70, gesturePurpose: 30 } },
  independence: { task: "rest", weights: { tempoStability: 50, handIndependence: 50 } },
  "duet-cue": { task: "cue", weights: { cueAccuracy: 40, gesturePurpose: 25, tempoStability: 20, handIndependence: 15 } },
  dynamics: { task: "dynamics", weights: { dynamicsMatch: 50, tempoStability: 30, handIndependence: 20 } },
  ensemble: concert,
  finale: concert,
};

export function expressiveRubric(id: string): RubricItem[] {
  const weights = profiles[id]?.weights ?? {};
  return Object.entries(weights).map(([key, value]) => ({ dimension: key as RubricDimension, weight: value / 100 }));
}

export function expressiveLabel(id: string, dimension: RubricDimension): string {
  switch (dimension) {
    case "cueAccuracy": return id === "left-release" ? "收束时机" : "进入时机";
    case "tempoStability": return "右手稳拍";
    case "handIndependence": return "双手独立";
    case "dynamicsMatch": return "渐强与渐弱";
    case "gesturePurpose":
      switch (profiles[id]?.task) {
        case "dynamics": return "变化连贯度";
        case "release": return "长音保持";
        case "ensemble": return "延续与收束";
        default: return "预备与收回";
      }
    default: return "";
  }
}

export interface ExpressionResult {
  total: number;
  complete: boolean;
  evidence: string;
  measures: FeedbackMeasure[];
}

interface LeftPoint extends Point { at: number }
interface Phrase {
  index: number;
  left: LeftPoint[];
  right: number[];
  peak?: LeftPoint;
  cue?: number;
  release?: number;
  playing?: boolean;
  startHeight?: number;
}

const clamp = (x: number) => Math.max(0, Math.min(1, x));
export const median = (a: number, b: number, c: number) => Math.max(Math.min(a, b), Math.min(Math.max(a, b), c));
const mean = (values: number[]) => values.reduce((sum, n) => sum + n, 0) / values.length;
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const between = (p: Phrase, from: number, to: number) => p.left.filter(pt => pt.at >= from && pt.at <= to);
export const center = (points: Point[]) => ({ x: mean(points.map(p => p.x)), y: mean(points.map(p => p.y)) });
const timing = (at: number | undefined, target: number) => at === undefined ? 0 : clamp((.75 - Math.abs(at - target)) / .48);

export function stillness(points: Point[]) {
  if (points.length < 2) return 0;
  const avg = center(points);
  return clamp((.07 - mean(points.map(pt => distance(pt, avg)))) / .048);
}

// 只比较胸前的相对位移。预备抬起后向外或向下送出才算进入，静止张掌不会触发。
// 同一窗口只记一次，确认时刻同时用于声音和评分，避免两套判定互相矛盾。
function detect(phrase: Phrase, task: Exercise, point: LeftPoint) {
  const { at, x, y } = point;
  if ((task === "cue" || task === "ensemble") && !phrase.cue && at >= 2.7 && at <= 4.75) {
    const rest = between(phrase, 1.6, 2.65);
    if (rest.length < 3 || stillness(rest) < .4) return;
    const base = center(rest);
    if (y - base.y >= .045 && (!phrase.peak || y > phrase.peak.y)) phrase.peak = point;
    const peak = phrase.peak;
    if (!peak || at < 3.42 || at - peak.at < .06 || at - peak.at > .95) return;
    if (peak.y - y >= .028 || peak.x - x >= .034) phrase.cue = at;
  }

  if ((task === "release" || task === "ensemble" && phrase.cue) && !phrase.release && at >= 6.35) {
    const hold = between(phrase, 5.4, 6.15);
    if (hold.length < 3) return;
    const anchor = center(hold);
    if (anchor.y - y >= .055 || x - anchor.x >= .06) phrase.release = at;
  }
}

// 至少覆盖七个拍位，关键动作窗口中不能有超过半拍的空白。只看时长，不按帧数加权。
export function observed(times: number[], from: number, to: number, gap = .5) {
  const samples = times.filter(t => t >= from && t <= to);
  return samples.length >= 3 && samples[0] - from <= .42 && to - samples[samples.length - 1] <= .42
    && samples.every((t, i) => !i || t - samples[i - 1] <= gap);
}

function enough(phrase: Phrase, task: Exercise, dual: boolean) {
  const times = phrase.left.map(p => p.at);
  if (!observed(times, 0, 7.65)) return false;
  if (dual && !observed(phrase.right, 0, 7.65)) return false;
  // 如果恰好挡住了关键动作，不能把「没看见」判作「没做」。
  if ((task === "cue" || task === "ensemble") && !phrase.cue && !observed(times, 3, 4.4, .28)) return false;
  if ((task === "release" || task === "ensemble") && !phrase.release && !observed(times, 6.3, 7.4, .28)) return false;
  return task !== "dynamics" || between(phrase, 7.5, 8).length > 0;
}

function dynamics(p: Phrase) {
  // 取每半拍均值，避免帧率和细小颤动影响渐变。上下各走一遍才拿到完整分。
  const heights = Array.from({ length: 16 }, (_, i) => center(between(p, i / 2, (i + 1) / 2)).y);
  const peak = (heights[7] + heights[8]) / 2;
  const rise = clamp((peak - heights[0] - .025) / .075);
  const fall = clamp((peak - heights[15] - .025) / .075);
  const range = Math.max(.08, peak - Math.min(heights[0], heights[15]));
  const smooth = mean(heights.slice(1).map((h, i) => {
    const progress = (h - heights[i]) / range * (i < 7 ? 1 : -1);
    return clamp((progress + .025) / .105);
  }));
  return { dynamicsMatch: (rise + fall) / 2, gesturePurpose: smooth * Math.min(rise, fall) };
}

function evaluate(p: Phrase, task: Exercise, beats: number[]) {
  const scores: Partial<Record<RubricDimension, number>> = {};
  if (task === "dynamics") Object.assign(scores, dynamics(p));
  if (task === "release") {
    scores.cueAccuracy = timing(p.release, 7);
    scores.gesturePurpose = stillness(between(p, .4, 5.9));
  }
  if (task === "cue" || task === "ensemble") {
    scores.cueAccuracy = timing(p.cue, 4);
    if (task === "cue") {
      const rest = center(between(p, 1.6, 2.65));
      const recovery = center(between(p, 5.35, 6.65));
      scores.gesturePurpose = !p.cue ? 0 : (.5 * timing(p.peak?.at, 3.55) + .5 * clamp((.14 - distance(rest, recovery)) / .085));
    } else {
      scores.gesturePurpose = timing(p.release, 7);
    }
  }
  // 用右手拍点的原始时刻，单独检查左手动作前后的三个拍位有没有漏拍或中断。
  const landing = Array.from({ length: 8 }, (_, i) => {
    const target = p.index * 8 + i;
    const error = Math.min(...beats.map(t => Math.abs(t - target)));
    // 遮挡恰好发生在落点时，不以漏拍计。
    if (error > .47 && !p.right.some(t => Math.abs(t - i) <= .14)) return null;
    return clamp((.47 - error) / .31);
  });
  const visibleMean = (beats: (number | null)[]) => {
    const seen = beats.filter((value): value is number => value !== null);
    return seen.length ? mean(seen) : 0;
  };
  scores.tempoStability = visibleMean(landing);
  const continuous = visibleMean(landing.slice(3, 6));
  const rest = task === "rest" ? stillness(p.left) : task === "dynamics" ? 1 : stillness(between(p, .2, 2.6));
  const active = task === "rest" || (task === "dynamics" ? (scores.dynamicsMatch ?? 0) > .2 : !!p.cue);
  scores.handIndependence = active ? continuous * rest : 0;
  return scores;
}

function feedback(task: Exercise, dimension: RubricDimension, count: number, n: number) {
  switch (dimension) {
    case "tempoStability":
      return [`有 ${count} 句的右手拍点跟上了伴奏。`, "让右手继续数四拍，保持每拍间隔相近。"];
    case "handIndependence":
      return [`有 ${count} 句双手分工清楚。`, task === "rest" ? "左手在胸前放松，只有右手打拍。" : "先把右手的四拍打稳，再加入左手动作。"];
    case "cueAccuracy":
      return task === "release"
        ? [`${count} / ${n} 次收束对准了末拍。`, "第二小节数到四时，左手轻轻向下收住。"]
        : [`${count} / ${n} 次提示落在新小节的第一拍。`, "第四拍先轻提左手，下一拍向外送出。"];
    case "dynamicsMatch":
      return [`有 ${count} 句做出了先强后弱的变化。`, "用四拍缓缓抬起左手，再用四拍放回原位。"];
    case "gesturePurpose":
      switch (task) {
        case "release": return [`有 ${count} 句长音保持平稳。`, "前六拍轻托长音，留到最后一拍再收。"];
        case "dynamics": return [`有 ${count} 句的力度变化连贯。`, "把位移分给每一拍，渐强时慢慢抬，渐弱时慢慢放。"];
        case "ensemble": return [`有 ${count} 句让弦乐延续到收束。`, "给出进入提示后继续托住，第四拍再收住弦乐。"];
        default: return [`有 ${count} 次预备与收回衔接清楚。`, "轻提、送出，随后让左手回到胸前。"];
      }
    default: return ["", ""];
  }
}

export class ExpressivePractice {
  private readonly task: Exercise;
  private readonly voice?: ExpressionVoice;
  private readonly phrases: Phrase[] = [];
  private readonly beats: number[] = [];
  private stopped = false;
  private lastTime = -Infinity;
  private recent: Point[] = [];
  private indication = "";

  constructor(private readonly id: string, private readonly grid: BeatGrid, context?: AudioContext,
    private readonly bars = id === "finale" ? 16 : 8) {
    const task = profiles[id]?.task;
    if (!task) throw new Error("本课没有左手练习。");
    this.task = task;
    if (context && task !== "rest") this.voice = new ExpressionVoice(context);
  }

  get status() { return this.indication; }

  push = (sample: ConductSample) => {
    if (this.stopped || sample.t <= this.lastTime) return;
    this.lastTime = sample.t;
    const beat = beatIndexAt(this.grid, sample.t);
    if (sample.beat && sample.ictus && sample.ictusAt !== null) this.beats.push(beatIndexAt(this.grid, sample.ictusAt));
    if (beat < 0 || beat >= this.bars * 4) return;
    const index = Math.floor(beat / 8);
    const at = beat - 8 * index;
    let p = this.phrases[this.phrases.length - 1];
    if (!p || p.index !== index) {
      p = { left: [], right: [], index };
      this.phrases.push(p);
      this.recent = [];
      this.voice?.level(0);
      this.indication = "";
    }
    if (sample.beat) p.right.push(at);
    if (!sample.expr) return;
    const previous = p.left[p.left.length - 1];
    // 三帧中值去除单帧跳点。长遮挡后的第一帧不能作为预备或提示。
    const gap = previous ? at - previous.at : Infinity;
    if (gap > .5) {
      p.peak = undefined;
      this.recent = [];
    }
    this.recent.push(sample.expr);
    if (this.recent.length > 3) this.recent.shift();
    const [a, b = a, c = b] = this.recent;
    const point = { at, x: median(a.x, b.x, c.x), y: median(a.y, b.y, c.y) };
    p.left.push(point);
    if (this.task === "rest") return;
    if (gap <= .5) detect(p, this.task, point);

    const sound = this.task === "dynamics" || this.task === "release" || !!p.cue;
    if (p.release) {
      this.indication = "弦乐已收束";
      this.voice?.level(0);
    } else if (sound) {
      // 每句以本人起手高度为基准，摄像头俯仰不会改变舒适的渐强幅度。
      p.startHeight ??= point.y;
      const change = point.y - p.startHeight;
      const volume = this.task === "dynamics" ? .20 + .8 * clamp(change / .21)
        : this.task === "ensemble" ? .18 + .82 * clamp(.53 + change / .23) : .735;
      if (!p.playing) this.voice?.play(index, volume);
      else this.voice?.level(volume);
      p.playing = true;
      this.indication = this.task === "dynamics" || this.task === "ensemble"
        ? `弦乐力度 ${Math.round(volume * 100)}%`
        : this.task === "release" ? "弦乐延续" : "弦乐已进入";
    } else {
      this.indication = "弦乐等待进入";
    }
  };

  stop() {
    if (this.stopped) return;
    this.stopped = true;
    this.voice?.stop();
  }

  score(): ExpressionResult | null {
    const rubric = expressiveRubric(this.id);
    const dual = rubric.some(item => item.dimension === "handIndependence");
    const phrases = this.phrases.filter(p => enough(p, this.task, dual));
    if (!phrases.length) return null;
    const results = phrases.map(p => evaluate(p, this.task, this.beats));
    const measures = rubric.map(({ dimension }) => {
      const scores = results.map(result => result[dimension] ?? 0);
      const good = scores.filter(s => s >= .85).length;
      const [detail, advice] = feedback(this.task, dimension, good, scores.length);
      return { label: expressiveLabel(this.id, dimension), score: Math.round(100 * mean(scores)), detail, advice };
    });
    return {
      total: Math.round(measures.reduce((sum, m, i) => sum + m.score * rubric[i].weight, 0)),
      measures,
      complete: phrases.length * 2 === this.bars,
      evidence: `已评估 ${phrases.length} 个乐句 · ${phrases.length * 2} / ${this.bars} 小节`,
    };
  }
}
