import type { Lesson } from "../../lib/teaching/curriculum";
import type { Meter } from "../../lib/teaching/patterns";
import { demoCount, lessonPointAt, type LessonStep } from "../../lib/teaching/lessonGuide";
import type { DemoFrame } from "../../lib/teaching/lessonVideos";
import { handTechnique } from "../../lib/teaching/handTechnique";
import { HandProfile, HandShapeDiagram } from "../HandShapePractice/HandShapeDiagram";
import { LeftHandIllustration } from "../HandShapePractice/LeftHandIllustration";
import { leftHandCue } from "../../lib/teaching/leftHandCue";
import styles from "./ConductingVideo.module.css";

interface Props { lesson: Lesson; frame: DemoFrame; step?: LessonStep; inspect?: boolean }

/** Keep the wrist and the complete hand visible if the recording cannot play. */
export function RightHandDemo({ lesson, meter, frame, step, wide }: Props & { meter: Meter; wide?: boolean }) {
  const pose = handTechnique(lesson.id, "right", meter, frame.beat, frame.progress, step);
  const setup = !!step && step.from === step.to;
  const x = 190 + (lessonPointAt(meter, frame.beat).x - .5) * (wide ? 340 : 220);
  const y = 155 - (pose.lift - .2) * 88;
  const landing = !setup && Math.min(frame.beat % 1, 1 - frame.beat % 1) < .12;
  return <svg className={styles.detail} viewBox="0 0 380 210" role="img" aria-label={`右手示范，${pose.cue}`}>
    {!setup && <path d="M46 155H334" stroke="currentColor" strokeDasharray="3 7" opacity=".36" />}
    {landing && <circle cx={x} cy={y} r="13" fill="currentColor" opacity=".16" />}
    {setup ? <svg x="70" y="0" width="240" height="178">
      <HandProfile pose={pose} highlight="palm" />
    </svg> : <svg x={x - 62} y={y - 108} width="122" height="130">
      <HandShapeDiagram left={false} curl={pose.curl} tilt={pose.tilt} spread={pose.spread} />
    </svg>}
    <text x="190" y="194" textAnchor="middle" className={styles.accent}>
      {setup ? "侧面 · 掌心斜向下" : `第 ${demoCount(frame.beat, lesson.id, meter, step).count + 1} 拍 · ${pose.cue}`}
    </text>
  </svg>;
}

function InnerBeats({ lesson, frame, step }: Props) {
  const single = lesson.id === "one-beat";
  const { count } = demoCount(frame.beat, lesson.id, single ? 1 : 4, step);
  const detached = !single && (step?.to === 4 ? false : step?.from === 4 || frame.beat % 8 >= 4);
  const positions = single ? [90, 190, 290] : [70, 150, 230, 310];
  const silent = !!step && step.from === step.to;
  return (
    <svg className={styles.detail} viewBox="0 0 380 210" role="img"
      aria-label={single ? "心里数三拍，只有第一拍落手" : "第一小节连奏，第二小节断奏"}>
      {!detached && <path d={single ? "M90 81Q184 16 290 81" : "M70 81Q190 16 310 81"}
        fill="none" stroke="currentColor" strokeWidth="2" />}
      {positions.map((x, i) => {
        const active = count === i && !silent;
        return <g key={i} transform={`translate(${x} 110)`} textAnchor="middle">
          {active && <circle r="25" fill="currentColor" opacity=".14" />}
          {detached && <circle cy="-41" r="3" fill="currentColor" />}
          <circle r={single && !i ? 18 : 15} fill={active ? "currentColor" : "var(--surface)"}
            stroke="currentColor" strokeWidth="1.4" />
          <text y="5" className={active ? styles.onBeat : undefined}>{i + 1}</text>
          {single && <text y="59">{["落手", "回弹", "预备"][i]}</text>}
        </g>;
      })}
      <text x="190" y={single ? 36 : 173} textAnchor="middle" className={styles.accent}>
        {single ? "一小节 · 一次落手" : detached ? "断奏 · 短而轻" : "连奏 · 不中断"}
      </text>
    </svg>
  );
}

export function TechniqueDetail(props: Props) {
  const { lesson, frame: { beat } } = props;
  if (lesson.hands === "right") return <InnerBeats {...props} />;
  const both = lesson.hands === "both";
  const cue = leftHandCue(lesson, beat, props.frame.progress, props.step);
  const steady = handTechnique(lesson.id, "right", 4, beat, props.frame.progress, props.step);
  const setup = props.step && props.step.from === props.step.to;
  const stage = lesson.id === "independence" ? "左手停在胸前"
    : both && !cue.title.startsWith("左手") ? "左手 · " + cue.title : cue.title;
  const right = lessonPointAt(4, beat);
  const dynamics = lesson.id.includes("dynamics");
  const center = both ? 98 : dynamics ? 164 : 190;
  const level = (cue.pose.lift - .22) / .56;
  return (
    <svg className={styles.detail} viewBox="0 0 380 210" role="img"
      aria-label={both ? `${stage}，右手打四拍` : `左手示范，${stage}`}>
      <g color="var(--warn)">
        <svg x={center - 91} y="3" width="182" height="166">
          <LeftHandIllustration cue={cue} />
        </svg>
        <text x={center} y="190" textAnchor="middle" className={styles.accent}>
          {stage}
        </text>
        {dynamics && !both && <>
          <text x="304" y="41" textAnchor="middle" className={styles.dynamic}>f</text>
          <path d="M304 56V142" stroke="currentColor" strokeWidth="2" opacity=".3" />
          <path d={`M304 142v${-86 * level}`} stroke="currentColor" strokeWidth="4" />
          <circle cx="304" cy={142 - 86 * level} fill="currentColor" r="5" />
          <text x="304" y="165" textAnchor="middle" className={styles.dynamic}>p</text>
        </>}
      </g>
      {both && <>
        <path d="M190 25V178" stroke="var(--ink-25)" strokeDasharray="2 6" />
        <svg x={230 + (right.x - .5) * 96} y={50 - (right.y - .2) * 76} width="100" height="110">
          <HandShapeDiagram left={false} curl={steady.curl} tilt={steady.tilt} spread={steady.spread} />
        </svg>
        <text x="280" y="190" textAnchor="middle" className={styles.accent}>右手 · {setup ? "指尖微曲" : `第 ${Math.floor(beat) % 4 + 1} 拍`}</text>
      </>}
    </svg>
  );
}
