import type { RecognitionRegion } from "../camera/recognitionRegion";
import { assetUrl } from "../site";

export type GameMeter = 2 | 3 | 4;
export type LevelMode = "patterns" | "rehearsal" | "concert";
export type LevelActionKind = "pattern" | "entrance" | "crescendo" | "diminuendo" | "cutoff";
export type LevelVoice = "woodwind" | "brass";

export interface LevelAction {
  id: string;
  kind: LevelActionKind;
  from: number;
  at: number;
  hand: "left" | "right";
  region: RecognitionRegion;
  voice?: LevelVoice;
  title: string;
  hint: string;
}

export interface ConductingLevel {
  id: LevelMode;
  meter: GameMeter;
  signature: string;
  title: string;
  totalBeats: number;
  actions: readonly LevelAction[];
  recording?: { url: string; offset: number; bpm: number };
}

export const LEVELS: ReadonlyArray<{ id: LevelMode; title: string; description: string; bpm: number }> = [
  { id: "patterns", title: "拍型练习", description: "跟着拍点，挥完整小节。", bpm: 76 },
  { id: "rehearsal", title: "乐团排练", description: "带声部进入、控制力度、收拍。", bpm: 84 },
  { id: "concert", title: "曲目挑战", description: "跟苏萨进行曲的真实录音打拍。", bpm: 119 },
];

export const HAND_LABEL = { left: "左手", right: "右手" } as const;
const patternNames = { 2: "二拍", 3: "三拍", 4: "四拍" };

function bars(meter: GameMeter, count: number): LevelAction[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `bar-${index + 1}`,
    kind: "pattern",
    from: index * meter,
    at: (index + 1) * meter,
    hand: "right",
    region: "full",
    title: patternNames[meter],
    hint: meter === 2 ? "右手向右摆、向左回，经过中央时轻点一拍。" : "跟着编号挥拍，回到第 1 拍完成一圈。",
  }));
}

const REHEARSAL_ACTIONS: readonly LevelAction[] = [
  ...bars(4, 2),
  { id: "woodwind", kind: "entrance", from: 9, at: 10, hand: "left", region: "left",
    voice: "woodwind", title: "木管进入", hint: "左手抬起预备，在左半屏落拍。" },
  { id: "brass", kind: "entrance", from: 13, at: 14, hand: "left", region: "right",
    voice: "brass", title: "铜管进入", hint: "左手抬起预备，在右半屏落拍。" },
  { id: "crescendo", kind: "crescendo", from: 16, at: 20, hand: "left", region: "full",
    title: "渐强", hint: "左手在胸前慢慢上移，让声音逐拍变强。" },
  { id: "diminuendo", kind: "diminuendo", from: 20.5, at: 24, hand: "left", region: "full",
    title: "渐弱", hint: "左手缓缓下压，让声音逐拍变轻。" },
  { id: "cutoff", kind: "cutoff", from: 27, at: 28, hand: "right", region: "full",
    title: "全团收拍", hint: "右手先提起预备，再向内收回，清楚止住。" },
];

export function createLevel(mode: LevelMode, meter: GameMeter): ConductingLevel {
  if (mode === "patterns") {
    return { id: mode, meter, signature: `${meter}/4`, title: "拍型练习",
      totalBeats: meter * 4 + 0.55, actions: bars(meter, 4) };
  }
  if (mode === "concert") {
    return { id: mode, meter: 2, signature: "6/8 · 每小节两大拍", title: "华盛顿邮报进行曲",
      // The phrase begins at 6.61 s. Its large beats are ~.50 s apart for this excerpt.
      recording: { url: assetUrl("repertoire/sousa-washington-post.mp3"), offset: 6.61, bpm: 119 },
      totalBeats: 16.55, actions: bars(2, 8) };
  }
  return { id: mode, meter: 4, signature: "4/4", title: "乐团排练",
    totalBeats: 28.65, actions: REHEARSAL_ACTIONS };
}

export const JUDGMENT_GRACE_BEATS = 0.36;
export const LEVEL_MAX_FRAME_AGE_MS = 120;

/** The scoring window extends beyond the last written beat, without adding another bar. */
export function musicEndBeat(level: ConductingLevel): number {
  return level.actions[level.actions.length - 1].at;
}

export function levelBarAt(level: ConductingLevel, beat: number): number {
  return Math.min(Math.ceil(musicEndBeat(level) / level.meter), Math.max(1, Math.floor(beat / level.meter) + 1));
}

export function levelActionAt(level: ConductingLevel, beat: number): LevelAction {
  const actions = level.actions;
  for (let i = 0; i < actions.length - 1; i++) {
    const action = actions[i];
    if (beat < actions[i + 1].from && beat <= action.at + JUDGMENT_GRACE_BEATS) return action;
  }
  return actions[actions.length - 1];
}

/** Some cameras provide no capture timestamp, or a placeholder outside the performance clock. */
export function cameraFrameTime(received: number, captured?: number): number {
  return captured !== undefined && captured > 0 && captured <= received ? captured : received;
}

/** Camera, animation and music use the same beat coordinates, including count-in. */
export function levelBeatAt(
  renderedSeconds: number, secondsPerBeat: number, latencyMs: number, frameAgeMs = 0,
): number {
  const frameAge = Math.min(LEVEL_MAX_FRAME_AGE_MS, Math.max(0, frameAgeMs));
  return (renderedSeconds - (latencyMs + frameAge) / 1000) / secondsPerBeat;
}
