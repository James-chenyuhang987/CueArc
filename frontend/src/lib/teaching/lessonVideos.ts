import { demoTempo, type LessonStep } from "./lessonGuide";
import { assetUrl } from "../site";
import type { Meter } from "./patterns";

export interface LessonFilm {
  src: string;
  focus: string;
  /** This clip is generated locally and does not represent a live recording. */
  generated?: boolean;
  /** Use the hand animation until the selected excerpt can loop without stalling. */
  bufferLoop?: boolean;
  /** [Lesson beat, seconds in the original]. The last marker is the loop boundary. */
  marks: readonly (readonly [number, number])[];
  /** For a steady take, the first bar's actual stop frames for isolated steps. */
  strokeMarks?: readonly number[];
  start: number;
}

const base = "https://organistsonline.org/choir-trainers-toolkit/videos/";
function bar(name: string, focus: string, seconds: number[], first = 0, start = first): LessonFilm {
  return { src: base + name + ".mp4", focus, start, marks: seconds.map((time, i) => [first + i, time]) };
}

// Source is filmed from the choir's side. Mirror only the image in the player.
// Keep the silent lead-in and the conductor's release out of the loop.
const patterns = {
  2: { ...bar("2-4-noupbeat", "二拍", [1.46, 2.07, 2.76, 3.42, 4.12, 4.76, 5.52, 6.15, 6.84, 7.48, 8.15, 8.78, 9.46]), bufferLoop: true },
  // The return stroke is naturally longer than the two light strokes. Forcing
  // each one onto a click made the film rush three times per loop. Play three
  // consecutive bars (180 frames at 30 fps), cutting on matching hand poses.
  3: {
    ...bar("3-4-noupbeat", "三拍", Array.from({ length: 10 }, (_, i) => (157 + i * 20) / 30)),
    strokeMarks: [5.30, 5.87, 6.50, 7.27],
    bufferLoop: true,
  },
  4: bar("4-4-noupbeat", "四拍", [2.43, 3.07, 3.64, 4.30, 5.03, 5.66, 6.32, 6.96, 7.68, 8.40, 9.03, 9.64, 10.32]),
};
const pickups = {
  3: bar("3-4withupbeat", "三拍弱起", [.94, 1.56, 2.20, 2.90, 3.47], 0, 1),
  4: bar("4-4withupbeat", "四拍弱起", [.76, 1.38, 2.02, 2.73, 3.34, 3.94], 1, 2),
};
// A compact, batonless one-beat demonstration generated for the lesson.
// Each marker is one large downstroke. The short rebound between markers is
// kept in the clip so the learner can see the complete up/down gesture.
const oneBeat: LessonFilm = {
  src: assetUrl("assets/lesson-media/one-beat-generated.mp4"),
  focus: "一拍 · 一次落手",
  marks: [[0, 0], [1, 1], [2, 2], [3, 3], [4, 4], [5, 5], [6, 6]],
  // Each bar was rendered as exactly 60 frames at 60 fps. Keep a fixed
  // playback rate even if the browser reports a slightly late frame.
  strokeMarks: [0, 1],
  start: 0,
  generated: true,
};
// 取原片中横向往返较大的三个完整小节，首末落点接近。保留原片的每一帧和自然手型。
const wideDuple: LessonFilm = {
  ...patterns[2], marks: patterns[2].marks.slice(4, 11).map(([, time], i) => [i, time]),
};
// 只有与动作、拍号都匹配的影片才放在课堂。其余课程用同步图解。
export function lessonFilm(id: string, meter: Meter, wide = false): LessonFilm | null {
  if (id === "one-beat" && meter === 1) return oneBeat;
  if (id === "two-beat" && meter === 2) return wide ? wideDuple : patterns[2];
  if (id === "three-beat" && meter === 3) return patterns[3];
  if (id === "upbeat-start") return meter === 3 || meter === 4 ? pickups[meter] : null;
  if (id === "patterns" && meter !== 1) return patterns[meter];
  if (id === "tempo-change" && (meter === 3 || meter === 4)) return patterns[meter];
  return null;
}

export interface DemoFrame {
  beat: number;
  progress: number;
  playing: boolean;
  revision?: number;
}

export interface FilmCue { time: number; rate: number; loop: number; revision: number; steady?: boolean }

/** A pair of buffered end points does not imply that the intervening
 * frames are available. Require one continuous range for the whole loop. */
export function filmBuffered(film: LessonFilm, ranges: TimeRanges, lead = 0) {
  for (let i = 0; i < ranges.length; i++) {
    if (ranges.start(i) <= film.marks[0][1] - lead && ranges.end(i) >= film.marks[film.marks.length - 1][1]) return true;
  }
  return false;
}

