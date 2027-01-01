import { studyPosition } from "../teaching/advanced";
import { countInBarsFor } from "../teaching/piece";
import { LessonTimeline } from "../teaching/lessonAudio";
import type { Lesson } from "../teaching/curriculum";
import type { Meter } from "../teaching/patterns";
import type { PreparedPiece } from "../teaching/usePracticePiece";
import { musicEndBeat, type ConductingLevel, type LevelVoice } from "../gestureMusic/levelChart";

export const dimensions = {
  timing: ["落点", "比较棒尖转折和音乐的时间。漏拍计零，多挥会降低总分。"],
  rhythm: ["拍距", "比较相邻两次下挥的间隔与乐谱时值，变拍和渐慢按实际节奏计算。"],
  clarity: ["转折", "观察下点到回弹是否清楚，收棒时可以直接减速停住。"],
  direction: ["走向", "根据两次落点间的横向转角检查向内、向外与回中。"],
  dynamics: ["强弱", "用下点角速度和转角对照目标力度，同时检查变化方向。"],
  preparation: ["预备", "首拍或进入前先向上提腕，再准时下点。"],
  hold: ["停稳", "检查长音和句尾是否稳住棒尖，给下一拍留出提腕时间。"],
  touch: ["触感", "比较连奏和断奏的下行时长，短点用小弧，长弧舒展。"],
} as const;

export type Dimension = keyof typeof dimensions;
export type Weights = Partial<Record<Dimension, number>>;
export interface Target {
  at: number; // 与实际听到的正曲首拍相对，毫秒
  bar: number; // 从 1 开始
  slot: number;
  meter: Meter;
  signature: string;
  cue: string;
  lateral: -1 | 0 | 1;
  power?: number;
  prepare?: boolean;
  hold?: "sustain" | "end";
  touch?: "short" | "long";
  voice?: LevelVoice | "strings";
  syncopated?: boolean;
  dynamics?: "crescendo" | "diminuendo";
}
export interface BatonChart {
  targets: Target[];
  countIn: number;
  duration: number;
  bpm: number;
  weights: Weights;
}

const basic: Weights = { timing: 40, rhythm: 20, clarity: 15, direction: 25 };
const shaping: Weights = { timing: 35, rhythm: 15, dynamics: 40, clarity: 10 };
const phrase: Weights = { timing: 35, rhythm: 15, dynamics: 20, preparation: 15, hold: 15 };

const weightsById: Record<string, Weights> = {
  "one-beat": { timing: 45, rhythm: 30, clarity: 25 },
  "left-hand": { timing: 40, preparation: 30, dynamics: 15, clarity: 15 },
  "left-dynamics": shaping,
  "left-release": { timing: 40, rhythm: 15, hold: 35, clarity: 10 },
  independence: { timing: 30, rhythm: 30, dynamics: 30, clarity: 10 },
  "duet-cue": { timing: 35, preparation: 30, dynamics: 20, rhythm: 15 },
  dynamics: shaping, ensemble: phrase, finale: phrase,
  "upbeat-start": { timing: 40, preparation: 30, rhythm: 15, clarity: 15 },
  "tempo-change": { timing: 40, rhythm: 40, clarity: 20 },
  articulation: { timing: 35, rhythm: 15, touch: 35, clarity: 15 },
  "advanced-offbeat": { timing: 55, rhythm: 25, clarity: 20 },
  "advanced-fermata": { timing: 35, hold: 35, preparation: 20, clarity: 10 },
  "exam-waltz": { timing: 35, rhythm: 20, direction: 20, dynamics: 25 },
  "exam-lyric": { timing: 30, preparation: 15, direction: 15, dynamics: 25, clarity: 15 },
  "exam-beethoven-7": { timing: 35, rhythm: 25, direction: 25, dynamics: 15 },
};

function beat(at: number, bar: number, slot: number, meter: Meter): Target {
  const names = { 1: ["重音下点"], 2: ["下点向外", "轻点回中"], 3: ["下点", "向外带", "提腕回中"],
    4: ["下点", "向内收", "向外带", "提腕回中"] };
  return { at, bar, slot, meter, signature: meter === 1 ? "3/4 · 一挥" : meter + "/4",
    lateral: slot === 1 ? 0 : slot === meter - 1 && meter > 2 || meter === 2 ? 1 : -1, cue: names[meter][slot-1] };
}

function shape(target: Target, progress: number, rising: boolean) {
  target.power = .22 + .56 * (rising ? progress : 1 - progress);
  target.cue = rising ? "逐拍渐强" : "逐拍渐弱";
  target.dynamics = rising ? "crescendo" : "diminuendo";
}

