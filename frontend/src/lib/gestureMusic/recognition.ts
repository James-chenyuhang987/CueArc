import { resample } from "../camera/beatPattern";
import type { HandPosture } from "../camera/handPosture";
import { motionPattern } from "../teaching/motionTemplate";
import { WRIST_PATTERNS } from "../teaching/wristPatterns";
import { PATTERNS, patternPointAt, type BeatPattern, type Point } from "../teaching/patterns";

type GameMeter = 2 | 3 | 4;
interface Sample extends Point { t: number; posture?: HandPosture }

export interface GestureMatch {
  meter: GameMeter;
  bpm: number;
  grade: "标准" | "较标准";
  posture?: HandPosture | "手型待确认";
  /** Fraction of the visible field used by the gesture, mapped to 0..1. */
  intensity: number;
}

const METERS: GameMeter[] = [2, 3, 4];
const SAMPLES = 32;
const MAX_BAR_MS = 7200;
const INPUTS = {
  pointer: {
    minSize: 0.095, moveStep: 0.007, holdRadius: 0.018, holdMs: 500,
    firstClosure: 0.075, nextClosure: 0.095, heldClosure: 0.24, compensateDrift: false,
  },
  camera: {
    minSize: 0.048, moveStep: 0.0035, holdRadius: 0.010, holdMs: 195,
    firstClosure: 0.18, nextClosure: 0.18, heldClosure: 0.36, compensateDrift: true,
  },
};
type InputProfile = typeof INPUTS.camera;
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const toBpm = (meter: number, ms: number) => Math.round(Math.min(168, Math.max(48, meter * 60000 / ms)));

function bounds(points: Point[]) {
  let left = Infinity, right = -Infinity, bottom = Infinity, top = -Infinity;
  for (const p of points) {
    left = Math.min(left, p.x);
    right = Math.max(right, p.x);
    bottom = Math.min(bottom, p.y);
    top = Math.max(top, p.y);
  }
  return { left, bottom, width: right - left, height: top - bottom };
}

function sampleByTime(points: Sample[]): Point[] {
  const start = points[0].t;
  const duration = points[points.length - 1].t - start;
  let j = 1;
  return Array.from({ length: SAMPLES }, (_, i) => {
    const at = start + duration * i / (SAMPLES - 1);
    while (j < points.length - 1 && points[j].t < at) j++;
    const a = points[j - 1], b = points[j];
    const k = (at - a.t) / (b.t - a.t);
    return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
  });
}

// Space samples preserve corners even when a user lingers on a beat. Time
// samples retain those pauses: the outlines of a two and a three can be close.
function signature(points: Sample[]) {
  const box = bounds(points);
  const normal = points.map((p) => ({
    ...p, x: (p.x - box.left) / box.width, y: (p.y - box.bottom) / box.height,
  }));
  return { space: resample(normal, SAMPLES), time: sampleByTime(normal) };
}
type Signature = ReturnType<typeof signature>;

function makeTemplate(pattern: BeatPattern, startBeat: number): Signature {
  const frames = pattern.meter * 40;
  return signature(Array.from({ length: frames + 1 }, (_, t) => ({
    ...patternPointAt(pattern, startBeat + pattern.meter * t / frames), t,
  })));
}

const templates = METERS.map((meter) => [PATTERNS[meter], motionPattern(meter), WRIST_PATTERNS[meter]].flatMap((p) =>
  // Both the first landing and the preparatory lift are natural places to start.
  [0, meter - 0.5].map((phase) => makeTemplate(p, phase)),
));

function deviation(a: Point[], b: Point[], tolerance: number): number {
  let sum = 0;
  for (let i = 0; i < SAMPLES; i++) {
    let error = distance(a[i], b[i]);
    for (let j = Math.max(0, i - tolerance); j <= Math.min(SAMPLES - 1, i + tolerance); j++) {
      error = Math.min(error, distance(a[i], b[j]) + Math.abs(i - j) * 0.012);
    }
    sum += error;
  }
  return sum / SAMPLES;
}

