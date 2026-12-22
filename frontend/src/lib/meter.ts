import type { MeterChange, Project, ScoreGuide, Take } from "./api";
import type { Meter } from "./teaching/patterns";

/** BPM 始终是四分音符速度。大拍的分组须与 backend/meter.py 一致。 */
export const METER_OPTIONS = ["4/4", "3/4", "2/4", "1/4", "2/2", "3/8", "6/8", "9/8", "12/8", "5/8", "7/8", "5/4"] as const;

export function normalizeMeter(value: string) {
  const raw = value?.trim().replace("／", "/");
  if (raw === "3/3") return "3/4";
  const [n, d] = raw?.split("/").map(Number) ?? [];
  return Number.isInteger(n) && n > 0 && n <= 16 && [2, 4, 8, 16].includes(d) && raw.split("/").length === 2
    ? n + "/" + d : "4/4";
}

function beatGroups(n: number, unit: number): number[] {
  if (n === 3 && unit === 8) return [3];
  if (n <= 4) return Array(n).fill(1);
  if (n === 5) return unit === 8 ? [2, 3] : [3, 2];
  if (n === 7) return [2, 2, 3];
  if (n % 3 === 0 && n <= 12) return Array(n / 3).fill(3);
  const count = Math.min(4, Math.floor(n / 2));
  return Array.from({ length: count }, (_, i) => Math.floor(n / count) + Number(i >= count - n % count));
}

export function meterInfo(signature: string, bpm: number) {
  const timeSignature = normalizeMeter(signature);
  const [n, unit] = timeSignature.split("/").map(Number);
  const groups = beatGroups(n, unit);
  const meter = groups.length as Meter;
  const unitSeconds = 60 / (bpm > 0 ? bpm : 80) * 4 / unit;
  const barSeconds = unitSeconds * n;
  const grouping = groups.some(g => g > 1) ? groups.join("+") : "";
  return { timeSignature, groups, meter, grouping, unitSeconds, barSeconds, pulseBpm: 60 * meter / barSeconds };
}

export function meterPlan(initial: string, changes: MeterChange[] | undefined, duration: number): MeterChange[] {
  const byTime = new Map<number, string>();
  for (const change of changes ?? []) {
    if (change.at > 0 && change.at < duration) byTime.set(change.at, normalizeMeter(change.time_signature));
  }
  const plan = [{ at: 0, time_signature: normalizeMeter(initial) }];
  for (const [at, time_signature] of [...byTime].sort((a, b) => a[0] - b[0])) {
    if (plan[plan.length - 1].time_signature !== time_signature) plan.push({ at, time_signature });
  }
  return plan;
}

export function matchesTempo(project: Project, take: Take) {
  const recorded = Array.isArray(take.params.meter_changes) ? take.params.meter_changes as MeterChange[] : [];
  const planned = project.meter_changes ?? [];
  return (take.params.bpm == null || take.params.bpm === project.bpm)
    && (typeof take.params.time_signature !== "string" || normalizeMeter(take.params.time_signature) === normalizeMeter(project.time_signature))
    && recorded.length === planned.length
    && recorded.every((r, i) => r?.time_signature === planned[i].time_signature && Math.abs(r.at - planned[i].at) < 1e-5);
}

export interface MeterPulse {
  at: number;
  /** 大拍的完整时长，单位为音乐秒。 */
  length: number;
  /** 本拍在当前拍号区间内的序号，从零开始。 */
  beat: number;
  inBar: number;
  span: number;
  gradeable: boolean;
}

const EPS = 1e-8;

