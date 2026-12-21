/**
 * 跟练录制层。
 *
 * 为什么必须有：`ConductIntent` 没有时间戳，`ConductingModel` 的 `lastIctusAt`
 * 只保留最后一次，轨迹 `traj` 只滚动留 1200ms 且是 private。要评一整段的表现，
 * 现场那点状态根本不够 —— 得先把每一帧存下来，结束后一次性分析。
 *
 * 这一层同时是回放讲评的数据源，所以存的是原始样本而不是算好的指标：
 * 指标的算法还会改，原始数据不会。
 */

import type { ConductSample } from "../camera/cameraIntentSource";
import type { Point } from "./patterns";
import type { BeatGrid } from "./metronome";

export interface RecordedFrame {
  /** performance.now()，毫秒。 */
  t: number;
  beat: Point | null;
  expr: Point | null;
  ictus: boolean;
  /** 拍点的真实时刻。见 ConductSample.ictusAt —— 评分一律用它，不要用 `t`。 */
  ictusAt: number | null;
  effort: number;
}

export interface Recording {
  frames: RecordedFrame[];
  /** 拍网格。没有它就没法把手势时刻换算成拍号，也就没法评分。 */
  grid: BeatGrid;
  /** 录制起止（performance.now）。 */
  startedAt: number;
  endedAt: number;
}

/**
 * 一段录制的上限。
 *
 * 60fps × 90 秒 ≈ 5400 帧，每帧几个数字，内存上完全无所谓；设上限是防止
 * 用户忘了停、页面挂着跑一晚上。到上限就停止追加，已录的部分照常可用。
 */
const MAX_FRAMES = 20000;

/** 开头和结算都容许第一拍提前半拍，其余预备动作不计入拍数。 */
export const MATCH_WINDOW_RATIO = 0.5;
export function firstIctusTime(grid: BeatGrid): number {
  return grid.originPerf - (60000 / grid.bpm) * MATCH_WINDOW_RATIO;
}

export class SessionRecorder {
  private frames: RecordedFrame[] = [];
  private grid: BeatGrid | null = null;
  private startedAt = 0;
  private stoppedAt = 0;
  private recording = false;
  private firstHitAt = Infinity;
  private count = 0;
  private latest: number | null = null;

  get isRecording(): boolean {
    return this.recording;
  }

  get frameCount(): number {
    return this.frames.length;
  }

  /** 已录到的拍点数，UI 实时显示用。 */
  get ictusCount(): number {
    return this.count;
  }

  /** 最后一个拍点的真实时刻。跟练时用它做「刚才那一下早了/晚了」的即时反馈。 */
  get lastIctusAt(): number | null {
    return this.latest;
  }

  start(grid: BeatGrid): void {
    this.frames = [];
    this.grid = grid;
    this.firstHitAt = firstIctusTime(grid);
    this.count = 0;
    this.latest = null;
    this.startedAt = performance.now();
    this.stoppedAt = 0;
    this.recording = true;
  }

  /** 直接接到 `CameraIntentSource.onSample`。 */
  push = (s: ConductSample): void => {
    if (!this.recording || this.frames.length >= MAX_FRAMES) return;
    if (s.ictus && s.ictusAt !== null && s.ictusAt >= this.firstHitAt) {
      this.count++;
      this.latest = s.ictusAt;
    }
    this.frames.push({
      t: s.t,
      beat: s.beat,
      expr: s.expr,
      ictus: s.ictus,
      ictusAt: s.ictusAt,
      effort: s.intent.effort,
    });
  };

  stop(): Recording | null {
    this.recording = false;
    this.stoppedAt = performance.now();
    if (!this.grid || this.frames.length === 0) return null;
    return {
      frames: this.frames,
      grid: this.grid,
      startedAt: this.startedAt,
      endedAt: this.stoppedAt,
    };
  }
}

/** 取出所有拍点时刻（拐角的真实时刻，不是确认它的那一帧）。 */
export function ictusTimes(rec: Recording): number[] {
  const out: number[] = [];
  for (const f of rec.frames) if (f.ictus && f.ictusAt !== null) out.push(f.ictusAt);
  return out;
}

/**
 * 切出来的一小节。
 *
 * 带上 `index`（网格上的第几小节，0 起）而不只是点集，是因为「力度对应」要拿
 * 每一小节的拍型大小去比**乐曲那一小节写下的力度** —— 用户少打了开头两小节的话，
 * 按顺序对齐就会拿第 3 小节的动作去比第 1 小节的力度，相关系数变成噪声。
 */
export interface Bar {
  index: number;
  points: Point[];
}

/** 一小节至少要有这么多帧才算数：30fps 下最短的一小节（2/4 @ 168BPM）也有 21 帧。 */
const MIN_FRAMES_PER_BAR = 12;

/**
 * 有实际强拍就用它划分小节；漏掉某个强拍时，仅该边界回退到乐谱时间。
 * 末小节用乐谱终点收尾，最后一帧通常比终点略早，无需等下一首的第一拍。
 */
export function splitBars(rec: Recording, downbeats: { bar: number; t: number }[] = []): Bar[] {
  const { grid } = rec;
  const barMs = (60000 / grid.bpm) * grid.meter;
  const boundaries = new Map(downbeats.map(({ bar, t }) => [bar, t]));
  const edge = (bar: number) => boundaries.get(bar) ?? grid.originPerf + bar * barMs;
  const frames = rec.frames.filter(f => f.beat);
  if (!frames.length || !Number.isFinite(barMs) || barMs <= 0) return [];

  // 允许一帧左右的采样误差。乐曲或手势提前结束时，不能把半截轨迹当作完整拍型。
  const tolerance = Math.min(120, medianFrameIntervalMs(rec) * 1.6);
  const end = Math.min(rec.endedAt, frames[frames.length - 1].t + tolerance);
  const bars: Bar[] = [];
  let i = 0;
  for (let b = 0; edge(b + 1) <= end + .001; b++) {
    const from = edge(b), to = edge(b + 1);
    while (i < frames.length && frames[i].t < from) i++;
    const start = i;
    while (i < frames.length && frames[i].t < to) i++;
    if (i - start < MIN_FRAMES_PER_BAR || frames[start].t > from + tolerance ||
        frames[i - 1].t < to - tolerance) continue;
    bars.push({ index: b, points: frames.slice(start, i).map(f => f.beat!) });
  }
  return bars;
}

/** 录制的实际帧间隔中位数（毫秒）。评分要按同样的采样率去算模板的基准值。 */
export function medianFrameIntervalMs(rec: Recording): number {
  const dts: number[] = [];
  for (let i = 1; i < rec.frames.length; i += 1) {
    const dt = rec.frames[i].t - rec.frames[i - 1].t;
    if (dt > 0) dts.push(dt);
  }
  if (!dts.length) return 1000 / 30;
  dts.sort((a, b) => a - b);
  return dts[Math.floor(dts.length / 2)];
}
