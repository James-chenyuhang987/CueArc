import type { MeterChange, Project, Take } from "./api";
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
export function createMeterTimeline(bpm: number, signature: string, changes: MeterChange[] | undefined, total: number) {
  const duration = total > 0 && Number.isFinite(total) ? total : 16;
  const plan = meterPlan(signature, changes, duration);
  const spans = plan.map(({ at, time_signature }, i) => ({
    ...meterInfo(time_signature, bpm), start: at, end: plan[i + 1]?.at ?? duration,
  }));
  const pulses: MeterPulse[] = [];
  for (const [span, section] of spans.entries()) {
    const { start, end, groups, barSeconds, unitSeconds } = section;
    for (let bar = 0; start + bar * barSeconds < end - EPS; bar++) {
      let at = start + bar * barSeconds;
      for (const [i, count] of groups.entries()) {
        if (at >= end - EPS) break;
        const length = unitSeconds * count;
        // 截到不足半拍的尾巴只做预备，不要求玩家在换拍前抢打两下。
        pulses.push({ at, length, beat: bar * groups.length + i, inBar: i + 1, span,
          gradeable: end - at >= Math.min(.24, length * .5) - EPS });
        at += length;
      }
    }
  }
  return { spans, pulses, duration };
}

export type MeterTimeline = ReturnType<typeof createMeterTimeline>;

export function meterPosition(timeline: MeterTimeline, elapsed: number) {
  const { spans, pulses, duration } = timeline;
  const time = Math.max(0, elapsed);
  const loop = Math.floor(time / duration);
  const seconds = time - loop * duration;
  let lo = 0, hi = pulses.length;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >>> 1;
    if (pulses[mid].at <= seconds + EPS) lo = mid;
    else hi = mid;
  }
  const pulse = pulses[lo];
  const span = spans[pulse.span];
  const next = spans[pulse.span + 1] ?? spans[0];
  const remaining = span.end - seconds;
  const untilChange = next.timeSignature === span.timeSignature && spans.length > 1
    ? remaining + next.end : remaining;
  const nextSpan = next.timeSignature === span.timeSignature ? spans[1] : next;
  return {
    span, seconds, loop, pulse, serial: loop * pulses.length + lo,
    beat: pulse.beat + Math.max(0, (seconds - pulse.at) / pulse.length),
    next: nextSpan ? { signature: nextSpan.timeSignature, remaining: untilChange,
      restart: nextSpan === spans[0] } : null,
  };
}
export type MeterPosition = ReturnType<typeof meterPosition>;
