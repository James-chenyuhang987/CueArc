import { useEffect, useState } from "react";
import type { GameMeter, LevelAction } from "../../lib/gestureMusic/levelChart";
import { patternPointAt, samplePattern, type Point } from "../../lib/teaching/patterns";
import { LESSON_PATTERNS } from "../../lib/teaching/wristPatterns";
import styles from "./GestureLevelMode.module.css";

const plot = ({ x, y }: Point) => ({ x: 19 + x * 198, y: 123 - y * 107 });
const pathPoints = (points: Point[]) => points.map((point) => {
  const pos = plot(point);
  return pos.x.toFixed(1) + "," + pos.y.toFixed(1);
}).join(" ");
const traces = {
  2: pathPoints(samplePattern(LESSON_PATTERNS[2], 28)),
  3: pathPoints(samplePattern(LESSON_PATTERNS[3], 28)),
  4: pathPoints(samplePattern(LESSON_PATTERNS[4], 28)),
};

type Keyframe = Point & { phase: number; label: string };

function keyframes(action: LevelAction): Keyframe[] {
  if (action.kind === "entrance") {
    const x = action.hand === "left" ? 0.39 : 0.61;
    return [
      { x: x + (x - .5) * .95, y: 0.18, phase: 0, label: "" },
      { x, y: 0.78, phase: 0.50, label: "预备" },
      { x, y: 0.18, phase: 1, label: "进入" },
    ];
  }
  if (action.kind === "cutoff") {
    return [
      { x: 0.67, y: 0.4, phase: 0, label: "" },
      { x: 0.78, y: 0.73, phase: 0.48, label: "预备" },
      { x: 0.52, y: 0.38, phase: 1, label: "收拍" },
    ];
  }
  const x = action.hand === "left" ? .38 : .62;
  const rises = action.kind === "crescendo";
  return [
    { x, y: rises ? 0.20 : 0.80, phase: 0, label: rises ? "p" : "f" },
    { x, y: rises ? 0.80 : 0.20, phase: 1, label: rises ? "f" : "p" },
  ];
}

function sampleKeyframes(frames: Keyframe[], phase: number): Point {
  const i = frames.findIndex((f) => f.phase >= phase);
  if (i < 1) return frames[0];
  const [a, b] = [frames[i - 1], frames[i]];
  const time = Math.min(1, (phase - a.phase) / (b.phase - a.phase));
  return { x: a.x + (b.x - a.x) * time, y: a.y + (b.y - a.y) * time };
}

interface Props {
  action: LevelAction;
  meter: GameMeter;
  bpm: number;
  beat: number;
  preview: boolean;
  animate: boolean;
}

export function LevelMotionDemo({ action, meter, bpm, beat, preview, animate }: Props) {
  const [previewBeat, setPreviewBeat] = useState(0);
  const duration = action.at - action.from;
  useEffect(() => {
    if (!preview || !animate) return;
    let id: number;
    let previous = performance.now();
    const frame = (now: number) => {
      const elapsed = Math.max(0, now - previous);
      previous = now;
      setPreviewBeat(value => (value + elapsed * bpm / 60000) % (duration + 0.6));
      id = requestAnimationFrame(frame);
    };
    id = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(id);
  }, [animate, bpm, duration, preview]);

  const offset = preview ? previewBeat : beat - action.from;
  const phase = Math.max(0, Math.min(1, offset / duration));
  const pattern = LESSON_PATTERNS[meter];
  const auxiliary = action.kind === "pattern" ? [] : keyframes(action);
  const cursor = plot(action.kind === "pattern" ? patternPointAt(pattern, phase * meter) : sampleKeyframes(auxiliary, phase));
  const nearestBeat = Math.round(phase * meter);
  const arrows = action.kind === "pattern"
    ? Array.from({ length: meter }, (_, index) => [0.64, 0.69].map((at) => plot(patternPointAt(pattern, index + at))))
    : auxiliary.slice(1).map((frame, i) => {
      const previous = auxiliary[i];
      return [0.62, 0.72].map(t => plot({ x: previous.x + (frame.x - previous.x) * t,
        y: previous.y + (frame.y - previous.y) * t }));
    });
  const showPulse = action.kind === "pattern" && Math.abs(nearestBeat - phase * meter) < 0.11 && (preview || offset >= 0);
  return (
    <svg viewBox="0 0 236 144" className={styles.diagram} role="img" aria-label={action.title + "动作轨迹"}>
      <path className={styles.guides} d="M118 9V130M16 123H220" />
      {action.kind === "pattern" ? (
        <>
          <polyline className={styles.route} points={traces[meter]} />
          {pattern.ictus.map((point, i) => {
            const pos = plot(point);
            const active = showPulse && nearestBeat % meter === i;
            return <g key={i} data-active={active}>
              <circle className={styles.beatDot} cx={pos.x} cy={pos.y} r={active ? 6 : 4} />
              <text className={styles.diagramText} x={pos.x} y={pos.y + (meter > 2 && i === meter - 1 ? -11 : 18)}>{i + 1}</text>
            </g>;
          })}
        </>
      ) : (
        <>
          <polyline className={styles.route} points={pathPoints(auxiliary)} />
          <polyline className={styles.preparation} points={pathPoints(auxiliary.slice(0, 2))} />
          {auxiliary.filter(f => f.label).map((frame) => {
            const pos = plot(frame);
            return <g key={frame.label}>
              <circle className={styles.beatDot} cx={pos.x} cy={pos.y} r={4} />
              <text className={styles.diagramText} x={pos.x} y={pos.y + (frame.y < .45 ? 18 : -11)}>{frame.label}</text>
            </g>;
          })}
        </>
      )}
      {arrows.map(([tail, head], i) => (
        <path key={i} className={styles.arrow} d="m-5-3 5 3-5 3"
          transform={`translate(${head.x} ${head.y}) rotate(${Math.atan2(head.y - tail.y, head.x - tail.x) * 180 / Math.PI})`} />
      ))}
      {(preview || animate) && <circle className={styles.cursor} cx={cursor.x} cy={cursor.y} r="5.5" />}
    </svg>
  );
}
