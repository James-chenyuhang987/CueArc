import { practiceInput } from "../practiceAudio";
import type { Lesson } from "./curriculum";
import { studyLength, studyPosition, type Study } from "./advanced";
import { demoTempo } from "./lessonGuide";
import { beatIndexAt, outputLatency, type BeatGrid } from "./metronome";
import type { Meter } from "./patterns";
import type { Recording } from "./recorder";

// 每小节一个和弦。左手控制的弦乐独立于钢琴，预备拍不抢先奏出弦乐。
const chords = [[47, 54, 59, 62, 66], [43, 50, 59, 62, 67], [50, 57, 62, 66, 69], [45, 52, 61, 64, 69]];
const melody = [[3, 2, 4, 3], [2, 3, 4, 3], [4, 3, 2, 3], [3, 2, 1, 2]];

function key(ctx: AudioContext, at: number, midi: number, volume: number, length: number) {
  for (const [harmonic, amount] of [[1, 1], [2, .23], [3, .08]]) {
    const osc = ctx.createOscillator(), envelope = ctx.createGain();
    osc.frequency.value = 440 * 2 ** ((midi - 69) / 12) * harmonic;
    const gain = envelope.gain;
    gain.setValueAtTime(0, at);
    gain.linearRampToValueAtTime(volume * amount, at + .008);
    gain.exponentialRampToValueAtTime(volume * amount * .38, at + length * .58);
    gain.exponentialRampToValueAtTime(.0001, at + length);
    osc.connect(envelope).connect(practiceInput(ctx));
    osc.start(at);
    osc.stop(at + length + .02);
  }
}

/** 设置页试听与课程示范使用相同的钢琴音色和输出路径。 */
export function playVolumeSample(ctx: AudioContext) {
  const start = ctx.currentTime + .03;
  [60, 64, 67, 72].forEach((note, i) => key(ctx, start + i * .32, note, .14, i === 3 ? .7 : .43));
}

export function pianoBeat(ctx: AudioContext, at: number, lesson: Lesson, meter: Meter,
  beat: number, seconds: number, lastBar = false, power?: number) {
  const gain = power == null ? 1 : .48 + power;
  const bar = Math.floor(beat / meter);
  const pos = beat % meter;
  const chord = chords[lastBar ? 2 : bar % 4];
  if (meter === 1) {
    // 一拍指挥快速三拍。即使 BPM 变化，小节的三个内拍也保留。
    key(ctx, at, chord[0], .14, seconds * .56);
    for (const n of [1, 2]) for (const tone of [2, 3])
      key(ctx, at + seconds * n / 3, chord[tone], .058, seconds * .31);
    return;
  }
  const detached = lesson.id === "articulation" && bar % 2 === 1;
  const duration = seconds * (detached ? .3 : lesson.id === "articulation" ? 1.35 : .95);
  const variation = lesson.id === "finale" ? Math.floor(bar / 4) % 4 : 0;
  const voice = melody[bar % 4][variation === 1 ? 3 - pos : pos];
  if (pos === 0 || pos === 2 && meter === 4) {
    key(ctx, at, chord[0], (pos === 0 ? .15 : .088) * gain, duration);
  } else {
    key(ctx, at, chord[1], .056 * gain, duration);
  }
  key(ctx, at, chord[lastBar && pos === meter - 1 ? 2 : voice], (pos === 0 ? .119 : .079) * gain, duration);
  if (variation >= 2 && !lastBar) {
    key(ctx, at + seconds / 2, chord[variation === 2 ? 2 : 3], .045, seconds * .48);
  }
  if (meter === 3 && pos !== 0) key(ctx, at, chord[2], .035, duration * .8);
}

/** Same eighth-note grid for listening and performing. Only group starts
 * carry a bass note. For two hands, leave the upbeat and the fermata clear
 * for the separately controlled string part. */
