import { LESSONS } from "./curriculum";
import { ADVANCED_LESSONS } from "./advanced";

const scoreKey = (advanced: boolean) => advanced ? "cuearc.advancedScores.v1" : "cuearc.lessonScores.v1";

// 只保留整轮的最高分。未完成的尝试和手部轨迹都不写入设备。
export function readScores(advanced = false): Record<string, number> {
  try {
    const values = JSON.parse(localStorage.getItem(scoreKey(advanced)) ?? "{}");
    const lessons = advanced ? ADVANCED_LESSONS : LESSONS;
    return Object.fromEntries(lessons.filter(({ id }) =>
      Number.isFinite(values?.[id]) && values[id] >= 0 && values[id] <= 100
    ).map(({ id }) => [id, values[id]]));
  } catch { return {}; }
}

export function recordScore(id: string, total: number) {
  try {
    const advanced = ADVANCED_LESSONS.some(l => l.id === id);
    const scores = readScores(advanced);
    scores[id] = Math.max(scores[id] ?? 0, Math.round(total));
    localStorage.setItem(scoreKey(advanced), JSON.stringify(scores));
  } catch { /* 隐私浏览仍然提供本轮反馈。 */ }
}
