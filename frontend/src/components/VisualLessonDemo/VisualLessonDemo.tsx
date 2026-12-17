import { useMemo } from "react";
import { LESSON_PATTERNS } from "../../lib/teaching/wristPatterns";
import type { DemoFrame } from "../../lib/teaching/lessonVideos";
import type { Lesson } from "../../lib/teaching/curriculum";
import type { Meter, Point } from "../../lib/teaching/patterns";
import { demoCount, demoTempo, leftMotion, lessonPointAt, type LessonStep } from "../../lib/teaching/lessonGuide";
import { HandStudy } from "../HandShapePractice/HandStudy";
import { StudyTrace } from "./StudyMusic";
import { handTechnique } from "../../lib/teaching/handTechnique";
import { leftHandCue } from "../../lib/teaching/leftHandCue";
import { HandShapePractice } from "../HandShapePractice/HandShapePractice";
import styles from "./VisualLessonDemo.module.css";

interface Props {
  lesson: Lesson;
  meter: Meter;
  bpm: number;
  frame: DemoFrame;
  step?: LessonStep;
  inspect?: boolean;
}

function plot({ x, y }: Point) {
  return { x: 30 + x * 260, y: 160 - y * 142 };
}

function route(meter: Meter, from: number, to: number) {
  const count = Math.ceil((to - from) * 48);
  return Array.from({ length: count + 1 }, (_, index) => {
    const p = plot(lessonPointAt(meter, from + (to - from) * index / count));
    return p.x.toFixed(2) + "," + p.y.toFixed(2);
  }).join(" ");
}

function Trace({ meter, beat, scale, step }: {
  meter: Meter; beat: number; scale: number; step?: LessonStep;
}) {
  const pattern = LESSON_PATTERNS[meter];
  const points = useMemo(() => route(meter, 0, meter), [meter]);
  const segment = useMemo(() => step && step.from < step.to && step.to - step.from < meter
    ? route(meter, step.from, step.to) : "", [meter, step]);
  const downbeat = plot(pattern.ictus[0]);
  const tip = plot(lessonPointAt(meter, beat));
  return (
    <svg viewBox={meter === 1 ? "82 9 186 168" : "12 0 296 186"} role="img" className={styles.plot}
      aria-label={`${meter} 拍轨迹，光点沿线移动，蓝点为拍点`}>
      {meter !== 1 && <path d="M160 28 V157" className={styles.guide} />}
      {meter === 1 && <path d={`M${downbeat.x - 78} ${downbeat.y} h83`} className={styles.guide} />}
      <g transform={`translate(${downbeat.x} ${downbeat.y}) scale(${scale}) translate(${-downbeat.x} ${-downbeat.y})`}>
        <polyline points={points} className={styles.route} opacity={segment ? .35 : .8} />
        {segment && <polyline points={segment} className={styles.segment} />}
        {pattern.ictus.map((p, index) => {
          const pos = plot(p);
          return (
            <g key={index}>
              <circle cx={pos.x} cy={pos.y} r={meter === 1 ? 3.9 : 3.1} className={styles.mark} />
              {meter > 1 && <text x={pos.x} y={pos.y + 22}
                textAnchor="middle" className={styles.label}>{index + 1}</text>}
            </g>
          );
        })}
        <circle cx={tip.x} cy={tip.y} r="10" className={styles.mark} opacity=".22" />
        <circle cx={tip.x} cy={tip.y} r="3.8" className={styles.tip} />
        {meter === 1 && <text x={downbeat.x + 9} y={downbeat.y + 3} className={styles.ictusLabel}>拍点</text>}
      </g>
    </svg>
  );
}

function landmarks(id: string): [number, string][] {
  switch (id) {
    case "left-release": return [[0, "托住"], [6, "准备"], [7, "收束"]];
    case "left-dynamics": case "dynamics": return [[0, "轻"], [4, "强"], [8, "轻"]];
    case "independence": return [[0, "左手放松"], [4, "右手继续"]];
    case "ensemble": case "finale": return [[0, "钢琴"], [3, "预备"], [4, "弦乐"], [7, "收束"]];
    default: return [[0, "钢琴"], [3, "预备"], [4, "弦乐"], [5, "回位"]];
  }
}

const beatX = (t: number) => 42 + t * 43;
const handY = (id: string, t: number) => 149 - leftMotion(id, t).y * 115;

