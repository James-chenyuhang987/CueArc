import { useEffect, useState } from "react";
import { sharedAudioEngine } from "../../lib/audioEngine";
import { expressionPhase, gradeText, type ExpressionResult } from "../../lib/conductJudge";
import { clockTime } from "../../lib/duration";
import { sectionPosition } from "../../lib/formation";
import { measureProgress, meterPosition, type MeterTimeline } from "../../lib/meter";
import { handTechnique } from "../../lib/teaching/handTechnique";
import { guidePointAt } from "../../lib/teaching/wristPatterns";
import type { FormationSection } from "../../lib/api";
import { HandProfile, HandShapeDiagram } from "../HandShapePractice/HandShapeDiagram";
import { BeatPatternDemo } from "../BeatPatternDemo/BeatPatternDemo";
import styles from "./ConductGuide.module.css";

interface Props {
  timeline: MeterTimeline;
  running: boolean;
  swapHands: boolean;
  dualBeat: boolean;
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

// 音频排程和延迟补偿可能让第一拍晚于点击时间。等听到第一拍再触发闪光。
const waiting = { seconds: -Infinity, rate: 1 };

export function ConductGuide({ timeline, running, sections, swapHands, dualBeat, calibration, expressionResult }: Props) {
  const [clock, setClock] = useState(waiting);
  useEffect(() => {
    if (!running) { setClock(waiting); return; }
    let raf = 0;
    const update = () => {
      setClock(sharedAudioEngine.heardAt(performance.now(), calibration));
      raf = requestAnimationFrame(update);
    };
    update();
    return () => cancelAnimationFrame(raf);
  }, [running, timeline, calibration]);

  const audible = running && clock.seconds >= 0;
  const location = meterPosition(timeline, audible ? clock.seconds : 0);
  const { seconds, loop, span, beat, pulse, motionSerial, landingMeter, next } = location;
  const strokes = measureProgress(timeline, location);
  const barLength = strokes.reduce((sum, stroke) => sum + stroke.length, 0);
  const { meter, timeSignature, pulseBpm, groups, grouping } = span;
  const position = sectionPosition(sections ?? [], seconds);
  const section = position?.section;
  const lesson = { 1: "one-beat", 2: "two-beat", 3: "three-beat", 4: "patterns" }[meter];
  const beating = handTechnique(lesson, "right", meter, beat);
  const rising = position?.direction === "rise";
  const falling = position?.direction === "fall";
  const graded = expressionResult && position && performance.now() - expressionResult.t < 1300
    && expressionResult.phase === expressionPhase(loop, position.index, position.direction);
  const expression = rising || falling
    ? handTechnique("left-dynamics", "left", meter, (rising ? .4 : 4.4) + (position?.phase ?? 0) * 3.2)
    : handTechnique("independence", "left", meter, beat);
  const intensity = rising ? "托掌渐强" : falling ? "翻掌渐弱" : !section ? "放松静候"
    : section.intensity >= .68 ? "保持强奏" : section.intensity <= .32 ? "保持轻奏" : "保持力度";
  const expressionNote = rising ? "掌心朝上，随乐句慢慢抬起。" : falling ? "掌心朝下，随乐句缓缓放低。"
    : "手腕放松，保持在胸前。";
  const lead = Math.max(2, Math.min(4, span.barSeconds / clock.rate));
  const remaining = (timeline.duration - seconds) / clock.rate;
  const finishing = audible && !next && remaining <= lead;
  const preparing = audible && next && next.remaining / clock.rate <= lead;
  const pickup = !pulse.gradeable;
  const closing = pickup && !next;
  const note = closing ? "顺着尾音轻轻收手。" : pickup ? "保持回弹，等第一拍再落手。"
    : meter === 1 && timeSignature !== "3/8" ? "每小节轻点一次，顺势回弹。" : beating.notes[beating.focus];
  const tilt = landingMeter ? (guidePointAt(meter, beat, landingMeter).x - .5) * 22 : beating.tilt;
  const pattern = (left: boolean) => (
    <BeatPatternDemo meter={meter} bpm={pulseBpm} playing={audible} beat={beat}
      paired={dualBeat} mirrored={left} synchronized compact height={82} landingMeter={landingMeter} pulseId={motionSerial} />
  );
  const cue = closing ? "轻轻收拍" : pickup ? "抬腕预备" : cues[meter][pulse.inBar - 1];

  return (
    <aside className={styles.guide} aria-label="根据当前乐曲生成的指挥指导" data-dual={dualBeat}
      data-meter={timeSignature} data-beat={pickup ? "prepare" : pulse.inBar}>
      <div className={styles.head}>
        <span className={styles.kicker}>{dualBeat ? "双手同步" : "实时指导"}</span>
        <span className={styles.section}>{section?.label ?? "稳定打拍"}</span>
        <span className={styles.time}>{clockTime(Math.floor(seconds))} / {clockTime(timeline.duration)}</span>
      </div>
      <div className={styles.patternRow}>
        {pattern(dualBeat || swapHands)}
        <div className={styles.beatReadout}>
          <strong>{timeSignature}</strong>
          <span>{closing ? "收拍" : pickup ? "预备下一拍" : `第 ${pulse.inBar} / ${meter} ${grouping ? "大拍" : "拍"}`}</span>
          {!pickup && grouping && <small>{meter === 1 ? "三拍一挥" : groups.map((count, index) => (
            <span key={index}>{index > 0 && "+"}<b aria-current={pulse.inBar === index + 1 ? "step" : undefined}>{count}</b></span>
          ))}</small>}
        </div>
        {dualBeat && pattern(false)}
      </div>
      <div className={styles.measure} aria-hidden="true" data-pickup={pickup}>
        {strokes.map(({ current, length, progress }, i) => (
          <i key={i} style={{ flexGrow: length / barLength }} data-current={current}>
            <span style={{ transform: `scaleX(${progress})` }} />
          </i>
        ))}
      </div>
      {finishing && (
        <div className={styles.change} data-soon="true">
          <span>准备收拍</span>
          <b>{remaining > 0 ? Math.ceil(remaining) + " 秒后结束" : "乐曲结束"}</b>
        </div>
      )}
      {next && (
        <div className={styles.change} data-soon={!!preparing}>
          <span>{preparing ? "准备换拍" : "下次换拍"}</span>
          <b>{preparing ? Math.ceil(next.remaining / clock.rate) + " 秒后" : clockTime(next.at)} → {next.signature}</b>
        </div>
      )}
      {dualBeat ? <div className={styles.pair}>
        {[true, false].map(left => <div key={String(left)} className={styles.handCard}>
          <div className={styles.handVisual}><HandShapeDiagram curl={beating.curl} left={left} tilt={tilt}
            spread={beating.spread} highlight={beating.focus} /></div>
          <b>{left ? "左手" : "右手"} · {cue}</b>
        </div>)}
        <span>{note}</span>
      </div> : <div className={styles.hands}>
        <div className={styles.handCard}>
          <div className={styles.handVisual}><HandShapeDiagram curl={beating.curl} left={swapHands} tilt={tilt}
            spread={beating.spread} highlight={beating.focus} /></div>
          <div><b>{swapHands ? "左手" : "右手"} · {cue}<em> · {pickup || meter === 1 ? "指尖放松" : beating.cue}</em></b><span>{note}</span></div>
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
      </div>}
    </aside>
  );
}
