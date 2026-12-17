import type { FeedbackMeasure } from "../../lib/teaching/mirrorFeedback";
import styles from "./ScoreReport.module.css";

interface Props {
  total: number;
  complete?: boolean;
  measures: FeedbackMeasure[];
  evidence?: string;
}

export function PracticeFeedback({ total, measures, evidence, complete = true }: Props) {
  const ranked = [...measures].sort((a, b) => b.score - a.score);
  const best = ranked[0];
  const lowest = ranked[ranked.length - 1];
  if (!best || !lowest) return null;
  const needsWork = lowest.score < 85;
  const showBest = best.score >= 85 || best.score > lowest.score;
  return (
    <section className={styles.feedback} aria-label="练习反馈" role="status">
      <div className={styles.feedbackHeader}>
        <h3>{complete ? "本轮反馈" : "本轮反馈 · 片段得分"}</h3>
        {evidence && <span>{evidence}</span>}
      </div>
      <div className={styles.feedbackTotal}><strong>{total}</strong><span> / 100</span></div>
      <dl className={styles.measures}>
        {measures.map((item) => (
          <div key={item.label}><dt>{item.label}</dt><dd>{Math.round(item.score)} 分</dd></div>
        ))}
      </dl>
      {showBest && <p><strong>{best.score >= 85 ? "做得好" : "表现较好"} · {best.label}</strong>{best.detail}</p>}
      {!complete ? (
        <p><strong>下轮重点 · 完成整轮</strong>手保持在画面内，跟着伴奏练到最后一拍。</p>
      ) : needsWork ? (
        <p><strong>下轮重点 · {lowest.label}</strong>{lowest.advice}</p>
      ) : (
        <p><strong>继续保持</strong>下一轮保持同样的节奏和动作。</p>
      )}
    </section>
  );
}
