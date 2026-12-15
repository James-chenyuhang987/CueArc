import { useMemo } from "react";
import { WRIST_PATTERNS } from "../../lib/teaching/wristPatterns";
import type { DemoFrame } from "../../lib/teaching/lessonVideos";
import type { Lesson } from "../../lib/teaching/curriculum";
import { patternPointAt, samplePattern, type Meter, type Point } from "../../lib/teaching/patterns";
import { demoCount, demoDynamics, demoFingers, demoTempo, type LessonStep } from "../../lib/teaching/lessonGuide";
import { HandShapePractice } from "../HandShapePractice/HandShapePractice";
import styles from "./VisualLessonDemo.module.css";

interface Props {
  lesson: Lesson;
  meter: Meter;
  bpm: number;
  frame: DemoFrame;
  step?: LessonStep;
}

function plot({ x, y }: Point) {
  return { x: 30 + x * 260, y: 160 - y * 142 };
}

// 左侧的第二条短轨迹只在预备与进入时活动。
const cuePoints = [[76, 121], [76, 121], [76, 121], [76, 95], [42, 83],
  [76, 121], [76, 121], [76, 121], [76, 121]];

function CueTrace({ beat }: { beat: number }) {
  const phase = beat % 8;
  const i = Math.floor(phase);
  const t = phase - i;
  const eased = t * t * (3 - 2 * t);
  const [x, y] = cuePoints[i];
  const [nextX, nextY] = cuePoints[i + 1];
  return (
    <g>
      <path d="M76 121 V95 L42 83 Z" className={styles.cuePath} />
      <circle cx="42" cy="83" r="3" className={styles.mark} />
      <circle cx={x + (nextX - x) * eased} cy={y + (nextY - y) * eased} r="3.4" className={styles.tip} />
    </g>
  );
}

function Trace({ meter, beat, scale, cue, plane, step }: {
  meter: Meter; beat: number; scale: number; cue: boolean; plane: boolean; step?: LessonStep;
}) {
  const pattern = WRIST_PATTERNS[meter];
  const points = useMemo(() => samplePattern(pattern).map(plot)
    .map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(" "), [pattern]);
  const segment = useMemo(() => {
    if (!step || step.from === step.to) return "";
    const count = Math.ceil((step.to - step.from) * 32);
    return Array.from({ length: count + 1 }, (_, index) => {
      const p = plot(patternPointAt(pattern, step.from + (step.to - step.from) * index / count));
      return p.x.toFixed(2) + "," + p.y.toFixed(2);
    }).join(" ");
  }, [step, pattern]);
  const downbeat = plot(pattern.ictus[0]);
  const tip = plot(patternPointAt(pattern, beat));
  return (
    <svg viewBox={meter === 1 ? "82 9 186 168" : "12 0 296 186"} role="img" className={styles.plot}
      aria-label={cue ? "左手提示声部进入，右手继续打四拍" : `${meter} 拍轨迹，光点沿线移动，蓝点为拍点`}>
      {cue && <CueTrace beat={beat} />}
      <g transform={cue ? "translate(123 26) scale(.62 .76)" : undefined}>
        {!plane && <path d="M160 28 V157" className={styles.guide} />}
        {plane && <path d={`M${downbeat.x - 78} ${downbeat.y} h83`} className={styles.guide} />}
        <g transform={`translate(${downbeat.x} ${downbeat.y}) scale(${scale}) translate(${-downbeat.x} ${-downbeat.y})`}>
          <polyline points={points} className={styles.route} opacity={step ? .35 : .8} />
          {segment && <polyline points={segment} className={styles.segment} />}
          {pattern.ictus.map((p, index) => {
            const pos = plot(p);
            return (
              <g key={index}>
                <circle cx={pos.x} cy={pos.y} r={meter === 1 ? 3.9 : 3.1} className={styles.mark} />
                {meter > 1 && !cue && <text x={pos.x} y={pos.y + (index === meter - 1 ? -13 : 21)}
                  textAnchor="middle" className={styles.label}>{index + 1}</text>}
              </g>
            );
          })}
          <circle cx={tip.x} cy={tip.y} r="10" className={styles.mark} opacity=".22" />
          <circle cx={tip.x} cy={tip.y} r="3.8" className={styles.tip} />
          {plane && <text x={downbeat.x + 9} y={downbeat.y + 3} className={styles.ictusLabel}>拍点</text>}
        </g>
      </g>
    </svg>
  );
}

const hints: Record<string, string> = {
  posture: "手放在胸前，落到拍点就回弹。",
  patterns: "跟随编号，在胸前轻点，手腕带动小弧线。",
  "one-beat": "心里数三拍，只在第一拍落手。",
  "left-hand": "右手保持拍速，左手提示声部进入。",
  dynamics: "拍速不变，逐渐放大或收小弧线。",
  "tempo-change": "拉长反弹，再逐拍缩短。",
};

export function VisualLessonDemo({ lesson, meter, bpm, frame, step }: Props) {
  const { beat, progress } = frame;
  const { count: current, length } = demoCount(beat, lesson.id, meter, step);
  let scale = 1;
  let level = .5;
  let reading = "";
  let hint = hints[lesson.id];
  switch (lesson.id) {
    case "posture":
      reading = beat % 1 < .08 ? "落拍" : beat % 1 < .62 ? "回弹" : "下落";
      break;
    case "patterns":
      reading = WRIST_PATTERNS[meter].mnemonic[current];
      break;
    case "upbeat-start":
      hint = `第 ${meter - 1} 拍预备，第 ${meter} 拍进入。`;
      reading = current === meter - 2 ? "预备" : current === meter - 1 ? "进入" : `第 ${current + 1} 拍`;
      break;
    case "left-hand": {
      const phase = beat % 8;
      reading = phase < 2 || phase >= 5 ? "等待" : phase < 3 ? "预备" : phase < 4 ? "指向" : "进入";
      break;
    }
    case "dynamics": {
      const dynamics = demoDynamics(lesson.music.dynamics, beat, meter);
      level = dynamics.level;
      scale = .52 + .46 * level;
      reading = dynamics.rising ? "渐强" : "渐弱";
      break;
    }
    case "tempo-change":
      reading = `${Math.round(demoTempo(beat, lesson.id, meter, bpm, step))} BPM`;
      break;
  }

  const left = lesson.id === "left-hand";
  const lift = left ? Math.max(0, 1 - Math.abs(beat % 8 - 4) / 1.6) : patternPointAt(WRIST_PATTERNS[meter], beat).y * scale;
  const curl = demoFingers(lesson.id, beat, level, progress, step);
  const oneBar = lesson.id === "one-beat";
  const preparing = !!step && step.from === step.to;
  return (
    <figure className={styles.figure}>
      <div className={styles.duet}>
        <HandShapePractice left={left} lift={lift} curl={curl} still={preparing} />
        <Trace meter={meter} beat={beat} scale={scale} cue={left} plane={meter === 1} step={step} />
      </div>
      <figcaption className={styles.caption}>
        {length > 1 && <span className={styles.counts} aria-label={oneBar ? "小节内的三拍" : "小节拍位"}>
          {Array.from({ length }, (_, i) => <span key={i} aria-current={!preparing && current === i ? "step" : undefined}>{i + 1}</span>)}
        </span>}
        {preparing ? "手型预备" : oneBar ? ["落手", "回弹", "预备"][current] : reading}
        {!step && <span className={styles.hint}>{hint}</span>}
      </figcaption>
    </figure>
  );
}
