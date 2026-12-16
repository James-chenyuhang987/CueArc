import type { Point } from "./patterns";

export interface MirrorFrame {
  t: number;
  hand: "left" | "right";
  point: Point;
  ictusAt: number | null;
}

export interface FeedbackMeasure {
  label: string;
  score: number;
  detail: string;
  advice: string;
}

export interface MirrorFeedback {
  total: number;
  beats: number;
  measures: FeedbackMeasure[];
}

export const MIRROR_MIN_BEATS = 4;
const MAX_FRAME_GAP = 250;
const MAX_BEAT_GAP = 2200;
const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
const scoreBetween = (value: number, good: number, poor: number) =>
  Math.round(100 * Math.max(0, Math.min(1, (poor - value) / (poor - good))));

/** The counter and final feedback share the same confirmed, uninterrupted runs. */
export class MirrorTake {
  private readonly frames: MirrorFrame[] = [];
  private readonly runs: number[][] = [];
  private current: number[] = [];
  private sectionStart = 0;
  private nextLanding = 0;
  private recorded = 0;

  get length() { return this.frames.length; }

  /** Show progress to the first four beats, then only beats that count toward the score. */
  get beats() {
    return this.recorded || this.current.length;
  }

  push(frame: MirrorFrame) {
    const frames = this.frames;
    const i = frames.length;
    const previous = frames[i - 1];
    if (previous && frame.t <= previous.t) return;
    frames.push(frame);
    if (previous && (frame.hand !== previous.hand || frame.t - previous.t > MAX_FRAME_GAP)) {
      this.current = [];
      this.sectionStart = this.nextLanding = i;
    }
    const time = frame.ictusAt;
    if (time === null || time < frames[this.sectionStart].t || time > frame.t) return;

    // Detection arrives after the turn. Use the closest frame to its original timestamp.
    let index = this.nextLanding;
    while (index < i && Math.abs(frames[index + 1].t - time) <= Math.abs(frames[index].t - time)) index++;
    this.nextLanding = index;
    const last = this.current[this.current.length - 1];
    if (last !== undefined && index <= last) return;
    if (last !== undefined && frames[index].t - frames[last].t > MAX_BEAT_GAP) this.current = [];
    this.current.push(index);
    if (this.current.length === MIRROR_MIN_BEATS) {
      this.runs.push(this.current);
      this.recorded += MIRROR_MIN_BEATS;
    } else if (this.current.length > MIRROR_MIN_BEATS) this.recorded++;
  }

  finish() {
    return scoreRuns(this.frames, this.runs);
  }
}

export function mirrorFeedback(frames: readonly MirrorFrame[]): MirrorFeedback | null {
  const take = new MirrorTake();
  frames.forEach(frame => take.push(frame));
  return take.finish();
}

function scoreRuns(frames: MirrorFrame[], runs: number[][]): MirrorFeedback | null {
  const intervals: number[] = [];
  const heights: { difference: number; travel: number }[] = [];
  let beats = 0;

  for (const run of runs) {
    beats += run.length;
    const drops = run.map(index => frames[index]);
    const height = median(drops.map(frame => frame.point.y));
    const sizes: number[] = [];
    for (let i = 1; i < run.length; i++) {
      intervals.push(drops[i].t - drops[i - 1].t);
      const ys = frames.slice(run[i - 1], run[i] + 1).map(frame => frame.point.y);
      sizes.push(Math.max(...ys) - Math.min(...ys));
    }
    const travel = Math.max(.045, median(sizes));
    for (const { point } of drops) heights.push({ difference: Math.abs(point.y - height), travel });
  }
  if (!beats) return null;

  const typicalInterval = median(intervals);
  const timingVariation = mean(intervals.map(interval => Math.abs(interval - typicalInterval)));
  const heightVariation = mean(heights.map(({ difference, travel }) => difference / travel));
  const timing = scoreBetween(timingVariation, Math.max(45, typicalInterval * .08), typicalInterval * .42);
  const placement = scoreBetween(heightVariation, .09, .36);
  return {
    total: Math.round((timing + placement) / 2),
    beats,
    measures: [
      {
        label: "节拍稳定性",
        score: timing,
        detail: `相邻拍点的间隔平均波动 ${Math.round(timingVariation)} 毫秒。`,
        advice: "下一轮心里匀速数拍，给每次回弹留出差不多的时间。",
      },
      {
        label: "落点高度",
        score: placement,
        detail: placement >= 85 ? "每次落手的高度很接近。" : "前后几次落手的高度有起伏。",
        advice: "下一轮想象胸前有一张桌面，每次轻轻点回同一高度。",
      },
    ],
  };
}
