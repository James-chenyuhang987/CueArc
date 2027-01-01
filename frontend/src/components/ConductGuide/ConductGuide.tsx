import { useEffect, useState } from "react";
import { sharedAudioEngine } from "../../lib/audioEngine";
import { expressionPhase, gradeText, type ExpressionResult } from "../../lib/conductJudge";
import { clockTime } from "../../lib/duration";
import { sectionPosition } from "../../lib/formation";
import { crescendo } from "../../lib/cubana";
import { guideFrame } from "../../lib/repertoireGuide";
import { measureProgress, type MeterTimeline } from "../../lib/meter";
import { handTechnique } from "../../lib/teaching/handTechnique";
import { guidePointAt } from "../../lib/teaching/wristPatterns";
import type { FormationSection } from "../../lib/api";
import { HandProfile, HandShapeDiagram } from "../HandShapePractice/HandShapeDiagram";
import { BeatPatternDemo } from "../BeatPatternDemo/BeatPatternDemo";
import styles from "./ConductGuide.module.css";

interface Props {
  timeline: MeterTimeline;
  baton?: boolean;
  leftVisible?: boolean;
  level?: number;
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

export function ConductGuide({ baton, timeline, leftVisible, level, running, sections, swapHands, dualBeat, calibration, expressionResult }: Props) {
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

  const { excerpt } = timeline;
  const live = excerpt?.id === "cubana";
  const elapsed = running ? clock.seconds : -Infinity;
  const audible = elapsed >= -(excerpt?.leadIn ?? 0);
  const { position: location, phase, remaining: count, last, bar, serial, beat } = guideFrame(timeline, elapsed);
  const { loop, span, pulse, motionSerial } = location;
  const landingMeter = live && elapsed < 0 ? undefined : location.landingMeter;
  // 长拍号区间只在换拍前一小节预告，避免把数小节后的变化说成“下一小节”。
  const next = live && (elapsed < 0 || (location.next?.remaining ?? Infinity) > span.barSeconds + 1e-8)
    ? null : location.next;
  const seconds = elapsed < 0 ? 0 : location.seconds;
  const counting = phase === "prepare";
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
  const expression = !counting && (rising || falling)
    ? handTechnique("left-dynamics", "left", meter, (rising ? .4 : 4.4) + (position?.phase ?? 0) * 3.2)
    : handTechnique("independence", "left", meter, beat);
  const challenge = live && elapsed >= crescendo.start && elapsed < crescendo.end;
  const pending = live && elapsed >= crescendo.start - span.barSeconds && elapsed < crescendo.start;
  const stickCue = pending || counting ? "小幅预备" : challenge || rising ? "加大挥幅" : falling ? "缩小挥幅" : "保持挥幅";
  const intensity = baton ? stickCue : live && counting ? "低位预备" : pending ? "放低预备"
    : challenge ? "渐强 · 抬高展开" : live && rising ? "轻托渐强" : counting ? "放松预备" : rising ? "托掌渐强" : falling ? "翻掌渐弱" : !section ? "放松静候"
    : section.intensity >= .68 ? "保持强奏" : section.intensity <= .32 ? "保持轻奏" : "保持力度";
  const expressionNote = live && counting ? "渐强时，慢慢抬高手掌并展开。"
    : pending ? "先放低左掌，右手保持两大拍。"
    : challenge ? "用四个大拍从弱奏托到中强。" : live && rising ? "掌心向上，随乐句逐渐打开。" : rising ? "掌心朝上，随乐句慢慢抬起。" : falling ? "掌心朝下，随乐句缓缓放低。"
    : live && section && section.intensity >= .68 ? "手掌保持展开，稳住高度。"
    : live && section && section.intensity <= .32 ? "手掌轻拢，放低手腕。"
    : "手腕放松，保持在胸前。";
  const lead = Math.max(2, Math.min(4, span.barSeconds / clock.rate));
  const remaining = ((excerpt ? timeline.pulses[excerpt.last].at : timeline.duration) - seconds) / clock.rate;
  const finishing = audible && !next && remaining <= lead && !last;
  const preparing = audible && next && next.remaining / clock.rate <= lead;
  const pickup = !pulse.gradeable;
  const closing = pickup && !next;
  const note = excerpt?.step === 2 ? (pulse.inBar === 1 ? "第一拍落手，第二拍顺势向外带。" : "第三拍轻点，第四拍提腕回中。")
    : closing ? "顺着尾音轻轻收手。" : pickup ? "保持回弹，等第一拍再落手。"
    : meter === 1 && timeSignature !== "3/8" ? "每小节轻点一次，顺势回弹。" : beating.notes[beating.focus];
  const tilt = landingMeter ? (guidePointAt(meter, beat, landingMeter).x - .5) * 22 : beating.tilt;
  if (live && !counting) {
    if (rising) expression.spread = .15 + .75 * (position?.phase ?? 0);
    if (pending) {
      expression.roll = 1;
      expression.lift = .2;
      expression.spread = .15;
    }
    if (!rising && !falling && section && section.intensity >= .68) {
      expression.spread = .85;
      expression.lift = .74;
      expression.roll = 1;
    }
  }
  const pattern = (left: boolean) => (
    <BeatPatternDemo meter={meter} bpm={pulseBpm} playing={audible} beat={beat}
      paired={dualBeat} beatStep={excerpt?.step} mirrored={left} synchronized compact height={82} landingMeter={landingMeter} pulseId={elapsed < 0 && excerpt ? serial - 1 : motionSerial} />
  );
  const cue = closing ? "轻轻收拍" : pickup ? "抬腕预备" : cues[meter][pulse.inBar - 1];

  const scoreBeat = (pulse.inBar - 1) * (excerpt?.step ?? 1) + 1;
  const following = pulse.inBar % meter;
  const nextBeat = following * (excerpt?.step ?? 1) + 1;
  const nextCue = excerpt && serial + 1 === excerpt.last ? "最后一挥" : cues[meter][following];
  const time = <span className={styles.time}>{clockTime(Math.floor(seconds))} / {clockTime(timeline.duration)}</span>;

  if (phase === "release") return (
    <aside className={styles.guide} aria-label="根据当前乐曲生成的指挥指导" data-dual={dualBeat}
      data-meter={timeSignature} data-phase={phase} data-beat="release">
      <div className={styles.head}><span className={styles.kicker}>余音 · 不计分</span>{time}</div>
      <div className={styles.release}><strong>收拍</strong>{baton ? "稳住棒尖，听余音消散。" : "双手放松，听余音消散。"}</div>
    </aside>
  );

  return (
    <aside className={styles.guide} aria-label="根据当前乐曲生成的指挥指导" data-dual={dualBeat}
      data-meter={timeSignature} data-phase={phase} data-bar={bar || undefined}
      data-beat={counting || pickup ? "prepare" : scoreBeat}>
      <div className={styles.head}>
        <span className={styles.kicker}>{counting ? "预备 · 不计分" : bar ? `第 ${bar} 小节` : dualBeat ? "双手同步" : "实时指导"}</span>
        <span className={styles.section}>{counting ? (live ? "三拍预备" : dualBeat ? "双手同步" : "跟随光点") : section?.label ?? "稳定打拍"}</span>
        {time}
      </div>
      <div className={styles.patternRow}>
        {pattern(dualBeat || swapHands)}
        <div className={styles.beatReadout}>
          <strong>{timeSignature}</strong>
          {excerpt ? <>
            <span>{counting ? `还有 ${count} 挥` : `第 ${scoreBeat} / ${meter * excerpt.step} 拍`}</span>
            <small>{live ? (meter === 2 ? "两拍 · 60" : "三拍 · 90") : excerpt.step === 2 ? `1、3 拍 · ${Math.round(pulseBpm * clock.rate)} 挥/分`
              : meter === 2 ? "强 · 弱" : "强 · 弱 · 次强 · 弱"}</small>
          </> : <span>{closing ? "收拍" : pickup ? "预备下一拍" : `第 ${pulse.inBar} / ${meter} ${grouping ? "大拍" : "拍"}`}</span>}
          {!excerpt && !pickup && grouping && <small>{meter === 1 ? "三拍一挥" : groups.map((count, index) => (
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
      {live && !next && (
        <div className={styles.change} data-soon={last || pending || challenge || (counting && count === 1)}>
          <span>{counting ? "预备" : last ? "最后一挥" : baton ? "挥棒力度" : "左手力度"}</span>
          {counting ? <b>{count === 1 ? "下一挥入拍" : "3/4 ↔ 6/8 · 八分音符等长"}</b>
            : last ? <b>{baton ? "棒尖轻点，停稳" : "收拢双手，轻轻收住"}</b> : <>
              <meter min={0} max={1} value={level ?? 0} aria-label={baton ? "挥棒控制的音量" : "左手控制的音量"} />
              <b>{baton ? intensity : !leftVisible ? "请露出左手" : pending ? "放低预备" : challenge ? "渐强" : intensity}</b>
            </>}
        </div>
      )}
      {excerpt && !live && (
        <div className={styles.change} data-soon={last || finishing || (counting && count === 1)}>
          <span>{counting ? (count === 1 ? "下一挥入拍" : "先跟拍") : last ? "最后一挥" : "下一挥"}</span>
          <b>{last ? "轻弹一下，收住" : `第 ${nextBeat} 拍 · ${nextCue}`}</b>
        </div>
      )}
      {!excerpt && finishing && (
        <div className={styles.change} data-soon="true">
          <span>准备收拍</span>
          <b>{remaining > 0 ? Math.ceil(remaining) + " 秒后结束" : "乐曲结束"}</b>
        </div>
      )}
      {next && (
        <div className={styles.change} data-soon={!!preparing}>
          <span>{live ? "下一小节" : preparing ? "准备换拍" : "下次换拍"}</span>
          <b>{live ? next.signature + (next.signature === "6/8" ? " · 改挥两拍" : " · 改挥三拍")
            : (preparing ? Math.ceil(next.remaining / clock.rate) + " 秒后" : clockTime(next.at)) + " → " + next.signature}</b>
        </div>
      )}
      {(!last || live) && (dualBeat ? <div className={styles.pair}>
        {[true, false].map(left => <div key={String(left)} className={styles.handCard}>
          <div className={styles.handVisual}><HandShapeDiagram curl={beating.curl} left={left} tilt={tilt}
            spread={beating.spread} highlight={beating.focus} /></div>
          <b>{left ? "左手" : "右手"} · {cue}</b>
        </div>)}
        <span>{note}</span>
      </div> : baton ? <div className={styles.hands}>
        <div className={styles.handCard}>
          <div><b>右手棒 · {cue}</b><span>{pickup || closing || excerpt?.step === 2 ? note : "腕部转动，棒尖轻点后回弹。"}</span></div>
        </div>
        <div className={styles.handCard}>
          <div><b>{stickCue}</b><span>{challenge ? "四次下挥，一拍比一拍大。" : "挥幅控制强弱，落点保持均匀。"}</span>
            <meter min={0} max={1} value={level ?? 0} aria-label="挥棒力度" /></div>
        </div>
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
            {live && next && <meter min={0} max={1} value={level ?? 0} aria-label={baton ? "挥棒控制的音量" : "左手控制的音量"} />}
          </div>
        </div>
      </div>)}
    </aside>
  );
}
