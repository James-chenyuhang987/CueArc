import { useEffect, useState } from "react";
import { sharedAudioEngine } from "../../lib/audioEngine";
import { gradeText, type ExpressionResult } from "../../lib/conductJudge";
import { clockTime } from "../../lib/duration";
import { sectionPosition } from "../../lib/formation";
import { meterPosition, type MeterTimeline } from "../../lib/meter";
import { handTechnique } from "../../lib/teaching/handTechnique";
import type { FormationSection } from "../../lib/api";
import { HandProfile, HandShapeDiagram } from "../HandShapePractice/HandShapeDiagram";
import { BeatPatternDemo } from "../BeatPatternDemo/BeatPatternDemo";
import styles from "./ConductGuide.module.css";

interface Props {
  timeline: MeterTimeline;
  running: boolean;
  swapHands: boolean;
  calibration: number;
  sections?: FormationSection[];
  expressionResult: ExpressionResult | null;
}

const cues = {
  1: ["轻落回弹"],
  2: ["下沉向外", "轻带回中"],
  3: ["下沉", "向外带", "提腕回中"],
  4: ["向下落", "向内收", "向外带", "提腕回中"],
};

export function ConductGuide({ timeline, running, sections, swapHands, calibration, expressionResult }: Props) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!running) { setElapsed(0); return; }
    let raf = 0;
    const update = () => {
      setElapsed(sharedAudioEngine.heardAt(performance.now(), calibration).seconds);
      raf = requestAnimationFrame(update);
    };
    update();
    return () => cancelAnimationFrame(raf);
  }, [running, timeline, calibration]);

  const { seconds, span, beat, pulse, next } = meterPosition(timeline, running ? elapsed : 0);
  const { meter, timeSignature, pulseBpm, groups, grouping } = span;
  const position = sectionPosition(sections ?? [], seconds);
  const section = position?.section;
  const lesson = { 1: "one-beat", 2: "two-beat", 3: "three-beat", 4: "patterns" }[meter];
  const beating = handTechnique(lesson, "right", meter, beat);
  const rising = position?.direction === "rise";
  const falling = position?.direction === "fall";
  const graded = expressionResult && performance.now() - expressionResult.t < 1300
    && (expressionResult.cue === "渐强" ? rising : falling);
  const expression = rising || falling
    ? handTechnique("left-dynamics", "left", meter, (rising ? .4 : 4.4) + (position?.phase ?? 0) * 3.2)
    : handTechnique("independence", "left", meter, beat);
  const intensity = rising ? "托掌渐强" : falling ? "翻掌渐弱" : !section ? "放松静候"
    : section.intensity >= .68 ? "保持强奏" : section.intensity <= .32 ? "保持轻奏" : "保持力度";
  const expressionNote = rising ? "掌心朝上，随乐句慢慢抬起。" : falling ? "掌心朝下，随乐句缓缓放低。"
    : "手腕放松，保持在胸前。";
  const preparing = running && next && next.remaining <= Math.max(2, Math.min(4, span.barSeconds));
  const note = meter === 1 && timeSignature !== "3/8" ? "每小节轻点一次，顺势回弹。" : beating.notes[beating.focus];

  return (
    <aside className={styles.guide} aria-label="根据当前乐曲生成的指挥指导" data-meter={timeSignature} data-beat={pulse.inBar}>
      <div className={styles.head}>
        <span className={styles.kicker}>实时指导</span>
        <span className={styles.section}>{section?.label ?? "稳定打拍"}</span>
        <span className={styles.time}>{clockTime(Math.floor(seconds))} / {clockTime(timeline.duration)}</span>
      </div>
      <div className={styles.patternRow}>
        <BeatPatternDemo meter={meter} bpm={pulseBpm} playing={running} beat={beat}
          mirrored={swapHands} synchronized compact height={82} />
        <div className={styles.beatReadout}>
          <strong>{timeSignature}</strong>
          <span>第 {pulse.inBar} / {meter} {grouping ? "大拍" : "拍"}</span>
          {grouping && <small>{meter === 1 ? "三拍一挥" : groups.map((count, index) => (
            <span key={index}>{index > 0 && "+"}<b aria-current={pulse.inBar === index + 1 ? "step" : undefined}>{count}</b></span>
          ))}</small>}
        </div>
      </div>
      {next && (
        <div className={styles.change} data-soon={!!preparing}>
          <span>{next.restart ? (preparing ? "准备回到开头" : "循环回到") : (preparing ? "准备换拍" : "下次换拍")}</span>
          <b>{running ? Math.ceil(next.remaining) + " 秒后" : clockTime(next.remaining)} → {next.signature}</b>
        </div>
      )}
      <div className={styles.hands}>
        <div className={styles.handCard}>
          <div className={styles.handVisual}><HandShapeDiagram curl={beating.curl} left={swapHands} tilt={beating.tilt}
            spread={beating.spread} highlight={beating.focus} /></div>
          <div><b>{swapHands ? "左手" : "右手"} · {cues[meter][pulse.inBar - 1]}<em> · {meter === 1 ? "指尖放松" : beating.cue}</em></b><span>{note}</span></div>
        </div>
        <div className={styles.handCard}>
          <div className={styles.handVisual} data-mirror={swapHands}><HandProfile pose={expression} highlight={expression.focus} /></div>
          <div>
            {graded ? <b role="status" key={expressionResult.t} data-expression={expressionResult.grade}>
              {expressionResult.cue} · {gradeText[expressionResult.grade]}
            </b> : <b>{swapHands ? "右手" : "左手"} · {intensity}</b>}
            <span>{expressionNote}</span>
          </div>
        </div>
      </div>
    </aside>
  );
}
