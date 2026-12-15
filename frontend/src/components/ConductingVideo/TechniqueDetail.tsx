import type { Lesson } from "../../lib/teaching/curriculum";
import { demoDynamics, demoFingers, type LessonStep } from "../../lib/teaching/lessonGuide";
import type { DemoFrame } from "../../lib/teaching/lessonVideos";
import { patternPointAt } from "../../lib/teaching/patterns";
import { WRIST_PATTERNS } from "../../lib/teaching/wristPatterns";
import { HandShapeDiagram } from "../HandShapePractice/HandShapeDiagram";
import styles from "./ConductingVideo.module.css";

interface Props { lesson: Lesson; frame: DemoFrame; step?: LessonStep }

/** An enlarged close-up for techniques the one-handed video does not teach. */
export function TechniqueDetail({ lesson, frame, step }: Props) {
  const { beat, progress } = frame;
  const cue = lesson.id === "left-hand";
  const right = patternPointAt(WRIST_PATTERNS[4], beat);
  const { level, rising } = demoDynamics(lesson.music.dynamics, beat, 4);
  const fingers = demoFingers(lesson.id, beat, level, progress, step);
  const phase = beat % 8;
  const lift = Math.max(0, Math.min(1, phase - 2, 5 - phase));
  const reach = Math.max(0, 1 - Math.abs(phase - 4));
  const amplitude = .52 + .46 * level;
  return (
    <svg className={styles.detail} viewBox="0 0 380 210" role="img"
      aria-label={cue ? "左手轻提、展开和收回，右手持续打拍" : "手掌开合与挥拍幅度一起变化"}>
      {cue ? <>
        <path d="M190 38V175" stroke="currentColor" strokeDasharray="2 6" opacity=".35" />
        <svg x={56 - 22 * reach} y={44 - 16 * lift} width="105" height="120">
          <HandShapeDiagram left curl={fingers} tilt={-12 * reach} />
        </svg>
        <svg x={223 + (right.x - .5) * 76} y={49 - (right.y - .2) * 49} width="105" height="120">
          <HandShapeDiagram left={false} curl={.45} tilt={(right.x - .5) * 16} />
        </svg>
        <text x="97" y="187" textAnchor="middle">左手 · {phase < 2 || phase >= 5 ? "放松" : phase < 3 ? "预备" : phase < 4 ? "展开" : "进入"}</text>
        <text x="280" y="187" textAnchor="middle">右手 · 第 {Math.floor(phase) % 4 + 1} 拍</text>
      </> : <>
        <svg x={135 + (right.x - .5) * 156 * amplitude} y={39 - (right.y - .2) * 62 * amplitude}
          width="110" height="124">
          <HandShapeDiagram left={false} curl={fingers} tilt={(right.x - .5) * 20} />
        </svg>
        <path d="M70 181H310" stroke="currentColor" opacity=".3" strokeWidth="2" />
        <path d={`M70 181h${240 * level}`} stroke="currentColor" strokeWidth="4" strokeLinecap="round" />
        <circle cx={70 + 240 * level} cy="181" r="5" fill="currentColor" />
        <text x="48" y="186" textAnchor="middle" className={styles.dynamic}>p</text>
        <text x="332" y="186" textAnchor="middle" className={styles.dynamic}>f</text>
        <text x="190" y="204" textAnchor="middle">{rising ? "渐强" : "渐弱"}</text>
      </>}
    </svg>
  );
}
