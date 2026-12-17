import { useMemo } from "react";
import { studyPosition, type Study } from "../../lib/teaching/advanced";
import { studyCue, studyGesture } from "../../lib/teaching/advancedGesture";
import type { LessonStep } from "../../lib/teaching/lessonGuide";
import type { DemoFrame } from "../../lib/teaching/lessonVideos";
import { HandShapePractice } from "../HandShapePractice/HandShapePractice";
import { LeftHandIllustration } from "../HandShapePractice/LeftHandIllustration";
import type { LeftCue } from "../../lib/teaching/leftHandCue";
import styles from "./StudyMusic.module.css";

interface Props { study: Study; frame: DemoFrame; step?: LessonStep }

function rowTitle(study: Study, index: number) {
  const bar = study.cycle[index];
  if (study.kind === "fermata") return index === 0 ? "延长与休止" : "再起";
  if (study.kind === "offbeat") return index === 0 ? "钢琴" : "弦乐进入";
  return bar.groups.join(" + ");
}

/** Show the music as groups of equal eighth-note pulses, not an evenly spaced metronome. */
export function StudyMusic({ study, frame, step }: Props) {
  const pos = studyPosition(study, frame.beat, step);
  const setup = step && step.from === step.to;
  const both = study.kind === "offbeat" || study.kind === "fermata";
  const next = (pos.index + 1) % study.cycle.length;
  const cue = setup ? "手型准备" : step && frame.progress === 1 ? step.title : studyCue(study, frame.beat);
  const label = rowTitle(study, pos.index);
  const prepared = study.kind === "fermata" && pos.index === 0;
  let first = 0;
  return <section className={styles.score} aria-label="节奏分组">
    <header>
      <h2>{both ? "双手与乐句" : "听辨重音"}</h2>
      <span>{study.division === 3 ? "附点四分音符" : "四分音符"} = 1 拍</span>
    </header>
    <div className={styles.body}>
      <div className={styles.signature}>
        <strong>{pos.bar.signature}</strong><span>{label}</span>
      </div>
      <div className={styles.groups} aria-label="当前小节" data-phrase={both}>
        {pos.bar.groups.map((n, i) => {
          const base = first;
          first += n;
          const hold = prepared && i === 2;
          const rest = prepared && i === 3;
          return <div key={i} data-current={!setup && i === pos.group} className={styles.cluster}
            style={{flex: n}} data-rest={rest}>
            <span>{hold ? "延长" : rest ? "休止" : `第 ${i+1} ${both ? "拍" : "组"}`}</span>
            <div className={styles.notes}>
              {Array.from({length: n}, (_, j) => {
                const on = !setup && pos.spot === base + j;
                const entry = (study.kind === "offbeat" && pos.index === 1 && base + j === 1) || (rest && j === 0);
                return <span key={j} aria-current={on ? "step" : undefined} data-hit={j === 0 && !rest}
                  data-entry={entry} data-hold={hold && j > 0}>
                  {rest ? j ? "·" : "收" : hold && j ? "—" : both ? j ? "和" : i+1 : base+j+1}
                </span>;
              })}
            </div>
          </div>;
        })}
      </div>
      <div className={styles.cursor} aria-hidden="true">
        {!setup && <i style={{width: (pos.local / (pos.bar.end - pos.bar.start) * 100) + "%"}} />}
      </div>
      <div className={styles.reading} data-both={both}>{cue}</div>
    </div>
    <footer>
      <span><i /> 右手落拍</span>
      {both && <span className={styles.left}><i /> 左手提示</span>}
      {study.cycle.length > 1 && <span>下一小节　{study.cycle[next].signature} · {rowTitle(study, next)}</span>}
      {!both && study.cycle.length === 1 && <span>数到 1 和 4 时落手</span>}
    </footer>
  </section>;
}

export function StudyTrace({ study, frame, step, compact = false, left }: Props & { compact?: boolean; left?: LeftCue }) {
  const pos = studyPosition(study, frame.beat, step);
  const { bar } = pos;
  const route = useMemo(() => Array.from({length: 145}, (_, i) => {
    const at = (bar.start + (bar.end - bar.start) * i / 144) / study.division;
    const point = studyPosition(study, at).wrist;
    return (12 + 264 * point.x).toFixed(2) + "," + (151 - 151 * point.y).toFixed(2);
  }).join(" "), [bar, study]);
  const both = study.kind === "offbeat" || study.kind === "fermata";
  const right = studyGesture(study, "right", frame.beat, frame.progress, step);
  const setup = step && step.from === step.to;
  let base = bar.start;
  return <figure className={styles.trace} data-compact={compact} data-both={both}>
    {left && <div className={styles.leftDemo} role="img" aria-label={`左手示范，${left.title}，${left.hint}`}>
      <LeftHandIllustration cue={left} />
      <span>{left.title}</span>
    </div>}
    {!compact && <HandShapePractice pose={right} />}
    <svg viewBox="0 0 288 162" role="img" aria-label={`${bar.signature} 右手轨迹`}>
      <polyline points={route} fill="none" stroke="var(--ink-58)" strokeWidth="1.65" strokeLinecap="round" />
      {bar.groups.map((n,i) => {
        const start = studyPosition(study, base / study.division);
        base += n;
        return <g key={i} transform={`translate(${12+264*start.wrist.x} ${151-151*start.wrist.y})`}>
          <circle r="3.6" fill={start.breath ? "var(--warn)" : "var(--accent)"} />
          <text textAnchor="middle" y={i === 3 ? -12 : 21} fill="var(--ink-80)" fontSize={compact ? 22 : 16}>
            {start.breath ? "提" : i+1}
          </text>
        </g>;
      })}
      {!setup && <g transform={`translate(${12 + 264*pos.wrist.x} ${151-151*pos.wrist.y})`}>
        <circle r="12" fill="var(--accent)" opacity=".22" />
        <circle r="4.4" stroke="var(--bg)" fill="var(--ink)" />
      </g>}
    </svg>
    <figcaption>{bar.signature}　{setup ? "手型准备" : rowTitle(study, pos.index)}</figcaption>
  </figure>;
}

export function StudyGuide({ study, beat }: { study: Study; beat: number | null }) {
  const pos = studyPosition(study, beat ?? 0);
  return <div className={styles.mini} aria-label="当前分组">
    <strong>{pos.bar.signature}</strong>
    <span>{rowTitle(study, pos.index)}</span>
    <div>{pos.bar.groups.map((n, i) => <i key={i} style={{flex:n}} data-active={beat !== null && pos.group === i} />)}</div>
  </div>;
}