/** Map the lesson clock to the recording without seeking at individual beats. */
export function filmCue(film: LessonFilm, frame: DemoFrame, id: string, meter: Meter, bpm: number,
  step?: LessonStep): FilmCue {
  const { start, marks, strokeMarks } = film;
  const end = marks[marks.length - 1][0];
  const { beat, progress, playing } = frame;
  // A step holds on its destination. Never wrap the held last frame to a different pose.
  const length = end - start;
  let loop = step && beat < start ? 0 : Math.floor((beat - start) / length);
  if (step && beat === step.to && step.from < beat && beat === start + loop * length) loop--;
  const position = beat - loop * length;
  const span = step ? step.to - step.from : 1;
  const speed = span / Math.max(.85, span);
  const tempo = playing && progress < 1 ? speed * demoTempo(beat, id, meter, bpm, step) / 60 : 0;
  if (strokeMarks) {
    // Always use the slope of the selected stroke, including its first frame.
    if (step && span <= 1 && step.from >= 0 && step.to < strokeMarks.length) {
      const i = Math.min(Math.floor(step.from), strokeMarks.length - 2);
      const seconds = strokeMarks[i + 1] - strokeMarks[i];
      return { time: strokeMarks[i] + (position - i) * seconds, rate: seconds * tempo,
        loop, revision: frame.revision ?? 0, steady: true };
    }
    const first = marks[0][1];
    const secondsPerBeat = (marks[marks.length - 1][1] - first) / length;
    return { time: first + (position - start) * secondsPerBeat, rate: secondsPerBeat * tempo,
      loop, revision: frame.revision ?? 0, steady: true };
  }
  let i = 1;
  while (i < marks.length - 1 && marks[i][0] < position) i++;
  const [a, t1] = marks[i - 1], [b, t2] = marks[i];
  const spanBeats = b - a;
  const phase = Math.max(0, Math.min(1, (position - a) / spanBeats));
  const slope = (t2 - t1) / spanBeats;
  const tangent = (index: number) => {
    if (index === 0 || index === marks.length - 1) return slope;
    const [prevBeat, prevTime] = marks[index - 1];
    const [beatAt, timeAt] = marks[index];
    const [nextBeat, nextTime] = marks[index + 1];
    const before = (timeAt - prevTime) / (beatAt - prevBeat);
    const after = (nextTime - timeAt) / (nextBeat - beatAt);
    return 2 / (1 / before + 1 / after);
  };
  const before = tangent(i - 1);
  const after = tangent(i);
  const u = 1 - phase;
  const time = phase === 1 ? t2 : t1 + (t2 - t1) * phase * phase * (3 - 2 * phase) +
    spanBeats * phase * u * (u * before - phase * after);
  const velocity = slope * 6 * phase * u + before * u * (1 - 3 * phase) + after * phase * (3 * phase - 2);
  const rate = velocity * tempo;
  return { time, rate, loop, revision: frame.revision ?? 0 };
}

const SYNC_DEADBAND = .030;
const SEEK_DRIFT = .38;
const MAX_RATE_TRIM = .08;

/** A decoded first frame can take over at a wrap. Don't switch players to
 * correct routine drift or if the next frame belongs to an earlier step. */
export function canSwapFilm(cue: FilmCue, previous: FilmCue | null, standbyTime: number) {
  if (!previous || !cue.rate || Math.abs(cue.time - standbyTime) > .070) return false;
  return cue.loop !== previous.loop || cue.revision !== previous.revision || cue.time < previous.time - .025;
}

/** Small drift is corrected over several frames, without disrupting video decoding. */
export function filmPlayback(cue: FilmCue, previous: FilmCue | null, currentTime: number, seekAllowed: boolean) {
  const drift = cue.time - currentTime;
  const newSection = !previous || previous.revision !== cue.revision || previous.loop !== cue.loop ||
    cue.time < previous.time - .025;
  const seek = Math.abs(drift) > SYNC_DEADBAND &&
    (newSection || cue.rate === 0 || (seekAllowed && Math.abs(drift) > SEEK_DRIFT));
  // Let the decoder run at the chosen tempo between boundaries. Minor drift
  // disappears on the next handoff, without constantly changing playbackRate.
  if (cue.steady) return { seek, rate: cue.rate };
  const correction = Math.abs(drift) <= SYNC_DEADBAND ? 0
    : Math.min(MAX_RATE_TRIM, Math.max(-MAX_RATE_TRIM, drift * .55));
  return { seek, rate: cue.rate * (seek ? 1 : 1 + correction) };
}
