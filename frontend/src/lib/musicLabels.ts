import type { InstrumentRole, ScoreStatus } from "./api";

export const roleNames: Record<InstrumentRole, string> = {
  melody: "主旋律", harmony: "和声", bass: "低音", rhythm: "节奏",
};

export const composerNames: Record<ScoreStatus["composer"], string> = {
  llm: "语言模型写谱", remote: "外部符号模型", algorithmic: "规则作曲",
};

export const rendererNames: Record<ScoreStatus["renderer"], string> = {
  sf2: "内置采样音源", fluidsynth: "FluidSynth", builtin: "内置合成",
};

export function keyName(key: string): string {
  const match = /^([A-G])([b#]?) (major|minor)$/.exec(key);
  if (!match) return key;
  const accidental = match[2] === "b" ? "降" : match[2] === "#" ? "升" : "";
  return `${accidental}${match[1]}${match[3] === "major" ? " 大调" : " 小调"}`;
}
