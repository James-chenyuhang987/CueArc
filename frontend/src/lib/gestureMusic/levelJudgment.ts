import type { HandFrame } from "../camera/handTracker";
import { recognitionPatterns } from "../teaching/motionTemplate";
import { patternPointAt, type BeatPattern, type Point } from "../teaching/patterns";
import { JUDGMENT_GRACE_BEATS, type ConductingLevel, type GameMeter, type LevelAction } from "./levelChart";

export type LevelGrade = "standard" | "close" | "miss";
export type LevelResults = Readonly<Record<string, LevelGrade>>;
type Sample = Point & { beat: number };

const TRACE_SAMPLES = 24;
const PHASES = [0, -0.1, 0.1, -0.22, 0.22, -0.30, 0.30];
// At quicker tempos a 200 ms reaction plus frame sampling can exceed half a beat.
// Only complete patterns can use this extra time, and only for partial credit.
const LATE_PHASES = [.38, .46, .54, .62, .70];
const regular = { standard: 100, close: 70, miss: 0, stars: [.50, .70, .90] } as const;
const concert = { standard: 100, close: 80, miss: 0, stars: [.40, .65, .90] } as const;

export function levelScoring(level: ConductingLevel) {
  return level.id === "concert" ? concert : regular;
}

/** Score chart actions in order, even if a delayed frame resolved two at once. */
export function levelProgress(level: ConductingLevel, results: LevelResults) {
  const scoring = levelScoring(level);
  let combo = 0, bestCombo = 0, points = 0, hits = 0;
  for (const action of level.actions) {
    const grade = results[action.id];
    if (!grade) continue;
    points += scoring[grade];
    if (grade === "miss") combo = 0;
    else {
      hits++;
      combo++;
      bestCombo = Math.max(bestCombo, combo);
    }
  }
  const ratio = points / (level.actions.length * scoring.standard);
  const stars = scoring.stars.filter(minimum => ratio >= minimum).length;
  return { points, hits, combo, bestCombo, stars };
}

function normalize(points: readonly Point[]): Point[] {
  const left = Math.min(...points.map((p) => p.x));
  const bottom = Math.min(...points.map((p) => p.y));
  const width = Math.max(...points.map((p) => p.x)) - left;
  const height = Math.max(...points.map((p) => p.y)) - bottom;
  return points.map(({ x, y }) => ({ x: (x - left) / (width || 1), y: (y - bottom) / (height || 1) }));
}

function template(pattern: BeatPattern) {
  return normalize(Array.from({ length: TRACE_SAMPLES + 1 }, (_, i) =>
    patternPointAt(pattern, pattern.meter * i / TRACE_SAMPLES)));
}

const METERS = [2, 3, 4] as const;
const TEMPLATES = METERS.flatMap(meter => recognitionPatterns(meter).map(pattern => ({
  meter, points: template(pattern),
})));

function traceAt(samples: Sample[], from: number, to: number, maxGap: number): Point[] | null {
  const first = samples[0], last = samples[samples.length - 1];
  if (first.beat > from + 0.13 || last.beat < to - 0.08) return null;
  const points: Point[] = [];
  let j = 1;
  for (let i = 0; i <= TRACE_SAMPLES; i++) {
    const beat = from + (to - from) * i / TRACE_SAMPLES;
    while (j < samples.length - 1 && samples[j].beat < beat) j++;
    const a = samples[j - 1], b = samples[j];
    if (b.beat - a.beat > maxGap) return null;
    const phase = Math.max(0, Math.min(1, (beat - a.beat) / (b.beat - a.beat)));
    points.push({ x: a.x + (b.x - a.x) * phase, y: a.y + (b.y - a.y) * phase });
  }
  return points;
}

