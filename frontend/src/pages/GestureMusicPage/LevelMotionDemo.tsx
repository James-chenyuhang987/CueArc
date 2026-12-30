import { useEffect, useMemo, useState } from "react";
import { HAND_LABEL, type ConductingLevel, type GameMeter, type LevelAction } from "../../lib/gestureMusic/levelChart";
import { leftGuideText, rightGuideText, type levelGuides } from "../../lib/gestureMusic/levelGuide";
import { patternPointAt, samplePattern, type Point } from "../../lib/teaching/patterns";
import { LESSON_PATTERNS } from "../../lib/teaching/wristPatterns";
import styles from "./GestureLevelMode.module.css";

const plot = ({ x, y }: Point) => ({ x: 10 + x * 216, y: 131 - y * 145 });
const pathPoints = (points: Point[]) => points.map((point) => {
  const pos = plot(point);
  return pos.x.toFixed(1) + "," + pos.y.toFixed(1);
}).join(" ");
const traces = {
  2: pathPoints(samplePattern(LESSON_PATTERNS[2], 28)),
  3: pathPoints(samplePattern(LESSON_PATTERNS[3], 28)),
  4: pathPoints(samplePattern(LESSON_PATTERNS[4], 28)),
};

type Keyframe = Point & { phase: number; label: string; bend?: number };

function keyframes(action: LevelAction): Keyframe[] {
  if (action.kind === "entrance") {
    // Lift slightly outwards, then land where the next cue starts.
    return [
      { x: .5, y: 0.20, phase: 0, label: "" },
      { x: .5, y: 0.68, phase: 0.50, label: "预备", bend: action.hand === "left" ? -.14 : .14 },
      { x: .5, y: 0.20, phase: 1, label: "进入" },
    ];
  }
  if (action.kind === "cutoff") {
    return [
      { x: 0.50, y: 0.27, phase: 0, label: "" },
      { x: 0.64, y: 0.68, phase: 0.50, label: "预备" },
      { x: 0.35, y: 0.20, phase: 1, label: "收拍" },
    ];
  }
  const rises = action.kind === "crescendo";
  return [
    { x: .5, y: rises ? 0.20 : 0.68, phase: 0, label: rises ? "p" : "f" },
    { x: .5, y: rises ? 0.68 : 0.20, phase: 1, label: rises ? "f" : "p" },
  ];
}

function sampleKeyframes(frames: Keyframe[], phase: number): Point {
  const i = frames.findIndex((f) => f.phase >= phase);
  if (i < 1) return frames[0];
  const [a, b] = [frames[i - 1], frames[i]];
  const t = (phase - a.phase) / (b.phase - a.phase);
  // Ease through the change of direction at the top of a lift. Keep swells even.
  const time = frames.length === 2 ? t : t * t * (3 - 2 * t);
  const bend = (b.bend ?? 0) * 4 * time * (1 - time);
  return { x: a.x + (b.x - a.x) * time + bend, y: a.y + (b.y - a.y) * time };
}

function diagramFor(action: LevelAction, meter: GameMeter) {
  if (action.kind === "pattern") {
    const arrows = Array.from({ length: meter }, (_, index) =>
      [0.64, 0.69].map(at => plot(patternPointAt(LESSON_PATTERNS[meter], index + at))));
    return { route: traces[meter], arrows };
  }
  const frames = keyframes(action);
  const preparation = action.kind === "entrance"
    ? pathPoints(Array.from({ length: 17 }, (_, i) => sampleKeyframes(frames, frames[1].phase * i / 16)))
    : action.kind === "cutoff" ? pathPoints(frames.slice(0, 2)) : undefined;
  const arrows = frames.slice(1).map((frame, i) => {
    const from = frames[i].phase;
    return [0.56, 0.66].map(t => plot(sampleKeyframes(frames, from + (frame.phase - from) * t)));
  });
  return { route: pathPoints(frames.slice(-2)), preparation, frames, arrows };
}

interface Props {
  level: ConductingLevel;
  guides: ReturnType<typeof levelGuides>;
  bpm: number;
  beat: number;
  startBeat: number;
  preview: boolean;
  animate: boolean;
}

