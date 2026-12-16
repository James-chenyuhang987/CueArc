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

const MIN_BEATS = 4;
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

/** Self-paced practice. Score observed landings from the same continuous run. */
export function mirrorFeedback(frames: readonly MirrorFrame[]): MirrorFeedback | null {
  let sectionStart = 0;
  let nextLanding = 0;
  let run: number[] = [];
  const intervals: number[] = [];
  const heights: { difference: number; travel: number }[] = [];
  let beats = 0;

  const includeRun = () => {
    if (run.length < MIN_BEATS) return;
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
  };

  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i];
    const previous = frames[i - 1];
    if (previous && (frame.hand !== previous.hand || frame.t - previous.t > MAX_FRAME_GAP)) {
      includeRun();
      run = [];
      sectionStart = nextLanding = i;
    }
    if (frame.ictusAt === null || frame.ictusAt < frames[sectionStart].t || frame.ictusAt > frame.t) continue;

    // Detection arrives after the turn. Use the closest frame to its original timestamp.
    while (nextLanding < i && Math.abs(frames[nextLanding + 1].t - frame.ictusAt) <=
      Math.abs(frames[nextLanding].t - frame.ictusAt)) nextLanding++;
    const last = run[run.length - 1];
    if (last !== undefined && nextLanding <= last) continue;
    if (last !== undefined && frames[nextLanding].t - frames[last].t > MAX_BEAT_GAP) {
      includeRun();
      run = [];
    }
    run.push(nextLanding);
  }
  includeRun();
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