function patternGrade(samples: Sample[], action: LevelAction, meter: GameMeter, phases: readonly number[],
  relaxed: boolean, maxGap: number): LevelGrade | null {
  if (samples.length < (relaxed ? 8 : 10)) return null;
  // Compare meters across the same set of phase offsets. A shifted approximation
  // must never beat a clearer performance of a different meter at another offset.
  let targetError = Infinity, otherError = Infinity, precise = false;
  for (const shift of phases) {
    const points = traceAt(samples, action.from + shift, action.at + shift, maxGap);
    if (!points) continue;
    const width = Math.max(...points.map(p => p.x)) - Math.min(...points.map(p => p.x));
    const height = Math.max(...points.map(p => p.y)) - Math.min(...points.map(p => p.y));
    const ends = Math.hypot(points[0].x - points[TRACE_SAMPLES].x, points[0].y - points[TRACE_SAMPLES].y);
    const span = Math.hypot(width, height);
    // 进行曲每小节约一秒，允许胸前的小幅左右摆动和较浅的回弹。
    if (relaxed) {
      if (width < .020 || height < .018 || span < .038 || ends > span * .76) continue;
    } else if (width < .026 || height < .034 || span < .055 || ends > span * .62) continue;
    const normalized = normalize(points);
    // A bar ends with the return downstroke. Reject an abandoned loop or
    // an ellipse even if stretching it to the bounding box resembles a three.
    const finish = normalized[TRACE_SAMPLES];
    const peak = Math.max(...normalized.slice(-1 - TRACE_SAMPLES / meter).map(p => p.y));
    if (peak - finish.y < (relaxed ? .30 : .39) || finish.y > (relaxed ? .63 : .53)) continue;
    const radial = normalized.reduce((sum, p) =>
      sum + Math.abs(Math.hypot(p.x - .5, p.y - .5) - .5), 0) / normalized.length;
    if (radial < .037) continue;
    const ranked = TEMPLATES.map(({ meter, points: target }) => ({
      meter,
      error: normalized.reduce((sum, p, i) => sum + Math.hypot(p.x - target[i].x, p.y - target[i].y), 0) / points.length,
    }));
    const best = Math.min(...ranked.filter(entry => entry.meter === meter).map(entry => entry.error));
    const other = Math.min(...ranked.filter(entry => entry.meter !== meter).map(entry => entry.error));
    if (shift <= .30 || best < (relaxed ? .25 : .20)) targetError = Math.min(targetError, best);
    otherError = Math.min(otherError, other);
    if (relaxed) {
      if (best < .19 && Math.abs(shift) <= .22 && ends <= span * .60 && width >= .028 && height >= .028) precise = true;
    } else if (best < .15 && Math.abs(shift) <= .10 && ends <= span * .52 && width >= .033 && height >= .045) {
      precise = true;
    }
  }
  if (targetError >= .29 || targetError >= otherError * .96) return null;
  return precise ? "standard" : "close";
}

/** Preparatory lift followed by a timed landing. The cutoff closes toward the centre. */
function accentGrade(samples: Sample[], action: LevelAction): LevelGrade | null {
  const point = samples[samples.length - 1];
  if (samples.length < 4 || Math.abs(point.beat - action.at) > JUDGMENT_GRACE_BEATS) return null;
  const prep = samples.filter(sample => sample.beat <= point.beat - 0.10);
  if (prep.length < 2) return null;
  const apex = prep.reduce((higher, sample) => sample.y > higher.y ? sample : higher);
  const before = prep.filter(sample => sample.beat < apex.beat - 0.10);
  if (!before.length) return null;
  const raised = apex.y - Math.min(...before.map(sample => sample.y));
  const landing = apex.y - point.y;
  const closing = action.kind === "cutoff";
  const requiredLanding = closing ? Math.max(.032, raised * .38) : Math.max(.05, raised * .60);
  const inward = apex.x - point.x;
  const precise = raised >= .06 && landing >= requiredLanding && (!closing || inward >= .045);
  const offset = point.beat - action.at;
  // Wait for the landing window while the wrist is still descending.
  if (precise && offset >= -.22) return offset <= .22 ? "standard" : "close";
  // Do not award a partial descent before there is time to finish a precise landing.
  if (offset < 0 || raised < .035 || landing < Math.max(.028, raised * (closing ? .30 : .42))) return null;
  if (closing && inward < .028) return null;
  return "close";
}

function dynamicsMotion(samples: Sample[], sign: number): number | null {
  if (samples.length < 8) return null;
  const mean = (points: Sample[]) => points.reduce((sum, p) => sum + p.y, 0) / points.length;
  const change = mean(samples.slice(-4)) - mean(samples.slice(0, 4));
  // Average across four frames at each end. A wrist lift of about 11% is enough.
  return Math.max(0, (change * sign - 0.018) / 0.125);
}

export interface LevelUpdate {
  action: LevelAction;
  grade: LevelGrade;
}

export class LevelJudgment {
  private readonly history = new Map<string, Sample[]>();
  private lastBeat = -Infinity;
  private readonly resuming = new Set<string>();
  private readonly phases: readonly number[];
  private readonly patternGrace: number;
  private readonly maxGap: number;
  private state: LevelResults = {};
  dynamics: { kind: "crescendo" | "diminuendo"; progress: number } | null = null;

