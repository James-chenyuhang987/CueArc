import type { Lesson } from "../../lib/teaching/curriculum";
import { demoCount, leftMotion, lessonPointAt, type LessonStep } from "../../lib/teaching/lessonGuide";
import type { DemoFrame } from "../../lib/teaching/lessonVideos";
import { HandShapeDiagram } from "../HandShapePractice/HandShapeDiagram";
import styles from "./ConductingVideo.module.css";

interface Props { lesson: Lesson; frame: DemoFrame; step?: LessonStep }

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
  const left = leftMotion(lesson.id, beat);
  const stage = props.step && props.frame.progress === 1 ? props.step.title : left.label;
  const right = lessonPointAt(4, beat);
  const center = both ? 98 : 190;
  const width = both ? 100 : 114;
  const level = (left.y - .22) / .56;
  const dynamics = lesson.id.includes("dynamics");
  return (
    <svg className={styles.detail} viewBox="0 0 380 210" role="img"
      aria-label={both ? "左手控制弦乐，右手打四拍" : "左手手型示范"}>
      <g color="var(--warn)">
        <svg x={center - width / 2 + (left.x - .5) * (both ? 75 : 130)}
          y={both ? 58 - level * 51 : 49 - level * 46} width={width} height={width * 1.1}>
          <HandShapeDiagram left curl={left.curl} tilt={left.tilt} />
        </svg>
        <text x={center} y="190" textAnchor="middle" className={styles.accent}>
          左手 · {stage}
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
          <HandShapeDiagram left={false} curl={.45} tilt={(right.x - .5) * 16} />
        </svg>
        <text x="280" y="190" textAnchor="middle" className={styles.accent}>右手 · 第 {Math.floor(beat) % 4 + 1} 拍</text>
      </>}
    </svg>
  );
}
