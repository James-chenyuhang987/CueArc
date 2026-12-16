import { useState, type ReactNode } from "react";
import { HAND_PARTS, handTechnique, type HandPart, type HandSide } from "../../lib/teaching/handTechnique";
import { studyGesture } from "../../lib/teaching/advancedGesture";
import type { Lesson } from "../../lib/teaching/curriculum";
import type { LessonStep } from "../../lib/teaching/lessonGuide";
import type { Meter } from "../../lib/teaching/patterns";
import type { DemoFrame } from "../../lib/teaching/lessonVideos";
import { HandShapePractice } from "./HandShapePractice";
import styles from "./HandShapePractice.module.css";

interface Props {
  lesson: Lesson;
  meter: Meter;
  step?: LessonStep;
  frame: DemoFrame;
  children?: ReactNode;
}

/** 观察部位只改变取景，不重启节拍、音乐或真人视频。 */
export function HandStudy({ lesson, meter, frame, step, children }: Props) {
  const [side, setSide] = useState<HandSide>(lesson.hands === "right" ? "right" : "left");
  const [selected, select] = useState<{ step?: LessonStep; part: HandPart } | null>(null);
  const pose = lesson.study ? studyGesture(lesson.study, side, frame.beat, frame.progress, step)
    : handTechnique(lesson.id, side, meter, frame.beat, frame.progress, step);
  // A whole phrase may contain several different gestures. Hold the choice of
  // view until the learner changes it to prevent frequent front/side switches.
  const part = selected && selected.step === step ? selected.part :
    step && step.to - step.from <= 4 ? pose.focus : side === "right" ? "fingers" : "palm";
  const text = pose.notes[part];

  return <figure className={styles.study} data-side={side} aria-label="手型拆解">
    <div className={styles.studyMain}>
      <HandShapePractice pose={pose} part={part} />
      <div className={styles.notes}>
        {lesson.hands === "both" && <div className={styles.sides} role="group" aria-label="观察哪只手">
          {(["left", "right"] as const).map(hand => <button key={hand} type="button"
            aria-pressed={side === hand} data-side={hand}
            onClick={() => { setSide(hand); select(null); }}>{hand === "left" ? "左手" : "右手"}</button>)}
        </div>}
        <div className={styles.parts} role="group" aria-label="观察部位">
          {(Object.keys(HAND_PARTS) as HandPart[]).map(p => <button key={p} type="button"
            aria-pressed={p === part} onClick={() => select({ step, part: p })}>{HAND_PARTS[p]}</button>)}
        </div>
        <p>{text}</p>
      </div>
    </div>
    {children}
  </figure>;
}
