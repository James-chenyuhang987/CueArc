import type { Project } from "./api";
import { meterInfo } from "./meter";

export const durationOptions = [
  { id: "short", label: "短乐曲", seconds: 16, hint: "16 秒" },
  { id: "medium", label: "中乐曲", seconds: 48, hint: "48 秒" },
  { id: "long", label: "长乐曲", seconds: 120, hint: "2 或 3 分钟" },
] as const;

// 旧项目和内置曲目可能有自己的时长。以秒数为准，不把它们套入最近的预设。
export function totalDuration(project: Project): number {
  return project.total_duration ?? project.segment_duration ?? durationOptions[0].seconds;
}

export function durationPreset(seconds: number) {
  return durationOptions.find((item) => item.seconds === seconds || (item.id === "long" && seconds === 180));
}

export function durationLabel(seconds: number): string {
  const preset = durationPreset(seconds);
  const time = seconds === 120 || seconds === 180 ? `${seconds / 60} 分钟` : `${roundedSeconds(seconds)} 秒`;
  return preset ? `${preset.label} · ${time}` : time;
}

export const roundedSeconds = (seconds: number) => Math.round(seconds * 100) / 100;

/** 分界在表格内以秒输入，时间轴、试听和指挥统一用分秒。 */
export function clockTime(seconds: number): string {
  const t = roundedSeconds(Math.max(0, seconds));
  const m = Math.floor(t / 60);
  const [whole, fraction] = String(roundedSeconds(t % 60)).split(".");
  return `${m}:${whole.padStart(2, "0")}${fraction ? "." + fraction : ""}`;
}

/** 完整时间表在构型和试听时间条中，长曲的标题只显示开头拍号与换拍次数。 */
export function meterSummary({ time_signature, meter_changes = [] }: Pick<Project, "time_signature" | "meter_changes">) {
  if (meter_changes.length > 3) return time_signature + " 起 · " + meter_changes.length + " 次换拍";
  return time_signature + meter_changes.map(c => " · " + clockTime(c.at) + " 转 " + c.time_signature).join("");
}

export function loopPosition(elapsed: number, duration?: number): number {
  const current = Math.max(0, elapsed);
  return duration && duration > 0 ? current % duration : current;
}

/** 匀速识别参考，非均分拍的每次实际落点由 meterPosition 给出。 */
export function conductingPulse(bpm: number, timeSignature: string) {
  const { pulseBpm, meter } = meterInfo(timeSignature, bpm);
  return { bpm: pulseBpm, beatsPerBar: meter };
}