function matchBar(points: Sample[], closure: number, profile: InputProfile): GestureMatch | null {
  if (points.length < 8) return null;
  const first = points[0], last = points[points.length - 1];
  const duration = last.t - first.t;
  if (duration < 300 || duration > MAX_BAR_MS) return null;
  const { width, height } = bounds(points);
  const size = Math.max(width, height);
  if (size < profile.minSize || Math.min(width, height) < size * 0.22 || distance(first, last) > size * closure) return null;

  // Small camera movements often drift sideways across the bar. Once the
  // endpoints are close, remove that drift before comparing the turns.
  let shape = points;
  if (profile.compensateDrift) {
    shape = points.map((p) => {
      const phase = (p.t - first.t) / duration;
      return { ...p, x: p.x - phase * (last.x - first.x), y: p.y - phase * (last.y - first.y) };
    });
    const corrected = bounds(shape);
    if (Math.min(corrected.width, corrected.height) < size * 0.18) return null;
  }
  const trace = signature(shape);
  // Near-ellipses can resemble a two at certain starting angles, but have no
  // distinct rebound. Use the normalized outline so size/aspect don't matter.
  const radialError = trace.space.reduce((sum, p) =>
    sum + Math.abs(Math.hypot(p.x - 0.5, p.y - 0.5) - 0.5), 0) / SAMPLES;
  if (radialError < 0.045) return null;
  const ranked = METERS.map((meter, i) => {
    const score = Math.min(...templates[i].map((ref) => {
      const timing = deviation(trace.time, ref.time, 2);
      // A finger tracing a printed path often moves at a uniform speed.
      const evenStroke = deviation(trace.time, ref.space, 2) + 0.025;
      return 0.6 * deviation(trace.space, ref.space, 1) + 0.4 * Math.min(timing, evenStroke);
    }));
    return { meter, score };
  }).sort((a, b) => a.score - b.score);
  const best = ranked[0];
  const margin = ranked[1].score - best.score;
  // A less precise outline is still playable when it clearly identifies one
  // meter. Keep similar two- and three-beat outlines out of this wider range.
  const limit = profile === INPUTS.camera ? .21 : .19;
  if (best.score > limit || margin < (best.score > .155 ? .035 : .014)) return null;
  // Use the moving frames of this bar, excluding idle or preparatory motion.
  // A briefly occluded or changing pose can still play a recognizable pattern.
  let posture: HandPosture | undefined;
  if (profile === INPUTS.camera) {
    const votes = { 张掌: 0, 半握: 0, 握拳: 0 };
    for (const p of points) {
      if (!p.posture) continue;
      votes[p.posture]++;
      if (votes[p.posture] >= points.length * 0.55) {
        posture = p.posture;
        break;
      }
    }
  }
  // Changing naturally between an open palm and curved fingers needn't cost a clear beat.
  const relaxed = profile === INPUTS.camera &&
    points.filter(p => p.posture === "张掌" || p.posture === "半握").length >= points.length * .80;
  const clear = best.score <= 0.08 && margin >= 0.035 && (profile === INPUTS.pointer || !!posture || relaxed);
  return {
    meter: best.meter,
    grade: clear ? "标准" : "较标准",
    posture: posture ?? (profile === INPUTS.camera ? "手型待确认" : undefined),
    bpm: toBpm(best.meter, duration),
    intensity: Math.min(1, size / 0.78),
  };
}

// The camera may already see the hand on its way to the first downbeat.
// Try a later start only where that approach actually turns or settles.
function matchStroke(points: Sample[], closure: number, profile: InputProfile): GestureMatch | null {
  const whole = matchBar(points, closure, profile);
  if (whole || points.length < 16) return whole;
  const start = points[0], end = points[points.length - 1];
  // The lead-in and the turn can be only a few percent of the frame for
  // a wrist-sized gesture. Measure them in proportion to the observed stroke.
  const box = bounds(points);
  const scale = profile === INPUTS.camera ? Math.min(1, Math.max(box.width, box.height) / 0.45) : 1;
  if (distance(start, end) < 0.09 * scale) return null;
  for (let i = 3; i < points.length / 2; i++) {
    const p = points[i];
    if (distance(p, end) > 0.045 * scale || p.t - start.t < 140) continue;
    // A short rebound can cross the final downstroke. Starting there trims
    // the first beat and makes the measured tempo jump. An actual start is
    // near the landing plane or the top of a preparatory lift.
    if (profile === INPUTS.camera && p.y > box.bottom + .23 * box.height &&
      p.y < box.bottom + .77 * box.height) continue;
    const prev = points[i - 3], next = points[i + 3];
    const entryLength = distance(prev, p), exitLength = distance(p, next);
    const dot = (p.x - prev.x) * (next.x - p.x) + (p.y - prev.y) * (next.y - p.y);
    const turned = entryLength > 0.025 * scale && dot < 0.45 * entryLength * exitLength;
    if (!turned && next.t - p.t < 130) continue;
    const result = matchBar(points.slice(i), Math.min(closure, 0.11), profile);
    if (result) return result;
  }
  return null;
}

/** Mirrored conductor coordinates: x to the right, y upwards, each in 0..1. */
export class GestureRecognizer {
  private points: Sample[] = [];
  private stillAnchor: Sample | null = null;
  private lastSeen = -Infinity;
  private lastCheck = -Infinity;
  private alignUntil = -Infinity;
  private startIsLow = true;
  private lastBar: { t: number; meter: GameMeter } | null = null;