export function studyPulse(ctx: AudioContext, at: number, study: Study, pulse: number, seconds: number) {
  const pos = studyPosition(study, pulse / study.division);
  const { absoluteBar, accent, group, spot, size, start, holding, breath } = pos;
  const duet = study.kind === "offbeat" || study.kind === "fermata";
  if (breath || (duet && !accent)) return;
  const chord = chords[absoluteBar % 4];
  const tone = melody[absoluteBar % 4][group];
  if (accent) {
    const length = seconds * (holding ? 1.5 : size * .86);
    key(ctx, at, chord[group === 0 ? 0 : 1], group === 0 ? .155 : .109, length);
    key(ctx, at, chord[tone], group === 0 ? .122 : .095, duet ? length : seconds * .98);
  } else {
    // A quieter arpeggio keeps the subdivision audible across a meter change.
    const fill = spot - start === 1 ? (tone === 2 ? 3 : 2) : (tone === 4 ? 3 : 4);
    key(ctx, at, chord[fill], .052, seconds * .81);
  }
}

// 渐慢课按每拍的中点速度排音。显示与评分用同一张表，避免按匀速给渐慢扣分。
export class LessonTimeline {
  readonly seconds = [0];
  constructor(readonly id: string, readonly meter: Meter, readonly bpm: number, bars: number, study?: Study) {
    if (study) {
      const count = studyLength(study, bars) * study.division;
      for (let i = 1; i <= count; i++) this.seconds.push(i * 60 / (bpm * study.division));
      return;
    }
    for (let i = 0; i < meter * bars; ++i) {
      this.seconds.push(this.seconds[i] + 60 / demoTempo(i + .5, id, meter, bpm));
    }
  }
  beatAt(grid: BeatGrid, t: number) {
    if (this.id !== "tempo-change" || t < grid.originPerf) return beatIndexAt(grid, t);
    const seconds = (t - grid.originPerf) / 1000;
    const end = this.seconds.length - 1;
    const next = this.seconds.findIndex(s => s > seconds);
    if (next === -1) return end + (seconds - this.seconds[end]) * this.bpm / 60;
    const prev = this.seconds[next - 1];
    return next - 1 + (seconds - prev) / (this.seconds[next] - prev);
  }
  normalize(rec: Recording): Recording {
    if (this.id !== "tempo-change") return rec;
    const time = (t: number) => rec.grid.originPerf + this.beatAt(rec.grid, t) * 60000 / this.bpm;
    return { ...rec, endedAt: time(rec.endedAt), frames: rec.frames.map(f => ({
      ...f, t: time(f.t), ictusAt: f.ictusAt === null ? null : time(f.ictusAt),
    })) };
  }
}

/** 可调速、可独立控制弦乐的课堂伴奏。后台没有准备好练习曲时仍然可用。 */
export class LessonPlayer {
  readonly context = new AudioContext();
  readonly timeline: LessonTimeline;
  private timer?: ReturnType<typeof setInterval>;
  constructor(private lesson: Lesson, private meter: Meter, private bpm: number, private powers?: (number | undefined)[]) {
    this.timeline = new LessonTimeline(lesson.id, meter, bpm, lesson.music.bars, lesson.study);
  }
  async start(countInBars: number): Promise<BeatGrid> {
    const ctx = this.context;
    if (ctx.state === "suspended") await ctx.resume();
    if (ctx.state === "closed") throw new DOMException("已停止", "AbortError");
    const beatLength = 60 / this.bpm;
    let n = -countInBars * this.meter;
    const offset = .13 - n * beatLength;
    const start = ctx.currentTime + offset;
    const originPerf = performance.now() + (offset + outputLatency(ctx)) * 1000;
    const times = this.timeline.seconds;
    const schedule = () => {
      while (n < times.length - 1) {
        const at = start + (n < 0 ? n * beatLength : times[n]);
        if (at > ctx.currentTime + .3) return;
        if (at >= ctx.currentTime - .03) {
          if (n < 0) {
            key(ctx, at, n % this.meter === 0 ? 86 : 81, .1, .09);
            if (n === -1 && this.lesson.music.pickup) key(ctx, at, 69, .11, beatLength);
          } else if (this.lesson.study) {
            studyPulse(ctx, at, this.lesson.study, n, times[n + 1] - times[n]);
          } else pianoBeat(ctx, at, this.lesson, this.meter, n, times[n + 1] - times[n], n >= times.length - 1 - this.meter, this.powers?.[n]);
        }
        n++;
      }
    };
    schedule();
    this.timer = setInterval(schedule, 60);
    return { originPerf, bpm: this.bpm, meter: this.meter };
  }
  stop() {
    clearInterval(this.timer);
    if (this.context.state !== "closed") void this.context.close().catch(() => {});
  }
}
