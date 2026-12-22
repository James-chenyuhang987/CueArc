import { useState } from "react";
import type { DualFeedback } from "../../lib/dualJudge";
import { sides } from "../../lib/camera/dualBeat";
import type { LiveReport } from "../../lib/trianaJudge";
import { gradeText, performanceFeedback, type ConductStats } from "../../lib/conductJudge";
import styles from "./ConductRecap.module.css";

interface Props {
  stats: ConductStats | null;
  camera: boolean;
  liveReport?: LiveReport | null;
  dualBeat: boolean;
  hands: DualFeedback;
  onClose: () => void;
}

const grades = ["perfect", "hit", "miss"] as const;

function LiveDetails({ live }: { live: LiveReport }) {
  const left = live.crescendo;
  return <>
    <div className={styles.breakdown}>
      <b>右手节拍 {live.right == null ? "暂不评分" : live.right + " 分"}</b>
      <b>左手力度 {left?.tracked ? left.score + " 分 · 占 10%" : left ? "追踪不足" : "未完成渐强"}</b>
    </div>
    <div className={styles.metrics}>
      <span>换拍后命中 <b>{live.switches ? live.switched + "/" + live.switches : "—"}</b></span>
      <span>落点偏差中位数 <b>{live.typical == null ? "—" : live.typical + " ms"}</b></span>
      <span>漏拍 <b>{live.omitted}</b>　多挥 <b>{live.extra}</b></span>
      <span>追踪中断 <b>{live.lost} 拍</b></span>
    </div>
    <p>{live.advice}{left?.advice}</p>
    <details className={styles.rules}>
      <summary>评分依据</summary>
      右手占 90%，完美 100、命中 75、未命中 0。3/4 前后约 83 毫秒内完美、175 毫秒内命中。
      6/8 两大拍分别为 100 和 210 毫秒。
      横向走向不清，或连续三拍早晚交替且两次偏差变化都超过 120 毫秒时，完美降为命中。
      本次横向提示 {live.direction} 拍，早晚交替 {live.uneven} 拍。每次多挥按半拍零分计。换拍统计取每次切换后的首小节。
      追踪中断的拍跳过，追踪不足八成或有效拍少于 10 拍时不出分。
      第 32–33 小节左手占 10%，其中持续抬掌占八成，逐渐展开占两成，双手数据不足时只显示右手分。
    </details>
  </>;
}

function Score({ stats: raw, hand = "", camera, liveReport: live }: Pick<Props, "stats" | "camera" | "liveReport"> & { hand?: string }) {
  const result = raw && !live ? performanceFeedback(raw) : null;
  const stats = live?.stats ?? raw;
  const score = live ? live.score : result?.score;
  return stats && (live || result) ? <>
    <div className={styles.body}>
      <div className={styles.dial} data-score={score ?? undefined}
        title={live ? undefined
            : "每拍按完美 100、命中 70、未命中 0 取平均。全部完美得满分。"}
        aria-label={score == null ? "样本不足" : `${hand}挥拍得分 ${score}，满分 100`}>
        <svg aria-hidden="true" viewBox="0 0 100 100">
          <circle cx="50" cy="50" r="46" fill="none" stroke="#ffffff1a" strokeWidth="4" />
          <circle cx="50" cy="50" r="46" fill="none" stroke="currentColor" strokeWidth="4"
            pathLength="100" strokeDasharray={(score ?? 0) + " 100"} transform="rotate(-90 50 50)" />
        </svg>
        <strong>{score ?? "—"}</strong><span>{score == null ? "样本不足" : live && !live.crescendo?.tracked ? "仅右手" : "/ 100"}</span>
      </div>
      <div className={styles.detail}>
        <div className={styles.streak}>最高连击 <strong>{stats.best}</strong></div>
        <div className={styles.bar} aria-hidden="true">
          {grades.map(g => stats.counts[g] ? <i key={g} data-mark={g} style={{ flex: stats.counts[g] }} /> : null)}
        </div>
        <div className={styles.totals}>
          {grades.map(g => <span key={g} data-mark={g}>{gradeText[g]} <b>{stats.counts[g]}</b></span>)}
        </div>
      </div>
    </div>
    {live ? <LiveDetails live={live} /> : <p>{result?.advice}</p>}
  </> : <div className={styles.empty}>
    <strong>还没识别到{hand}挥拍</strong>
    <p>{camera ? "让手掌进入识别区，跟着光点落手回弹。" : "确认手机已连接，跟着光点轻挥手机。"}</p>
  </div>;
}

export function ConductRecap({ stats, hands, dualBeat, camera, onClose, liveReport }: Props) {
  const hasPair = !!(hands.left.verdict || hands.right.verdict);
  const [paired, setPaired] = useState(hasPair ? !stats || dualBeat : !stats && dualBeat);
  const result = stats && !liveReport && performanceFeedback(stats);
  return (
    <div className={styles.veil}>
      <section className={styles.recap} data-paired={paired} aria-label="本次指挥结果" aria-live="polite">
        <header>
          <h2>{paired ? "双手挥拍" : !liveReport ? "本次挥拍" : liveReport.complete ? "现场指挥总评" : "现场指挥片段"}</h2>
          {hasPair && stats ? <button type="button" className={styles.switchResult}
            onClick={() => setPaired(!paired)}>{paired ? "查看单手成绩" : "查看双手成绩"}</button>
            : liveReport ? <span>已追踪 {liveReport.total}/{liveReport.expected} 拍</span>
            : result && <span>已判定 {result.total} 拍</span>}
          <button type="button" onClick={onClose} aria-label="收起结果，返回舞台" title="返回舞台">
            <svg aria-hidden="true" viewBox="0 0 20 20" width="18" height="18">
              <path d="M5 5L15 15M5 15L15 5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </button>
        </header>
        {paired ? <div className={styles.pair}>
          {sides.map(side => {
            const label = side === "left" ? "左手" : "右手";
            return <div key={side} data-hand={side}>
              <h3>{label}</h3>
              <Score stats={hands[side].verdict} hand={label} camera />
            </div>;
          })}
        </div> : <Score stats={stats} camera={camera} liveReport={liveReport} />}
      </section>
    </div>
  );
}
