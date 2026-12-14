import { useEffect, useMemo, useRef, useState } from "react";
import type { Lesson } from "../../lib/teaching/curriculum";
import { PATTERNS, patternPointAt, samplePattern, type Meter, type Point } from "../../lib/teaching/patterns";
import styles from "./VisualLessonDemo.module.css";

interface Props {
  lesson: Lesson;
  meter: Meter;
  bpm: number;
  playing: boolean;
  onBeat?: (beat: number) => void;
}

function tempoAt(beat: number, meter: Meter, bpm: number) {
  const phrase = (beat / (2 * meter)) % 2;
  return bpm * (1 - 0.35 * (1 - Math.abs(phrase - 1)));
}

function useDemoBeat({ lesson, meter, bpm, playing, onBeat }: Props) {
  const [beat, setBeat] = useState(() => {
    if (lesson.id === "upbeat-start") return meter - 2;
    if (lesson.id === "posture") return 0.25;
    return 0;
  });
  useEffect(() => {
    if (!playing) return;
    let frame: number;
    let previous: number | null = null;
    function tick(now: number) {
      if (previous === null) previous = now;
      const minutes = Math.min(now - previous, 100) / 60000;
      previous = now;
      if (minutes > 0) {
        setBeat((current) => current + minutes * (
          lesson.id === "tempo-change" ? tempoAt(current, meter, bpm) : bpm
        ));
      }
      frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [bpm, lesson.id, meter, playing]);
  const whole = Math.floor(beat);
  const onBeatRef = useRef(onBeat);
  onBeatRef.current = onBeat;
  useEffect(() => { onBeatRef.current?.((whole % meter) + 1); }, [whole, meter]);
  return beat;
}

function plot({ x, y }: Point) {
  return { x: 30 + x * 260, y: 171 - y * 150 };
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

function Trace({ meter, beat, scale, cue, plane }: {
  meter: Meter; beat: number; scale: number; cue: boolean; plane: boolean;
}) {
  const pattern = PATTERNS[meter];
  const points = useMemo(() => samplePattern(pattern).map(plot)
    .map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(" "), [pattern]);
  const downbeat = plot(pattern.ictus[0]);
  const tip = plot(patternPointAt(pattern, beat));
  return (
    <svg viewBox="0 0 320 186" role="img" className={styles.plot}
      aria-label={cue ? "左手提示声部进入，右手继续打四拍" : `${meter} 拍轨迹，光点沿线移动，蓝点为拍点`}>
      {cue && <CueTrace beat={beat} />}
      <g transform={cue ? "translate(123 26) scale(.62 .76)" : undefined}>
        <path d="M160 16 V168" className={styles.guide} />
        {plane && <path d={`M${downbeat.x - 17} ${downbeat.y} h34`} className={styles.guide} />}
        <g transform={`translate(${downbeat.x} ${downbeat.y}) scale(${scale}) translate(${-downbeat.x} ${-downbeat.y})`}>
          <polyline points={points} className={styles.route} />
          {pattern.ictus.map((p, index) => {
            const pos = plot(p);
            return (
              <g key={index}>
                <circle cx={pos.x} cy={pos.y} r={meter === 1 ? 3.9 : 3.1} className={styles.mark} />
                {meter > 1 && !cue && <text x={pos.x + (p.x < 0.4 ? -10 : 10)} y={pos.y + 4}
                  textAnchor="middle" className={styles.label}>{index + 1}</text>}
              </g>
            );
          })}
          {meter === 1 && [4, 3, 2, 1].map((step) => {
            const past = plot(patternPointAt(pattern, beat - step * 0.018));
            return <circle key={step} cx={past.x} cy={past.y} r="1.4"
              className={styles.mark} opacity={(5 - step) / 10} />;
          })}
          <circle cx={tip.x} cy={tip.y} r="3.8" className={styles.tip} />
          {plane && <text x={downbeat.x + 9} y={downbeat.y + 3} className={styles.ictusLabel}>拍点</text>}
        </g>
      </g>
    </svg>
  );
}

const hints: Record<string, string> = {
  posture: "松肩抬手，落回同一拍点。",
  patterns: "沿光点的路线挥手，经过蓝点时落拍。",
  "one-beat": "心里数三拍，只在第一拍落手。",
  "left-hand": "右手保持拍速，左手提示声部进入。",
  dynamics: "拍速不变，逐渐放大或收小弧线。",
  "tempo-change": "拉长反弹，再逐拍缩短。",
};

function Demo(props: Props) {
  const { lesson, meter, bpm } = props;
  const beat = useDemoBeat(props);
  const current = Math.floor(beat) % meter;
  let scale = 1;
  let reading = "";
  let hint = hints[lesson.id];
  switch (lesson.id) {
    case "patterns":
      reading = PATTERNS[meter].mnemonic[current];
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
      const levels = lesson.music.dynamics;
      const bar = (beat / meter) % levels.length;
      const from = Math.floor(bar);
      const start = levels[from];
      const end = levels[(from + 1) % levels.length];
      const level = start + (end - start) * (bar - from);
      scale = 0.35 + 0.65 * level;
      reading = end >= start ? "渐强" : "渐弱";
      break;
    }
    case "tempo-change":
      reading = `${Math.round(tempoAt(beat, meter, bpm))} BPM`;
      break;
  }

  return (
    <figure className={styles.figure}>
      <Trace meter={meter} beat={beat} scale={scale} cue={lesson.id === "left-hand"} plane={lesson.id === "posture"} />
      <figcaption className={styles.caption}>
        <span>{hint}</span>
        {reading && <span className={styles.reading}>{reading}</span>}
        {lesson.id === "one-beat" && (
          <span className={styles.counts} aria-label="小节内的三拍">
            {[0, 1, 2].map((i) => (
              <span key={i} aria-current={Math.floor((beat % 1) * 3) === i ? "step" : undefined}>{i + 1}</span>
            ))}
          </span>
        )}
      </figcaption>
    </figure>
  );
}

export function VisualLessonDemo(props: Props) {
  const meter = props.lesson.id === "posture" ? 1 : props.meter;
  return <Demo key={`${props.lesson.id}-${meter}`} {...props} meter={meter} />;
}
