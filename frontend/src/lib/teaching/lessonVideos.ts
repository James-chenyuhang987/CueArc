import { demoTempo, type LessonStep } from "./lessonGuide";
import type { Meter } from "./patterns";

export interface LessonFilm {
  src: string;
  focus: string;
  /** Measured [lesson beat, seconds in the original]. The last marker is the loop boundary. */
  marks: readonly (readonly [number, number])[];
  start: number;
}

const base = "https://organistsonline.org/choir-trainers-toolkit/videos/";
function bar(name: string, focus: string, seconds: number[], first = 0, start = first): LessonFilm {
  return { src: base + name + ".mp4", focus, start, marks: seconds.map((time, i) => [first + i, time]) };
}

// Source is filmed from the choir's side. Mirror only the image in the player.
// Keep the silent lead-in and the conductor's release out of the loop.
const patterns = {
  2: bar("2-4-noupbeat", "二拍", [1.43, 2.06, 2.72, 3.43, 4.12, 4.80, 5.54, 6.15, 6.82]),
  3: bar("3-4-noupbeat", "三拍", [3.23, 3.82, 4.48, 5.30, 5.88, 6.44, 7.27]),
  4: bar("4-4-noupbeat", "四拍", [2.43, 3.07, 3.64, 4.30, 5.03, 5.66, 6.32, 6.96, 7.68, 8.40, 9.03, 9.64, 10.32]),
};
const pickups = {
  3: bar("3-4withupbeat", "三拍弱起", [.94, 1.56, 2.20, 2.90, 3.47], 0, 1),
  4: bar("4-4withupbeat", "四拍弱起", [.76, 1.38, 2.02, 2.73, 3.34, 3.94], 1, 2),
};
// Only a single rebound is shown. The right diagram subdivides it in the one-beat lesson.
const rebound: LessonFilm = {
  src: patterns[3].src, focus: "单次回弹", start: 0,
  marks: [[0, 4.48], [.62, 4.84], [1, 5.30]],
};

export function lessonFilm(id: string, meter: Meter): LessonFilm | null {
  if (id === "posture" || id === "one-beat") return meter === 1 ? rebound : null;
  if (id === "upbeat-start") return meter === 3 || meter === 4 ? pickups[meter] : null;
  if (id === "patterns" && meter !== 1) return patterns[meter];
  if (id === "tempo-change" && (meter === 3 || meter === 4)) return patterns[meter];
  return null;
}

export interface DemoFrame {
  beat: number;
  progress: number;
  playing: boolean;
}

export interface FilmCue { time: number; rate: number }

/** Piecewise timing preserves the teacher's actual landings, including unequal beat intervals. */
export function filmCue(film: LessonFilm, frame: DemoFrame, id: string, meter: Meter, bpm: number,
  step?: LessonStep): FilmCue {
  const { marks, start } = film;
  const end = marks[marks.length - 1][0];
  const { beat, progress, playing } = frame;
  // A step holds on its destination. Never wrap the held last frame to a different pose.
  const position = step && beat <= end ? beat : start + (beat - start) % (end - start);
  let i = 1;
  while (i < marks.length - 1 && marks[i][0] < position) i++;
  const [a, t1] = marks[i - 1], [b, t2] = marks[i];
  const secondsPerBeat = (t2 - t1) / (b - a);
  const time = t1 + (Math.max(a, Math.min(position, b)) - a) * secondsPerBeat;
  const span = step ? step.to - step.from : 1;
  const speed = span / Math.max(.85, span);
  const rate = playing && progress < 1 ? secondsPerBeat * speed * demoTempo(beat, id, meter, bpm, step) / 60 : 0;
  return { time, rate };
}