export function LevelMotionDemo({ level, guides, bpm, beat, startBeat, preview, animate }: Props) {
  const { dual, left, right } = guides;
  const [previewBeat, setPreviewBeat] = useState(0);
  // Use one clock for both hands. Leave a bar between swells so their reset
  // is not mistaken for a cue, and restart on the right-hand downbeat.
  const loop = left && right.kind === "pattern" ? left : right;
  const duration = loop.at - loop.from;
  const cycle = loop.kind === "pattern" ? level.meter : loop.hand === "right" ? duration + .6
    : loop.kind === "entrance" ? duration : duration + level.meter;
  useEffect(() => {
    if (!preview || !animate) return;
    let id: number;
    let previous: number | undefined;
    const frame = (now: number) => {
      const elapsed = now - (previous ?? now);
      previous = now;
      setPreviewBeat(value => (value + elapsed * bpm / 60000) % cycle);
      id = requestAnimationFrame(frame);
    };
    id = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(id);
  }, [animate, bpm, cycle, preview]);

  const motionBeat = preview ? loop.from + previewBeat : beat;
  const countingIn = !preview && beat < startBeat;
  const rightInstruction = countingIn ? "听完预备拍再落手" : rightGuideText(level, right, beat, preview, dual);
  return (
    <div className={styles.demoCard} data-dual={dual}>
      {dual && <section className={styles.handGuide} data-hand="left" aria-label="左手指导">
        {left && <Diagram action={left} beat={motionBeat} meter={level.meter} />}
        <div className={styles.demoText}>
          <h3><span>左手</span>{left?.title ?? "放松"}</h3>
          <p>{left?.hint ?? (right.kind === "cutoff" ? "自然放下，等右手收拍。" : "自然放下，让右手继续带拍。")}</p>
          {left && <small data-active={!preview && beat >= left.from - level.meter}>
            {preview && right.kind === "cutoff" ? "最后一拍与右手一起停住" : leftGuideText(level, left, beat, preview)}
          </small>}
        </div>
      </section>}
      <section className={styles.handGuide} data-hand="right" aria-label="右手指导">
        <Diagram action={right} beat={countingIn ? -1 : motionBeat} meter={level.meter} />
        <div className={styles.demoText}>
          <h3><span>右手</span>{right.title}</h3>
          <p>{right.hint}</p>
          {rightInstruction && <small data-active={!preview && beat >= startBeat}>{rightInstruction}</small>}
        </div>
      </section>
    </div>
  );
}

function Diagram({ action, beat, meter }: { action: LevelAction; beat: number; meter: GameMeter }) {
  const offset = beat - action.from;
  const duration = action.at - action.from;
  const pulseBeat = Math.max(0, offset) % meter;
  const phase = Math.max(0, Math.min(1, offset / duration));
  const pattern = LESSON_PATTERNS[meter];
  const { route, arrows, preparation, frames } = useMemo(() => diagramFor(action, meter), [action, meter]);
  const cursor = plot(frames ? sampleKeyframes(frames, phase) : patternPointAt(pattern, pulseBeat));
  const nearestBeat = Math.round(pulseBeat);
  const showPulse = offset >= 0 && Math.abs(nearestBeat - pulseBeat) < 0.11;
  return (
    <svg viewBox="0 0 236 144" className={styles.diagram} data-hand={action.hand}
      role="img" aria-label={HAND_LABEL[action.hand] + action.title + "动作轨迹"}>
      <path className={styles.guides} d="M118 9V108M16 138H220" />
      <polyline className={styles.route} points={route} />
      {preparation && <polyline className={styles.preparation} points={preparation} />}
      {frames ? frames.filter(f => f.label || action.kind === "cutoff").map((frame) => {
        const pos = plot(frame);
        return <g key={frame.label}>
          <circle className={styles.beatDot} cx={pos.x} cy={pos.y} r={5} />
          {frame.label && <text className={styles.diagramText} x={pos.x} y={frame.y < .45 ? 128 : 21}>{frame.label}</text>}
        </g>;
      }) : pattern.ictus.map((point, i) => {
        const pos = plot(point);
        const active = showPulse && nearestBeat % meter === i;
        return <g key={i} data-active={active}>
          <circle className={styles.beatDot} cx={pos.x} cy={pos.y} r={active ? 7 : 5} />
          <text className={styles.diagramText} x={pos.x} y={128}>{i + 1}</text>
        </g>;
      })}
      {arrows.map(([tail, head], i) => (
        <path key={i} className={styles.arrow} d="m-8-5 8 5-8 5" vectorEffect="non-scaling-stroke"
          transform={`translate(${head.x} ${head.y}) rotate(${Math.atan2(head.y - tail.y, head.x - tail.x) * 180 / Math.PI})`} />
      ))}
      <circle className={styles.cursor} cx={cursor.x} cy={cursor.y} r="7" opacity={offset < 0 ? .55 : 1} />
    </svg>
  );
}