  constructor(private readonly level: ConductingLevel, bpm = 60) {
    // 快板中偶尔漏一两帧，仍保留相邻两侧的动作。最多跨过半拍。
    this.maxGap = level.id === "concert" ? Math.min(.5, Math.max(.40, bpm * 250 / 60000)) : .40;
    const maxShift = bpm * 340 / 60000;
    this.phases = [...PHASES, ...LATE_PHASES.filter(shift => shift <= maxShift)];
    this.patternGrace = this.phases[this.phases.length - 1] + .06;
  }

  reset(completed: LevelResults = {}): void {
    this.state = completed;
    this.lastBeat = -Infinity;
    this.history.clear();
    this.resuming.clear();
    this.dynamics = null;
  }

  private deadline(action: LevelAction) {
    return action.at + (action.kind === "pattern" ? this.patternGrace : JUDGMENT_GRACE_BEATS);
  }

  /** The audio clock freezes on pause. Check continuity on the first new sample of each hand. */
  interrupt(): void {
    for (const id of this.history.keys()) this.resuming.add(id);
    this.dynamics = null;
  }

  update(frame: HandFrame, beat: number): LevelUpdate[] {
    if (!Number.isFinite(beat) || beat <= this.lastBeat) return [];
    if (beat - this.lastBeat > Math.max(.42, this.maxGap) + 1e-8) this.history.clear();
    this.lastBeat = beat;
    this.dynamics = null;
    const results: LevelUpdate[] = [];
    for (const action of this.level.actions) {
      if (this.state[action.id] || beat < action.from - JUDGMENT_GRACE_BEATS || beat > this.deadline(action)) continue;
      const hand = frame[action.hand];
      const samples = this.history.get(action.id) ?? [];
      if (!hand || !Number.isFinite(hand.x) || !Number.isFinite(hand.y)) {
        if (samples.length && beat - samples[samples.length - 1].beat > (this.level.id === "concert" ? this.maxGap : .30)) this.history.delete(action.id);
        continue;
      }
      const point = { x: 1 - hand.x, y: 1 - hand.y, beat };
      const previous = samples[samples.length - 1];
      if (this.resuming.delete(action.id) && previous) {
        // A hand repositioned while paused must not count as a lift, landing or change of dynamics.
        const gap = beat - previous.beat;
        const distance = Math.hypot(point.x - previous.x, point.y - previous.y);
        if (gap > 0.30 || distance > 0.04 + gap * 1.2) samples.length = 0;
      }
      samples.push(point);
      this.history.set(action.id, samples);
      let grade: LevelGrade | null;
      switch (action.kind) {
        case "pattern": {
          const relaxed = this.level.id === "concert";
          grade = beat >= action.at - .12 ? patternGrade(samples, action, this.level.meter, this.phases, relaxed, this.maxGap + 1e-8) : null;
          // 等到最晚的完美轨迹也有机会完成，再锁定普通命中。完美可以直接反馈。
          if (grade === "close" && beat < action.at + (relaxed ? .14 : 0)) grade = null;
          break;
        }
        case "crescendo":
        case "diminuendo": {
          const rising = action.kind === "crescendo";
          const motion = dynamicsMotion(samples, rising ? 1 : -1);
          if (motion !== null) this.dynamics = { kind: action.kind, progress: Math.min(1, motion) };
          // A brief lift in the last beat is an accent, not a four-beat swell.
          const middle = samples.filter(p => p.beat >= action.from + 1 && p.beat <= action.at - 1);
          const complete = beat >= action.at - .26 && motion !== null && samples[0].beat <= action.from + .8 &&
            middle.some(p => {
              const sign = rising ? 1 : -1;
              return (p.y - samples[0].y) * sign > .015 && (point.y - p.y) * sign > .015;
            });
          grade = complete && motion >= .73 ? "standard"
            : complete && beat >= action.at && motion >= .30 ? "close" : null;
          break;
        }
        default:
          grade = accentGrade(samples, action);
          break;
      }
      if (grade) results.push(this.commit(action, grade));
    }
    return results;
  }

  expire(beat: number): LevelUpdate[] {
    const results: LevelUpdate[] = [];
    for (const action of this.level.actions) {
      if (!this.state[action.id] && beat > this.deadline(action)) results.push(this.commit(action, "miss"));
    }
    return results;
  }

  private commit(action: LevelAction, grade: LevelGrade): LevelUpdate {
    this.state = { ...this.state, [action.id]: grade };
    this.history.delete(action.id);
    this.resuming.delete(action.id);
    return { action, grade };
  }
}