/** 左右手共用的两小节。纵轴只显示左腕高度，避免把时间线误读成第二条拍型。 */
function Phrase({ lesson, frame, step, inspect }: Props) {
  const { id, hands } = lesson;
  const preparing = !!step && step.from === step.to;
  const phase = step && frame.progress === 1 && step.to === 8 ? 8 : frame.beat % 8;
  const active = preparing ? -1 : Math.min(7, Math.floor(phase));
  const path = useMemo(() => Array.from({ length: 193 }, (_, i) => {
    const t = i / 24;
    return beatX(t) + "," + handY(id, t).toFixed(2);
  }).join(" "), [id]);
  const bar = Math.floor(frame.beat / 4) % lesson.music.bars + 1;

  if (inspect) {
    const label = preparing ? "准备" : step && frame.progress === 1 ? step.title : leftMotion(id, phase).label;
    return <div className={styles.studyBeat} data-phrase="true">
      <div className={styles.counts} aria-label="两小节拍位">
        {Array.from({ length: 8 }, (_, i) => <span key={i} aria-current={active === i ? "step" : undefined}>{i % 4 + 1}</span>)}
      </div>
      <span className={styles.gold}>{label}</span>
    </div>;
  }
  return (
    <figure className={styles.figure}>
      <div className={styles.phrase}>
        <svg viewBox="0 0 428 199" role="img" className={styles.plot}
          aria-label="两小节动作图，上方金色曲线是左腕高度，下方数字是每小节的四拍">
          {step && step.from < step.to && <rect x={beatX(step.from) - 5} y="42"
            width={beatX(step.to) - beatX(step.from) + 10} height="97" rx="6" fill="var(--warn)" opacity=".09" />}
          {Array.from({ length: 8 }, (_, i) => (
            <g key={i} transform={`translate(${beatX(i)} 0)`} textAnchor="middle">
              <path d="M0 43 V153" className={styles.guide} opacity={i % 4 ? .7 : 1} />
              <circle cy="167" r="13" fill={active === i ? "var(--accent)" : "var(--ink-10)"} />
              <text y="172" fill={active === i ? "var(--bg)" : "var(--ink-72)"}>{i % 4 + 1}</text>
            </g>
          ))}
          <path d={`M${beatX(3.5)} 154V180`} stroke="var(--ink-35)" />
          <polyline points={path} className={styles.cuePath} />
          {landmarks(id).map(([at, label]) => <g key={at}>
            <text x={beatX(at)} y="29" textAnchor="middle" fill="var(--ink-80)">{label}</text>
            <circle cx={beatX(at)} cy={handY(id, at)} r="3.2" fill="var(--warn)" />
          </g>)}
          <path d={`M${beatX(phase)} 42 V146`} stroke="var(--warn)" opacity=".58" />
          <circle cx={beatX(phase)} cy={handY(id, phase)} r="12" fill="var(--warn)" opacity=".22" />
          <circle cx={beatX(phase)} cy={handY(id, phase)} r="5.4" className={styles.tip} />
        </svg>
      </div>
      <figcaption className={styles.caption}>
        <span className={styles.gold}>● 左腕高度</span>
        <span>● {hands === "both" ? "右手打拍" : "自动打拍"}</span>
        <span className={styles.hint}>{handTechnique(id, "left", 4, frame.beat, frame.progress, step).cue}</span>
        {id === "finale" && !step && <span className={styles.hint}>第 {bar} / {lesson.music.bars} 小节</span>}
      </figcaption>
    </figure>
  );
}

const hints: Record<string, string> = {
  patterns: "强 · 弱 · 次强 · 弱",
  "two-beat": "一强一弱，左右走浅弧",
  "three-beat": "一强两弱，转弯放松",
  "one-beat": "心里数三拍，第一拍落手",
  "tempo-change": "先拉长间隔，再逐拍缩短",
  articulation: "每小节换一次触感",
};

export function VisualLessonDemo(props: Props) {
  const { lesson, meter, bpm, frame, step } = props;
  if (lesson.study) {
    const left = lesson.hands === "both" && !props.inspect
      ? leftHandCue(lesson, frame.beat, frame.progress, step) : undefined;
    const trace = <StudyTrace study={lesson.study} frame={frame} step={step} compact={props.inspect} left={left} />;
    return props.inspect ? <HandStudy {...props}>{trace}</HandStudy> : trace;
  }
  if (lesson.hands !== "right") return props.inspect
    ? <HandStudy {...props}><Phrase {...props} /></HandStudy>
    : <Phrase {...props} />;
  const { beat, progress } = frame;
  const { count: current, length } = demoCount(beat, lesson.id, meter, step);
  let scale = 1;
  let reading = LESSON_PATTERNS[meter].mnemonic[current];
  let hint = hints[lesson.id];
  switch (lesson.id) {
    case "upbeat-start":
      hint = `第 ${meter - 1} 拍预备，第 ${meter} 拍进入。`;
      reading = current === meter - 2 ? "预备" : current === meter - 1 ? "进入" : `第 ${current + 1} 拍`;
      break;
    case "tempo-change":
      reading = `${Math.round(demoTempo(beat, lesson.id, meter, bpm, step))} BPM`;
      break;
    case "articulation":
      if (step?.from === 4 || (beat % 8 >= 4 && step?.to !== 4)) scale = .76;
      reading = scale < 1 ? "断奏" : "连奏";
      break;
  }

  const pose = handTechnique(lesson.id, "right", meter, beat, progress, step);
  const oneBar = lesson.id === "one-beat";
  const preparing = !!step && step.from === step.to;
  const chart = <Trace meter={meter} beat={beat} scale={scale} step={step} />;
  const counts = <div className={styles.caption}>
    {length > 1 && <span className={styles.counts} aria-label={oneBar ? "小节内的三拍" : "小节拍位"}>
      {Array.from({ length }, (_, i) => <span key={i} aria-current={!preparing && current === i ? "step" : undefined}>{i + 1}</span>)}
    </span>}
    {preparing ? "手型准备" : oneBar ? ["落手", "回弹", "预备"][current] : reading}
    {!step && !props.inspect && <span className={styles.hint}>{hint}</span>}
  </div>;
  if (props.inspect) return <HandStudy key={meter + (step?.title ?? "")} {...props}>
    <div className={styles.studyBeat}>{chart}{counts}</div>
  </HandStudy>;
  return (
    <figure className={styles.figure}>
      <div className={styles.duet}>
        <HandShapePractice pose={pose} />
        {chart}
      </div>
      {counts}
    </figure>
  );
}