/** 只在换拍点及循环起点重置。段落表单独控制表情手，不能重置小节。 */
export function createMeterTimeline(bpm: number, signature: string, changes: MeterChange[] | undefined, total: number,
  playback: "loop" | "once" = "loop", guide?: ScoreGuide, inTwo = false) {
  const duration = total > 0 && Number.isFinite(total) ? total : 16;
  const plan = meterPlan(signature, changes, duration);
  const spans = plan.map(({ at, time_signature }, i) => ({
    ...meterInfo(time_signature, bpm), start: at, end: plan[i + 1]?.at ?? duration,
  }));
  const score = playback === "once" && plan.length === 1 && guide?.time_signature === signature
    && guide.bpm === bpm && guide.duration === duration ? guide : undefined;
  // 快板按两大拍指挥时，谱面、播放速度与小节长度都不变。
  const step = score && signature === "4/4" && inTwo ? 2 : 1;
  if (step === 2) {
    Object.assign(spans[0], { meter: 2, groups: [2, 2], grouping: "2+2", pulseBpm: bpm / 2 });
  }
  const excerpt = score && {
    id: score.id, step,
    first: score.count_in_beats / step,
    last: Math.floor(score.last_beat / step),
    start: score.count_in_beats * 60 / bpm,
    release: (score.last_beat + 1) * 60 / bpm,
    leadIn: score.count_in_beats ? 0 : spans[0].barSeconds,
  };
  const pulses: MeterPulse[] = [];
  for (const [span, section] of spans.entries()) {
    const { start, end, groups, barSeconds, unitSeconds } = section;
    for (let bar = 0; start + bar * barSeconds < end - EPS; bar++) {
      let at = start + bar * barSeconds;
      for (const [i, count] of groups.entries()) {
        if (at >= end - EPS) break;
        const length = unitSeconds * count;
        // 换拍前的零头不能短到比摄像头的防抖间隔还短。给最快 1.3 倍的指挥
        // 也留出回弹时间。独立短区间的第一拍仍保留，不吞掉用户指定的强拍。
        const beat = bar * groups.length + i;
        const minimum = beat === 0 ? Math.min(.24, length * .5) : length * .7;
        pulses.push({ at, length, beat, inBar: i + 1, span, gradeable: end - at >= minimum - EPS });
        at += length;
      }
    }
  }
  return { spans, pulses, duration, excerpt, looping: playback === "loop" };
}

export type MeterTimeline = ReturnType<typeof createMeterTimeline>;

export function meterPosition(timeline: MeterTimeline, elapsed: number) {
  const { spans, pulses, duration, looping } = timeline;
  const time = Math.max(0, elapsed);
  const loop = looping ? Math.floor(time / duration) : 0;
  const seconds = looping ? time - loop * duration : Math.min(time, duration);
  let lo = 0, hi = pulses.length;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >>> 1;
    if (pulses[mid].at <= seconds + EPS) lo = mid;
    else hi = mid;
  }
  const pulse = pulses[lo];
  const span = spans[pulse.span];
  const next = spans[pulse.span + 1] ?? (looping ? spans[0] : undefined);
  // 不足一挥的尾拍接在前一挥上，一次回弹直接带向新的第一拍。
  // serial 仍指向音乐本身的网格，避免改变音轨、换拍时间或旧判定的编号。
  const motionIndex = !pulse.gradeable && pulse.beat > 0 ? lo - 1 : lo;
  const motion = pulses[motionIndex];
  const following = pulses[motionIndex + 1];
  const landing = following?.span !== pulse.span || !following.gradeable;
  const motionEnd = landing ? span.end : following.at;
  const phase = Math.max(0, (seconds - motion.at) / (motionEnd - motion.at));
  const remaining = span.end - seconds;
  // 曲末与开头同拍号时，下次换拍发生在下一轮。倒计时跨轮，显示的时间仍在曲内。
  const nextLoop = next?.timeSignature === span.timeSignature;
  const nextSpan = nextLoop ? spans[1] : next;
  return {
    span, seconds, loop, pulse, serial: loop * pulses.length + lo,
    beat: motion.beat + phase, motionSerial: loop * pulses.length + motionIndex,
    landingMeter: landing && next && (next.meter !== span.meter || motion.inBar !== span.meter) ? next.meter : undefined,
    next: nextSpan ? { signature: nextSpan.timeSignature, remaining: remaining + (nextLoop ? nextSpan.start : 0),
      at: nextSpan.start, nextLoop, restart: nextSpan === spans[0] } : null,
  };
}
export type MeterPosition = ReturnType<typeof meterPosition>;

/** 小节内每一挥的实际长度。长短拍按比例分配，换拍前的预备时间归入最后一挥。 */
export function measureProgress(timeline: MeterTimeline, position: MeterPosition) {
  const { pulses } = timeline;
  const index = position.motionSerial % pulses.length;
  const current = pulses[index];
  const start = index - current.inBar + 1;
  const strokes = [];
  for (let i = start; i < start + position.span.meter; i++) {
    const pulse = pulses[i];
    if (!pulse || pulse.span !== current.span || !pulse.gradeable) break;
    const following = pulses[i + 1];
    const end = following?.span === current.span && following.gradeable ? following.at : position.span.end;
    const length = end - pulse.at;
    strokes.push({
      length, current: i === index,
      progress: Math.max(0, Math.min(1, (position.seconds - pulse.at) / length)),
    });
  }
  return strokes;
}
