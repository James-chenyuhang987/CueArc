/**
 * 构型的纯函数层：时长、段落时间轴、参与度包络、情绪柱状图分桶。
 *
 * 这里全部是纯函数，没有 React、没有网络、不碰音频引擎 —— 因为同一套逻辑要被三处
 * 消费：构型页的柱状图、指挥期的音量包络、以及后端的 prompt 结构提示（后端有一份
 * 等价实现，两边逻辑必须一致）。
 *
 * 一条贯穿设计的原则：**sections 是唯一真源**。柱状图不存任何图表数据、
 * 出声时间段不存 {start,end} 副本、高潮起止时间不做独立字段 —— 它们全都是
 * sections 的投影。同一事实存两份，用户改一次段落边界另一份就错，而且错得很安静：
 * 不报错，只是播出来不对。
 */
import type { FormationInstrument, MusicFormation, FormationSection } from "./api";
import { roundedSeconds } from "./duration";
export { totalDuration } from "./duration";

/** 一段参与区间：[t0, t1) 秒内以 weight 的权重出声。 */
export interface Span {
  t0: number;
  t1: number;
  weight: number;
}

/** 低于此权重视为「不出声」，用于算出声时间段的支撑集。 */
export const SILENT_THRESHOLD = 0.05;

/** 每段的起始时刻（秒）。sections 存 duration，start 由前缀和算出来。 */
export function sectionStarts(sections: FormationSection[]): number[] {
  const starts: number[] = [];
  let acc = 0;
  for (const s of sections) {
    starts.push(acc);
    acc += s.duration;
  }
  return starts;
}

/** 段落覆盖的总时长。不变式：应当等于 formation.global.total_duration。 */
export function sectionsSpan(sections: FormationSection[]): number {
  return sections.reduce((a, s) => a + s.duration, 0);
}

/** 输入已经对全曲取模的播放位置。同一段落内的进度决定渐强、渐弱的方向。 */
export function sectionPosition(sections: FormationSection[], seconds: number) {
  let start = 0;
  for (const [index, section] of sections.entries()) {
    const end = start + section.duration;
    if (seconds < end - 1e-8 || index === sections.length - 1) {
      const progress = Math.max(0, Math.min(1, (seconds - start) / section.duration));
      const direction = section.shape === "arch" ? (progress < .5 ? "rise" : "fall")
        : section.shape === "dip" ? (progress < .5 ? "fall" : "rise") : section.shape;
      const phase = section.shape === "arch" || section.shape === "dip" ? (progress * 2) % 1 : progress;
      return { index, section, progress, direction, phase };
    }
    start = end;
  }
  return null;
}

/**
 * 某件乐器的参与度包络，按时间升序、相邻同权重段已合并。
 *
 * ⚠️ 这里有一处**极易写反**的语义：`participation` 为空数组时表示**全程满参与**，
 * 不是全程静音。老项目（M4d 之前建的）和还没做构型的项目都是空数组 —— 若解释成
 * 静音，用户打开老项目会一点声音都没有，而且不报任何错，极难排查。
 */
export function participationEnvelope(
  formation: MusicFormation | null | undefined,
  instrumentId: string,
  fallbackDuration: number,
): Span[] {
  const full: Span[] = [{ t0: 0, t1: fallbackDuration, weight: 1 }];
  if (!formation || formation.sections.length === 0) return full;

  const inst = formation.instruments.find((i) => i.id === instrumentId);
  // 构型里没有这件乐器（用户在生成页手动加的），按满参与处理 —— 不能让它静音。
  if (!inst || inst.participation.length === 0) return full;

  const starts = sectionStarts(formation.sections);
  const spans: Span[] = [];
  formation.sections.forEach((s, i) => {
    // participation 比 sections 短时，缺的段按满参与补，同样是「宁可响不可哑」。
    const w = i < inst.participation.length ? inst.participation[i] : 1;
    const last = spans[spans.length - 1];
    if (last && Math.abs(last.weight - w) < 1e-6) {
      last.t1 = starts[i] + s.duration;
    } else {
      spans.push({ t0: starts[i], t1: starts[i] + s.duration, weight: w });
    }
  });
  return spans;
}

/** 在某个播放位置上的参与权重。position 应已对全曲时长取模。 */
export function weightAt(spans: Span[], position: number): number {
  for (const s of spans) {
    if (position >= s.t0 && position < s.t1) return s.weight;
  }
  return spans.length ? spans[spans.length - 1].weight : 1;
}

/**
 * 出声时间段 = 包络中权重高于阈值的区间。
 *
 * 注意它是包络的**支撑集**，不是另一份数据 —— 不要把结果存回构型里。
 */
export function audibleWindows(spans: Span[]): Array<{ start: number; end: number }> {
  const out: Array<{ start: number; end: number }> = [];
  for (const s of spans) {
    if (s.weight <= SILENT_THRESHOLD) continue;
    const last = out[out.length - 1];
    if (last && Math.abs(last.end - s.t0) < 1e-6) last.end = s.t1;
    else out.push({ start: s.t0, end: s.t1 });
  }
  return out;
}

/** 高潮区间 = is_climax 段的并集。与柱状图双向绑定，不做独立字段。 */
export function climaxWindow(sections: FormationSection[]): { start: number; end: number } | null {
  const starts = sectionStarts(sections);
  let start: number | null = null;
  let end = 0;
  sections.forEach((s, i) => {
    if (!s.is_climax) return;
    if (start === null) start = starts[i];
    end = starts[i] + s.duration;
  });
  return start === null ? null : { start, end };
}