  private readonly profile: InputProfile;

  constructor(private readonly onMiss?: () => void, input: keyof typeof INPUTS = "pointer") {
    this.profile = INPUTS[input];
  }

  reset() {
    this.points = [];
    this.stillAnchor = null;
    this.lastSeen = -Infinity;
    this.lastCheck = -Infinity;
    this.alignUntil = -Infinity;
    this.lastBar = null;
  }

  /** A lifted pointer ends a stroke. A tracking loss/cancel should call reset instead. */
  finish(reportMiss = true): GestureMatch | null {
    const result = matchStroke(this.points, this.profile.heldClosure, this.profile);
    const { width, height } = bounds(this.points);
    const missed = reportMiss && !result && Math.max(width, height) >= this.profile.minSize;
    this.reset();
    if (missed) this.onMiss?.();
    return result;
  }

  add(point: Point, t: number, posture?: HandPosture): GestureMatch | null {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y) || !Number.isFinite(t)) {
      this.reset();
      return null;
    }
    if (t <= this.lastSeen) return null;
    // A captured pointer emits no movement at rest and ends explicitly on
    // release or cancel. A gap between camera samples can mean a lost hand.
    if (this.profile === INPUTS.camera && t - this.lastSeen > 450) this.reset();
    this.lastSeen = t;
    const sample = { ...point, t, posture };
    // The live match fires as the hand approaches the boundary. Anchor the
    // next bar at the actual turn so an early hit cannot drift across bars.
    if (t < this.alignUntil) {
      const start = this.points[0];
      if (this.startIsLow ? sample.y < start.y : sample.y > start.y) {
        this.points = [sample];
        return null;
      }
    }
    const previous = this.points[this.points.length - 1];
    if (!previous) {
      this.points.push(sample);
      return null;
    }

    // Detect a hold around a fixed position. Frame-to-frame hand jitter can be
    // larger than our sampling step even when the hand is visibly stationary.
    if (!this.stillAnchor || distance(sample, this.stillAnchor) > this.profile.holdRadius) {
      this.stillAnchor = sample;
    } else if (t - this.stillAnchor.t >= this.profile.holdMs) {
      const heldSince = this.stillAnchor.t;
      const heldStroke = this.points.filter((p) => p.t <= heldSince);
      if (this.profile.compensateDrift) {
        // Preserve the resting hand position even when filtering skipped the
        // last few pixels of the return. Exclude the wait from its tempo.
        heldStroke.push({ ...sample, t: heldSince + 1 });
      }
      const result = matchStroke(heldStroke, this.profile.heldClosure, this.profile);
      // Give slower hands time to leave an intermediate beat, but deliver a
      // completed phrase as soon as its short settling interval has elapsed.
      if (!result && (this.profile === INPUTS.pointer || t - heldSince < 500)) return null;
      const box = bounds(heldStroke);
      const attempted = Math.max(box.width, box.height) >= this.profile.minSize;
      const resting = { ...this.stillAnchor, t };
      this.reset();
      this.points = [resting];
      this.stillAnchor = resting;
      this.lastSeen = t;
      if (!result && attempted) this.onMiss?.();
      return result;
    }

    if (distance(sample, previous) < this.profile.moveStep) {
      if (this.points.length === 1) this.points[0] = { ...previous, t };
      return null;
    }
    this.points.push(sample);
    while (this.points[0].t < t - MAX_BAR_MS) this.points.shift();
    if (t - this.lastCheck < 40) return null;
    this.lastCheck = t;
    // Between two bars the camera can skip the precise joining point.
    // Keep the first bar stricter while the hand is still approaching.
    const closure = Number.isFinite(this.alignUntil) ? this.profile.nextClosure : this.profile.firstClosure;
    const result = matchStroke(this.points, closure, this.profile);
    if (result) {
      const { bottom, height } = bounds(this.points);
      this.startIsLow = sample.y < bottom + height / 2;
      this.alignUntil = t + 0.25 * 60000 / result.bpm;
      this.points = [sample];
      this.stillAnchor = sample;
      const previousBar = this.lastBar;
      this.lastBar = { t, meter: result.meter };
      if (this.profile === INPUTS.camera && previousBar?.meter === result.meter) {
        // The sound can trigger as the hand returns. Between consecutive bars
        // the early part of both triggers cancels, giving a better tempo estimate.
        const interval = t - previousBar.t;
        const bpm = toBpm(result.meter, interval);
        if (Math.abs(bpm - result.bpm) < result.bpm * .24) result.bpm = bpm;
      }
    }
    return result;
  }
}
