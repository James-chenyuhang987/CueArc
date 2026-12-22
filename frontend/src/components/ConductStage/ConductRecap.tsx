import { useState } from "react";
import type { DualFeedback } from "../../lib/dualJudge";
import { sides } from "../../lib/camera/dualBeat";
import type { CrescendoResult } from "../../lib/triana";
import { liveScore, gradeText, performanceFeedback, type ConductStats } from "../../lib/conductJudge";
import styles from "./ConductRecap.module.css";

interface Props {
  stats: ConductStats | null;
  camera: boolean;
  crescendo?: CrescendoResult | null;
  dualBeat: boolean;
  hands: DualFeedback;
  onClose: () => void;
}

const grades = ["perfect", "hit", "miss"] as const;

function Score({ stats, hand = "", camera, crescendo }: Pick<Props, "stats" | "camera" | "crescendo"> & { hand?: string }) {
  const result = stats && performanceFeedback(stats);
  const live = stats && crescendo !== undefined ? liveScore(stats, crescendo) : null;
  const score = live?.score ?? result?.score;
  return stats && result ? <>
    <div className={styles.body}>
      <div className={styles.dial} data-score={score}
        title={live ? "右手按完美 100、命中 85、未命中 0 取平均。完成渐强段后，左手占总评 10%。"
            : "每拍按完美 100、命中 70、未命中 0 取平均。全部完美得满分。"}
        aria-label={`${hand}挥拍得分 ${score}，满分 100`}>
        <svg aria-hidden="true" viewBox="0 0 100 100">
          <circle cx="50" cy="50" r="46" fill="none" stroke="#ffffff1a" strokeWidth="4" />
          <circle cx="50" cy="50" r="46" fill="none" stroke="currentColor" strokeWidth="4"
            pathLength="100" strokeDasharray={score + " 100"} transform="rotate(-90 50 50)" />
        </svg>
        <strong>{score}</strong><span>/ 100</span>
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
    {live && <div className={styles.breakdown}>
      <b>右手节拍 {live.right} 分</b>
      <b>左手力度 {crescendo ? crescendo.score + " 分 · 占 10%" : "未演奏至渐强段"}</b>
    </div>}
    <p>{result.advice}{crescendo && (!crescendo.tracked ? "渐强时请让两手同时入镜。"
      : crescendo.score >= 80 ? "左手渐强很连贯。" : "渐强时从低处慢慢抬高左掌，向外展开。")}</p>
  </> : <div className={styles.empty}>
    <strong>还没识别到{hand}挥拍</strong>
    <p>{camera ? "让手掌进入识别区，跟着光点落手回弹。" : "确认手机已连接，跟着光点轻挥手机。"}</p>
  </div>;
}

export function ConductRecap({ stats, hands, dualBeat, camera, onClose, crescendo }: Props) {
  const hasPair = !!(hands.left.verdict || hands.right.verdict);
  const [paired, setPaired] = useState(hasPair ? !stats || dualBeat : !stats && dualBeat);
  const result = stats && performanceFeedback(stats);
  return (
    <div className={styles.veil}>
      <section className={styles.recap} data-paired={paired} aria-label="本次指挥结果" aria-live="polite">
        <header>
          <h2>{paired ? "双手挥拍" : crescendo !== undefined ? "现场指挥总评" : "本次挥拍"}</h2>
          {hasPair && stats ? <button type="button" className={styles.switchResult}
            onClick={() => setPaired(!paired)}>{paired ? "查看单手成绩" : "查看双手成绩"}</button>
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
        </div> : <Score stats={stats} camera={camera} crescendo={crescendo} />}
      </section>
    </div>
  );
}
