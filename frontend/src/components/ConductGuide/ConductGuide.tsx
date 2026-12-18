import { useEffect, useMemo, useState } from "react";
import { sharedAudioEngine } from "../../lib/audioEngine";
import { handTechnique } from "../../lib/teaching/handTechnique";
import type { FormationSection } from "../../lib/api";
import { HandProfile, HandShapeDiagram } from "../HandShapePractice/HandShapeDiagram";
import { BeatPatternDemo } from "../BeatPatternDemo/BeatPatternDemo";
import type { Meter } from "../../lib/teaching/patterns";
import styles from "./ConductGuide.module.css";

interface Props {
  bpm: number;
  beatsPerBar: number;
  running: boolean;
  sections?: FormationSection[];
  totalDuration?: number;
}

function meterOf(beats: number): Meter {
  if (beats === 1 || beats === 2 || beats === 3 || beats === 4) return beats;
  // 6/8 is felt as two dotted-quarter pulses for the conductor's right hand.
  return 2;
}

function sectionAt(sections: FormationSection[] | undefined, seconds: number): FormationSection | null {
  if (!sections?.length) return null;
  let start = 0;
  for (const section of sections) {
    if (seconds < start + section.duration) return section;
    start += section.duration;
  }
  return sections[sections.length - 1];
}

/**
 * 指挥时的实时提示。拍型、手型和左手意图都从项目的拍号与构型读出，
 * 使用和教学/评分相同的轨迹与手型数据，避免生成页一套、指挥页另一套。
 */
export function ConductGuide({ bpm, beatsPerBar, running, sections, totalDuration }: Props) {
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
      const now = Math.max(0, sharedAudioEngine.musicSeconds());
      setSeconds(now);
      setBeat(now / (60 / bpm));
    }, 50);
    return () => window.clearInterval(id);
  }, [running, bpm]);

  const section = useMemo(() => sectionAt(sections, seconds), [sections, seconds]);
  const right = handTechnique("patterns", "right", meter, beat);
  const leftId = section && section.intensity >= .68 ? "left-dynamics" : "independence";
  const left = handTechnique(leftId, "left", meter, beat);
  const inBar = (Math.floor(beat) % meter) + 1;
  const sectionText = section?.label ?? "保持稳定拍型";
  const intensityText = section
    ? section.intensity >= .68 ? "掌心向上，准备渐强" : section.intensity <= .32 ? "掌心向下，控制渐弱" : "左手托住，保持音色"
    : "左手放松，先让右手稳定速度";
  const durationText = totalDuration ? ` · ${Math.round(totalDuration)} 秒曲目` : "";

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
          <span>/ {beatsPerBar} 拍</span>
          <small>{beatsPerBar === meter ? `${beatsPerBar}/4` : "6/8 · 两大拍"}{durationText}</small>
        </div>
      </div>
      <div className={styles.hands}>
        <div className={styles.handCard}>
          <div className={styles.handVisual}><HandShapeDiagram curl={right.curl} left={false} tilt={right.tilt} spread={right.spread} highlight={right.focus} /></div>
          <div><b>右手 · {right.cue}</b><span>{right.notes[right.focus]}</span></div>
        </div>
        <div className={styles.handCard}>
          <div className={styles.handVisual}><HandProfile pose={left} highlight={left.focus} /></div>
          <div><b>左手 · {intensityText}</b><span>{left.notes[left.focus]}</span></div>
        </div>
      </div>
    </aside>
  );
}
