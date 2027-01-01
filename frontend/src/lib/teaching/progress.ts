import type { ConductMode } from "../conductMode";
import { LESSONS } from "./curriculum";
import { ADVANCED_LESSONS } from "./advanced";

const scoreKey = (advanced: boolean, mode: ConductMode) => mode === "baton"
  ? advanced ? "cuearc.baton.advancedScores.v1" : "cuearc.baton.lessonScores.v1"
  : advanced ? "cuearc.advancedScores.v1" : "cuearc.lessonScores.v1";

// 只保留整轮的最高分。未完成的尝试和手部轨迹都不写入设备。
export function readScores(advanced = false, mode: ConductMode = "camera"): Record<string, number> {
  try {
    const values = JSON.parse(localStorage.getItem(scoreKey(advanced, mode)) ?? "{}");
    const lessons = advanced ? ADVANCED_LESSONS : LESSONS;
    return Object.fromEntries(lessons.filter(({ id }) =>
      Number.isFinite(values?.[id]) && values[id] >= 0 && values[id] <= 100
    ).map(({ id }) => [id, values[id]]));
  } catch { return {}; }
}

export function recordScore(id: string, total: number, mode: ConductMode = "camera") {
  try {
    const advanced = ADVANCED_LESSONS.some(l => l.id === id);
    const scores = readScores(advanced, mode);
    scores[id] = Math.max(scores[id] ?? 0, Math.round(total));
    localStorage.setItem(scoreKey(advanced, mode), JSON.stringify(scores));
  } catch { /* 隐私浏览仍然提供本轮反馈。 */ }
}
