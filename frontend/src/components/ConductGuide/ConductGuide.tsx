import { useEffect, useMemo, useState } from "react";
import { sharedAudioEngine } from "../../lib/audioEngine";
import { clockTime, loopPosition } from "../../lib/duration";
import { sectionPosition } from "../../lib/formation";
import { handTechnique } from "../../lib/teaching/handTechnique";
import type { FormationSection } from "../../lib/api";
import { HandProfile, HandShapeDiagram } from "../HandShapePractice/HandShapeDiagram";
import { BeatPatternDemo } from "../BeatPatternDemo/BeatPatternDemo";
import type { Meter } from "../../lib/teaching/patterns";
import styles from "./ConductGuide.module.css";

interface Props {
  bpm: number;
  beatsPerBar: number;
  timeSignature: string;
  running: boolean;
  sections?: FormationSection[];
  totalDuration?: number;
}

function meterOf(beats: number): Meter {
  if (beats === 1 || beats === 2 || beats === 3 || beats === 4) return beats;
  return 2;
}

/**
 * 指挥时的实时提示。拍型、手型和左手意图都从项目的拍号与构型读出，
 * 使用和教学/评分相同的轨迹与手型数据，避免生成页一套、指挥页另一套。
 */
export function ConductGuide({ bpm, beatsPerBar, timeSignature, running, sections, totalDuration }: Props) {
  const meter = meterOf(beatsPerBar);
  const [beat, setBeat] = useState(0);
  const [seconds, setSeconds] = useState(0);

  useEffect(() => {
    if (!running || bpm <= 0) {
      setBeat(0);
      setSeconds(0);
      return;
    }
    const id = window.setInterval(() => {
      const now = loopPosition(sharedAudioEngine.musicSeconds(), totalDuration);
      setSeconds(now);
      setBeat(now * bpm / 60);
    }, 50);
    return () => window.clearInterval(id);
  }, [running, bpm, totalDuration]);

  const position = useMemo(() => sectionPosition(sections ?? [], seconds), [sections, seconds]);
  const section = position?.section;
  const rightId = { 1: "one-beat", 2: "two-beat", 3: "three-beat", 4: "patterns" }[meter];
  const right = handTechnique(rightId, "right", meter, beat);
  // 左手跟随实际段落进度，不能每八拍自行翻掌，导致画面和提示方向相反。
  const rising = position?.direction === "rise";
  const falling = position?.direction === "fall";
  const left = rising || falling
    ? handTechnique("left-dynamics", "left", meter, (rising ? .4 : 4.4) + (position?.phase ?? 0) * 3.2)
    : handTechnique("independence", "left", meter, beat);
  const inBar = (Math.floor(beat) % meter) + 1;
  const sectionText = section?.label ?? "保持稳定拍型";
  const intensityText = rising ? "托掌渐强" : falling ? "翻掌渐弱" : !section ? "放松静候"
    : section.intensity >= .68 ? "保持强奏" : section.intensity <= .32 ? "保持轻奏" : "保持力度";
  const leftNote = rising ? "掌心朝上，随乐句慢慢抬起。" : falling ? "掌心朝下，随乐句缓缓放低。" : left.notes[left.focus];
  const durationText = totalDuration ? ` · ${clockTime(Math.floor(seconds))} / ${clockTime(totalDuration)}` : "";

  return (
    <aside className={styles.guide} aria-label="根据当前乐曲生成的指挥指导">
      <div className={styles.head}>
        <span className={styles.kicker}>实时指导</span>
        <span className={styles.section}>{sectionText}</span>
      </div>
      <div className={styles.patternRow}>
        <BeatPatternDemo meter={meter} bpm={bpm} playing={running} beat={running ? beat : 0} compact height={88} />
        <div className={styles.beatReadout}>
          <strong>{inBar}</strong>
          <span>/ {meter} 拍</span>
          <small>{timeSignature === "6/8" ? "6/8 · 两大拍" : timeSignature}{durationText}</small>
        </div>
      </div>
      <div className={styles.hands}>
        <div className={styles.handCard}>
          <div className={styles.handVisual}><HandShapeDiagram curl={right.curl} left={false} tilt={right.tilt} spread={right.spread} highlight={right.focus} /></div>
          <div><b>右手 · {right.cue}</b><span>{right.notes[right.focus]}</span></div>
        </div>
        <div className={styles.handCard}>
          <div className={styles.handVisual}><HandProfile pose={left} highlight={left.focus} /></div>
          <div><b>左手 · {intensityText}</b><span>{leftNote}</span></div>
        </div>
      </div>
    </aside>
  );
}
