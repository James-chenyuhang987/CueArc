import type { Project } from "./api";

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

export function loopPosition(elapsed: number, duration?: number): number {
  const current = Math.max(0, elapsed);
  return duration && duration > 0 ? current % duration : current;
}

/** 项目 BPM 按四分音符计。手势识别和两处指挥图都要按同一种大拍计时。 */
export function conductingPulse(bpm: number, timeSignature: string) {
  const [beats, unit] = timeSignature.split("/").map(Number);
  if (beats === 6 && unit === 8) return { bpm: bpm * 2 / 3, beatsPerBar: 2 };
  const valid = beats >= 1 && beats <= 16 && Number.isInteger(beats) && [2, 4, 8, 16].includes(unit);
  return valid ? { bpm: bpm * unit / 4, beatsPerBar: beats } : { bpm, beatsPerBar: 4 };
}
