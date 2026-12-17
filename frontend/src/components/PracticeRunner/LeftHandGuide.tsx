import { useEffect, useState } from "react";
import type { Lesson } from "../../lib/teaching/curriculum";
import { beatIndexAt, type BeatGrid } from "../../lib/teaching/metronome";
import { leftHandCue } from "../../lib/teaching/leftHandCue";
import { LeftHandIllustration } from "../HandShapePractice/LeftHandIllustration";
import styles from "./PracticeRunner.module.css";

interface Props {
  lesson: Lesson;
  grid: BeatGrid;
  totalBeats: number;
}

/** Sample the latency-adjusted music clock, including the second half of each
 * beat. Keep the camera, score and the rest of the page off the animation loop. */
export function LeftHandGuide({ lesson, grid, totalBeats }: Props) {
  const [beat, setBeat] = useState(() => beatIndexAt(grid, performance.now()));
  useEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    const draw = (now: number) => {
      const b = Math.min(totalBeats - .001, beatIndexAt(grid, now));
      // Still poses on half beats retain the prep and the landing in reduced motion.
      setBeat(b < 0 ? -1 : motion.matches ? Math.floor(b * 2) / 2 + .24 : b);
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [grid, totalBeats]);
  const cue = leftHandCue(lesson, beat < 0 ? null : beat);
  const current = beat < 0 ? -1 : Math.floor(beat) % 8;
  return <>
    {lesson.hands === "left" && <div className={styles.cueClock} aria-label="两小节拍位">
      {Array.from({ length: 8 }, (_, i) => <span key={i} aria-current={i === current ? "step" : undefined}>{i % 4 + 1}</span>)}
    </div>}
    <div role="img" aria-label={`左手示范，${cue.title}，${cue.hint}`} className={styles.leftPicture}>
      <LeftHandIllustration cue={cue} />
    </div>
    <div className={styles.leftInstruction}>
      <strong>{cue.title}</strong>
      <span>{cue.hint}</span>
    </div>
  </>;
}