/** 只有一段连续高潮。邻段可扩展它，选远处则移动它，取消中间一段则在此处结束。 */
export function toggleClimax(sections: FormationSection[], index: number): FormationSection[] {
  if (!sections[index]) return sections;
  const removing = sections[index].is_climax;
  const adjacent = !!(sections[index - 1]?.is_climax || sections[index + 1]?.is_climax);
  const trimEnd = removing && sections[index - 1]?.is_climax;
  return sections.map((section, i) => {
    const enabled = i === index ? !removing
      : section.is_climax && (removing ? !trimEnd || i < index : adjacent);
    return enabled === section.is_climax ? section : { ...section, is_climax: enabled };
  });
}

// ---------------- 情绪柱状图 ----------------

/** 目标柱数。固定「每秒一根」在 16 秒曲子上只有 16 根太粗、4 分钟上 240 根太密。 */
const TARGET_BARS = 40;
const MAX_BARS = 64;

/**
 * 按小节自适应选一个分桶单位（秒），让柱数接近 TARGET_BARS。
 *
 * 候选是「拍 / 1 小节 / 2 小节 / 4 小节 / 8 小节」，取柱数不超过 MAX_BARS 且最接近
 * 目标的那个。分界可以单独微调，不受柱宽限制。
 */
export function bucketSeconds(bpm: number, timeSignature: string, total: number): number {
  const beat = 60 / (bpm || 80) * 4 / (Number(timeSignature?.split("/")[1]) || 4);
  const beatsPerBar = Number(timeSignature?.split("/")[0]) || 4;
  const bar = beat * beatsPerBar;
  const candidates = [beat, bar, bar * 2, bar * 4, bar * 8, bar * 16, bar * 32, bar * 64];

  let best = candidates[0];
  let bestScore = Infinity;
  for (const unit of candidates) {
    const bars = Math.ceil(total / unit);
    if (bars > MAX_BARS) continue;
    const score = Math.abs(bars - TARGET_BARS);
    if (score < bestScore) {
      bestScore = score;
      best = unit;
    }
  }
  return best;
}

/** 段内按 shape 插值。t 是段内进度 0..1，prev 是上一段的平台值。 */
export function shapeValue(s: FormationSection, t: number, prev: number): number {
  const v = s.intensity;
  switch (s.shape) {
    case "rise":
      return v - (v - Math.min(prev, v * .75)) * (1 - t);
    case "fall":
      return v + (Math.max(prev, v + (1 - v) * .25) - v) * (1 - t);
    case "arch":
      return v - (v * 0.25) * Math.abs(2 * t - 1);
    case "dip":
      return v - (v * 0.25) * (1 - Math.abs(2 * t - 1));
    case "flat":
    default:
      return v;
  }
}

export interface EmotionBar {
  /** 桶中心时刻（秒） */
  t: number;
  value: number;
  /** 这根柱子落在哪个段落，用于整段联动拖拽与高亮 */
  sectionIndex: number;
  isClimax: boolean;
}

/**
 * 情绪柱状图数据 —— sections 的纯函数投影，不存任何图表数据。
 *
 * 不让语言模型直接返回逐点数值：长数组容易长度错、单调性乱、出现锯齿噪声，还得
 * 后处理平滑；更要命的是逐点数值会和段落结构互相矛盾，又成了双真源。模型只需要给
 * 每段的 intensity 和 shape —— 几十个 token，而且这两个量它给得比较靠谱。
 */
export function emotionBars(
  sections: FormationSection[],
  bpm: number,
  timeSignature: string,
): EmotionBar[] {
  const total = sectionsSpan(sections);
  if (total <= 0 || sections.length === 0) return [];

  const unit = bucketSeconds(bpm, timeSignature, total);
  const starts = sectionStarts(sections);
  const bars: EmotionBar[] = [];

  for (let t = 0; t < total - 1e-6; t += unit) {
    const center = t + Math.min(unit, total - t) / 2;
    let idx = sections.length - 1;
    for (let i = 0; i < sections.length; i++) {
      if (center >= starts[i] && center < starts[i] + sections[i].duration) {
        idx = i;
        break;
      }
    }
    const s = sections[idx];
    const prev = idx > 0 ? sections[idx - 1].intensity : 0;
    const progress = s.duration > 0 ? (center - starts[idx]) / s.duration : 0;
    bars.push({
      t: center,
      value: Math.max(0, Math.min(1, shapeValue(s, progress, prev))),
      sectionIndex: idx,
      isClimax: s.is_climax,
    });
  }
  return bars;
}

/** 分界 index 是右侧段落的索引。两段共享一个分界，首尾和其它段落不动。 */
export function moveBoundary(sections: FormationSection[], index: number, seconds: number): FormationSection[] {
  if (index <= 0 || index >= sections.length || !Number.isFinite(seconds)) return sections;
  const starts = sectionStarts(sections);
  const start = starts[index - 1];
  const end = starts[index] + sections[index].duration;
  const min = Math.min(0.5, sections[index - 1].duration, sections[index].duration);
  const boundary = Math.max(start + min, Math.min(end - min, roundedSeconds(seconds)));
  if (Math.abs(boundary - starts[index]) < 1e-8) return sections;
  const next = sections.slice();
  next[index - 1] = { ...next[index - 1], duration: boundary - start };
  next[index] = { ...next[index], duration: end - boundary };
  return next;
}

/** 构型里声明了但在整首曲子里全程不出声的乐器（生成时应跳过）。 */
export function silentInstruments(formation: MusicFormation): FormationInstrument[] {
  return formation.instruments.filter(
    (i) => i.participation.length > 0 && i.participation.every((w) => w <= SILENT_THRESHOLD),
  );
}
