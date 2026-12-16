import { LESSONS } from "./curriculum";

const key = "cuearc.lessonScores.v1";

// 只保留整轮的最高分。未完成的尝试和手部轨迹都不写入设备。
export function readScores(): Record<string, number> {
  try {
    const values = JSON.parse(localStorage.getItem(key) ?? "{}");
    return Object.fromEntries(LESSONS.filter(({ id }) =>
      Number.isFinite(values?.[id]) && values[id] >= 0 && values[id] <= 100
    ).map(({ id }) => [id, values[id]]));
  } catch { return {}; }
}

export function recordScore(id: string, total: number) {
  try {
    const scores = readScores();
    scores[id] = Math.max(scores[id] ?? 0, Math.round(total));
    localStorage.setItem(key, JSON.stringify(scores));
  } catch { /* 隐私浏览仍然提供本轮反馈。 */ }
}
