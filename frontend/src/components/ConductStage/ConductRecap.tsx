import { useState } from "react";
import type { DualFeedback } from "../../lib/dualJudge";
import { sides } from "../../lib/camera/dualBeat";
import { cubanaTiming, type LiveReport } from "../../lib/cubanaJudge";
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
  const { left, stick, changes, right, score, total, expected } = live;
  const expression = stick ?? left;
  return <div className={styles.live}>
    <div className={styles.body}>
      <div className={styles.dial} data-score={score ?? undefined} aria-label={score == null ? "暂无总评" : `总分 ${score}`}>
        <svg aria-hidden="true" viewBox="0 0 100 100">
          <circle cx="50" cy="50" r="46" fill="none" stroke="#ffffff1a" strokeWidth="4" />
          <circle cx="50" cy="50" r="46" fill="none" stroke="currentColor" strokeWidth="4"
            pathLength="100" strokeDasharray={(score ?? 0) + " 100"} transform="rotate(-90 50 50)" />
        </svg>
        <strong>{score ?? "—"}</strong><span>{score == null ? "暂无总评" : "/ 100"}</span>
      </div>
      <div className={styles.detail}>
        <div className={styles.streak}>右手命中率 <strong>{total ? Math.round(live.hits / total * 100) + "%" : "—"}</strong></div>
        <div className={styles.beats} aria-label="逐拍记录">
          {Array.from({ length: expected }, (_, i) => {
            const b = live.log.find(item => item.serial === i);
            const status = !b ? "未追踪" : b.offset == null ? "漏拍" : `${b.offset} ms · ${!b.hit ? "超出时限"
              : b.unknown ? "命中，方向未识别" : b.direction && b.direction !== "正确" ? "应" + b.direction : "命中"}`;
            return <i key={i} data-hit={b?.hit} data-correction={!!b?.direction && b.direction !== "正确"}
              title={`第 ${i+1} 拍 · ${status}`} />;
          })}
        </div>
        <div className={styles.metrics}>
          <span>命中 <b>{total ? live.hits + "/" + total : "—"}</b></span>
          <span>多挥 <b>{live.extra}</b></span>
          <span>漏拍 <b>{live.omitted}</b></span>
          <span>超出时限 <b>{live.outside}</b></span>
          <span>未追踪 <b>{expected-total}</b></span>
        </div>
      </div>
    </div>
    <div className={styles.breakdown}>
      <b>右手 · 节奏 90%</b><b>{right == null ? "数据不足" : right + " 分"}</b>
    </div>
    <div className={styles.results}>
      <span>偏差中位数 <b>{live.typical == null ? "—" : live.typical + " ms"}</b></span>
      <span>拍型 <b>{live.pattern ? live.correct + "/" + live.pattern : "—"}</b></span>
      <span>换拍 <b>{changes.length ? live.switched + "/" + changes.length : "—"}</b></span>
    </div>
    <div className={styles.breakdown}>
      <b>{stick ? "挥棒" : "左手"} · 渐强 10%</b><b>{expression.score == null ? "未评分" : expression.score + " 分"}</b>
    </div>
    <div className={styles.results}>{expression.advice} · {expression.coverage}/{stick ? "4 个大拍" : "16 段"}</div>
    <p>{live.advice}</p>
    <details className={styles.rules}>
      <summary>查看换拍记录与评分依据</summary>
      <div>偏早 {live.early} 拍 · 偏晚 {live.late} 拍 · 早晚交替 {live.swings} 次 · 方向未识别 {live.unknown} 拍</div>
      <div>蓝色为命中，黄色为走向有误，红色为漏拍或超时，灰色为未追踪。</div>
      <div className={styles.switches}>
        {changes.map(c => <span key={c.bar} data-hit={c.ok}>第 {c.bar} 小节 {c.ok ? "✓" : c.reason}</span>)}
      </div>
      {!stick && left.score != null && <div>左手抬高 {Math.round(left.lift! * 100)}% · 展开 {Math.round(left.spread! * 100)}% · 连贯性 {Math.round(left.continuity! * 100)}% · 曲线吻合 {Math.round(left.fit! * 100)}%</div>}
      右手按落点 70%、拍型 20%、换拍 10% 计算。偏差在 {cubanaTiming.exactMs} 毫秒内得满额落点分，超过后逐渐扣分。相邻命中拍一早一晚且均超过 {cubanaTiming.exactMs} 毫秒时，按幅度再扣后一次落点分的最多 10%。
      6/8 超过 {cubanaTiming.twoMs} 毫秒、3/4 超过 {cubanaTiming.threeMs} 毫秒算超出时限。偏差中位数按已配对落点的绝对偏差计算。
      每拍只计一次。多挥折减系数为已追踪拍数 ÷（已追踪拍数 + 多挥次数）。拍型检查非首拍的横向动作，换拍要打全新小节、走向正确且没有多挥。
      非首拍漏拍或超时也算拍型未完成。方向未识别的命中拍跳过拍型判定。未完整追踪的换拍小节跳过，尚无换拍记录时按前两项比例评分。
      右手追踪不足八成、少于 8 拍或可检查走向的命中拍不足 65% 时不评分。{stick ? "第 5–6 小节按四次下挥的角速度、转角和逐拍增强的连贯性评分，漏拍时渐强为零。完成渐强段后显示总分。" :
        "左手只看第 5–6 小节的抬掌、展开、连贯性和渐强曲线，缺少任一手成绩时不出总分。"}
    </details>
  </div>;
}

function Score({ stats: raw, hand = "", camera, liveReport: live }: Pick<Props, "stats" | "camera" | "liveReport"> & { hand?: string }) {
  if (live) return <LiveDetails live={live} />;
  const result = raw && performanceFeedback(raw);
  const stats = raw;
  const score = result?.score;
  return stats && result ? <>
    <div className={styles.body}>
      <div className={styles.dial} data-score={score ?? undefined}
        title="每拍按完美 100、命中 70、未命中 0 取平均。全部完美得满分。"
        aria-label={score == null ? "样本不足" : `${hand}挥拍得分 ${score}，满分 100`}>
        <svg aria-hidden="true" viewBox="0 0 100 100">
          <circle cx="50" cy="50" r="46" fill="none" stroke="#ffffff1a" strokeWidth="4" />
          <circle cx="50" cy="50" r="46" fill="none" stroke="currentColor" strokeWidth="4"
            pathLength="100" strokeDasharray={(score ?? 0) + " 100"} transform="rotate(-90 50 50)" />
        </svg>
        <strong>{score ?? "—"}</strong><span>/ 100</span>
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
    <p>{result.advice}</p>
  </> : <div className={styles.empty}>
    <strong>还没识别到{hand}挥拍</strong>
    <p>{camera ? "让手掌进入识别区，跟着光点落手回弹。" : "检查右手柄和校准状态，跟着光点下点回弹。"}</p>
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
