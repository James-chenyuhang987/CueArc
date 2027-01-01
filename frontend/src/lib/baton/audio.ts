import { LevelAudio } from "../gestureMusic/levelAudio";
import type { ConductingLevel } from "../gestureMusic/levelChart";
import type { Lesson } from "../teaching/curriculum";
import type { Meter } from "../teaching/patterns";
import type { PreparedPiece } from "../teaching/usePracticePiece";
import { ExpressionVoice } from "../teaching/expressionVoice";
import { getLatencyMs } from "../teaching/latency";
import { LessonPlayer } from "../teaching/lessonAudio";
import { PiecePlayer } from "../teaching/piecePlayer";
import { targetEnd, type BatonChart } from "./chart";

export type Accompaniment =
  | { level: ConductingLevel }
  | { lesson: Lesson; meter: Meter }
  | { piece: PreparedPiece };

/** 仅音频时钟推进曲谱。暂停不前进，传感器事件使用自身时间倒推实际落棒时刻。 */
export class BatonAudio {
  private player?: PiecePlayer | LessonPlayer;
  private level?: LevelAudio;
  private voice?: ExpressionVoice;
  private controller = new AbortController();
  private latency = getLatencyMs("baton");
  private origin = 0;
  private sounding = -Infinity;
  private volume = 0;

  constructor(private chart: BatonChart, private source: Accompaniment) {}

  async start() {
    const { bpm, targets } = this.chart;
    const { signal } = this.controller;
    const source = this.source;
    if ("level" in source) {
      const level = this.level = new LevelAudio();
      const buffer = await level.prepare(source.level);
      signal.throwIfAborted();
      level.start(source.level, bpm, buffer);
      return;
    }
    let grid;
    if ("piece" in source) {
      const { audioUrl, meter, gridOffsetSec } = source.piece;
      const player = this.player = new PiecePlayer();
      grid = await player.start(audioUrl, { meter, bpm, gridOffsetSec, signal });
    } else {
      const player = this.player = new LessonPlayer(source.lesson, source.meter, bpm,
        targets.map(t => t.power));
      grid = await player.start(this.chart.countIn / source.meter);
    }
    signal.throwIfAborted();
    const ctx = this.player.context!;
    this.origin = ctx.currentTime * 1000 + grid.originPerf - performance.now() + this.latency;
    if (targets.some(t => t.voice === "strings" || t.hold === "sustain")) this.voice = new ExpressionVoice(ctx);
  }

  get context() { return this.player?.context ?? this.level?.recordingContext; }
  time(t = performance.now()) {
    const heard = this.level ? this.level.beat(this.latency) * 60000 / this.chart.bpm
      : (this.context?.currentTime ?? 0) * 1000 - this.origin;
    return heard - Math.max(0, performance.now()-t);
  }

  hit(i: number, power: number) {
    const t = this.chart.targets[i];
    if (t.voice === "strings" || t.hold === "sustain") {
      const period = 60000 / this.chart.bpm;
      this.sounding = t.hold === "sustain" ? targetEnd(this.chart,i) - period :
        this.chart.targets[i + (t.syncopated ? 2 : t.meter - 1)]?.at ?? this.chart.duration;
      this.volume = .26 + .6 * power;
      this.voice?.play(Math.floor((t.bar - 1) / 2), this.volume);
    } else if (t.voice) this.level?.enter(t.voice);
    if (t.dynamics) this.level?.dynamics(t.dynamics, t.dynamics === "crescendo" ? power : 1 - power);
    if (t.hold === "end") this.level?.release();
    if (t.power != null) this.volume = .25 + power * .65;
  }

  tick(ms: number) {
    this.voice?.level(ms < this.sounding ? this.volume : 0);
  }
  async pause() {
    if (this.context?.state === "running") await this.context.suspend();
  }
  async resume() {
    if (this.context?.state === "suspended") await this.context.resume();
  }
  close() {
    this.controller.abort();
    this.voice?.stop();
    this.voice = undefined;
    this.level?.close();
    this.player?.stop();
  }
}