function decorate(t: Target, id: string) {
  const even = t.bar % 2 === 0;
  const first = t.slot === 1, last = t.slot === t.meter;
  const entry = first && even;
  const progress = (t.slot - 1) / Math.max(1, t.meter - 1);
  switch (id) {
    case "left-hand":
    case "upbeat-start":
      t.prepare = first;
      if (first) t.cue = "提腕后落棒";
      if (id === "left-hand") t.power = first ? .72 : .36;
      break;
    case "left-release":
      if (even && last) { t.hold = "end"; t.cue = "收棒停稳"; }
      break;
    case "left-dynamics": shape(t, progress, !even); break;
    case "independence": t.power = even ? .76 : .24; t.cue = even ? "大幅强奏" : "小幅轻奏"; break;
    case "duet-cue":
    case "ensemble":
    case "finale":
      if (id === "duet-cue") t.power = entry ? .8 : .38;
      else {
        shape(t, progress, !even);
        if (even && last) { t.hold = "end"; t.cue = "收棒停稳"; }
      }
      if (entry) { t.voice = "strings"; t.cue = "弦乐进入"; t.prepare = true; }
      break;
    case "dynamics":
      shape(t, ((even ? t.meter : 0) + t.slot - 1) / (2 * t.meter - 1), (t.bar - 1) % 4 < 2);
      break;
    case "articulation": t.touch = even ? "short" : "long"; t.cue = even ? "断奏短点" : "连奏长弧"; break;
    case "tempo-change": t.cue = (t.bar - 1) % 4 < 2 ? "逐拍渐慢" : "逐拍渐快"; break;
  }
}

export function lessonChart(lesson: Lesson, meter: Meter, bpm: number): BatonChart {
  const { study, id } = lesson;
  const { seconds } = new LessonTimeline(id, meter, bpm, lesson.music.bars, study);
  const targets: Target[] = [];
  for (let i = 0; i < seconds.length - 1; i++) {
    const at = seconds[i] * 1000;
    if (!study) {
      const t = beat(at, 1 + Math.floor(i / meter), 1 + i % meter, meter);
      decorate(t, id);
      targets.push(t);
      continue;
    }
    const p = studyPosition(study, i / study.division);
    const pickup = study.kind === "offbeat" && p.t === 9;
    if (study.kind === "offbeat" && p.t === 8 || !p.accent && !pickup) continue;
    const t = beat(at, p.absoluteBar + 1, p.group + 1, p.meter);
    t.signature = p.bar.signature;
    if (pickup) { t.cue = "后半拍点入"; t.voice = "strings"; t.syncopated = true; }
    else if (p.holding) { t.cue = "延长停稳"; t.hold = "sustain"; }
    else if (study.kind === "fermata" && p.t === 12) { t.prepare = true; t.cue = "再起"; }
    else if (!["offbeat","fermata"].includes(study.kind)) t.cue = p.size + " 音一挥";
    targets.push(t);
  }
  const weights = weightsById[id] ?? (study ? { timing: 45, rhythm: 35, direction: 20 } : basic);
  return { targets, countIn: meter * countInBarsFor(meter), duration: seconds[seconds.length-1] * 1000, weights, bpm };
}

export function examChart(id: string, piece: PreparedPiece): BatonChart {
  const { bpm, bars, loudnessPerBar } = piece;
  const meter = piece.meter as Meter, period = 60000 / bpm;
  const weights = weightsById[id] ?? basic;
  const targets = Array.from({ length: meter * bars }, (_, i) => {
    const bar = Math.floor(i / meter);
    const t = beat(i * period, bar + 1, i % meter + 1, meter);
    if (weights.dynamics) t.power = loudnessPerBar[bar];
    if (weights.preparation && t.slot === 1) t.prepare = true;
    return t;
  });
  return { targets, bpm, countIn: meter * piece.countInBars, duration: period * meter * bars, weights };
}

export function levelChart(level: ConductingLevel, bpm: number): BatonChart {
  const period = 60000 / bpm, meter = level.meter, length = musicEndBeat(level);
  const targets = Array.from({ length }, (_, i) => {
    const t = beat(period * i, 1 + Math.floor(i / meter), i % meter + 1, meter);
    if (level.recording) t.signature = "6/8";
    for (const a of level.actions) {
      if (a.kind === "entrance" && i === a.at) {
        t.voice = a.voice; t.prepare = true; t.power = .72; t.cue = a.title;
      }
      if ((a.kind === "crescendo" || a.kind === "diminuendo") && i >= a.from && i < a.at) {
        shape(t, (i - a.from) / (a.at - a.from - 1), a.kind === "crescendo");
      }
      if (a.kind === "cutoff" && i === a.at - 1) { t.hold = "end"; t.cue = "收棒停稳"; }
    }
    return t;
  });
  return { targets, bpm, countIn: meter, duration: level.totalBeats * period, weights: level.id === "patterns" ? basic :
    { timing: 35, rhythm: 15, direction: 15, dynamics: 15, preparation: 10, hold: 10 } };
}

export function targetEnd(chart: BatonChart, i: number) {
  return chart.targets[i+1]?.at ?? chart.duration;
}

/** 停稳的结束点同时决定收音、提腕示范、文字提示和计分窗口。末尾保持到曲终。 */
export function holdEnd(chart: BatonChart, i: number) {
  const t = chart.targets[i], end = targetEnd(chart,i);
  if (!t.hold) return t.at;
  if (!chart.targets[i+1]) return end;
  return t.hold === "sustain" ? Math.max(t.at,end - 60000 / chart.bpm) : t.at + .61 * (end - t.at);
}

export function targetIndex(chart: BatonChart, ms: number) {
  let i = 0;
  while (i + 1 < chart.targets.length && chart.targets[i + 1].at <= ms) i++;
  return i;
}
