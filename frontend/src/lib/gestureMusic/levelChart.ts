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
  { id: "rehearsal", title: "乐团排练", description: "练习起拍、力度和收拍，可选单手。", bpm: 84 },
  { id: "concert", title: "曲目挑战", description: "32 小节进行曲，双手配合。", bpm: 119 },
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
    title: patternNames[meter],
    hint: meter === 2 ? "向右带，向左回，每拍轻轻回弹。"
      : meter === 4 ? "下、内、外、上，每拍轻轻回弹。" : "按编号轻落、回弹，回到第 1 拍。",
  }));
}

function entrance(id: string, title: string, at: number, voice?: LevelVoice, hand: LevelAction["hand"] = "left"): LevelAction {
  return { id, title, voice, kind: "entrance", hand, from: at - (hand === "left" ? 4 : 1), at,
    hint: hand === "left" ? "两拍慢提，两拍缓落。" : "前一拍轻提手腕，在下一小节第 1 拍原位落下。" };
}

function dynamics(kind: "crescendo" | "diminuendo", from: number, hand: LevelAction["hand"] = "left"): LevelAction {
  const rising = kind === "crescendo";
  const duration = hand === "left" ? 8 : 4;
  return { id: kind, title: rising ? "渐强" : "渐弱", kind, hand, from, at: from + duration,
    hint: rising ? `用 ${duration} 拍从胸前缓缓托起。` : `用 ${duration} 拍缓缓下压。` };
}

function cutoff(at: number): LevelAction {
  return { id: "cutoff", kind: "cutoff", from: at - 1, at, hand: "right",
    title: "全团收拍", hint: "最后一拍轻提，向内一收，在小节结束时停住。" };
}

function rehearsalActions(rightOnly: boolean): LevelAction[] {
  const hand = rightOnly ? "right" : "left";
  return [
    ...bars(4, 2),
    entrance("woodwind", "木管进入", 12, "woodwind", hand),
    entrance("brass", "铜管进入", 16, "brass", hand),
    dynamics("crescendo", rightOnly ? 20 : 16, hand), dynamics("diminuendo", 24, hand), cutoff(32),
  ];
}

// The last bar replaces the usual downbeat return with a cutoff. Earlier
// left-hand cues overlap the pulse and are graded independently of it.
const CONCERT_ACTIONS = [
  ...bars(2, 31),
  entrance("entry", "提示进入", 16), dynamics("crescendo", 20),
  dynamics("diminuendo", 32), entrance("return", "再进入", 48), cutoff(64),
].sort((a, b) => a.at - b.at);

export function createLevel(mode: LevelMode, meter: GameMeter, rightOnly = false): ConductingLevel {
  if (mode === "patterns") {
    return { id: mode, meter, signature: `${meter}/4`, title: "拍型练习",
      totalBeats: meter * 4 + 0.55, actions: bars(meter, 4) };
  }
  if (mode === "concert") {
    return { id: mode, meter: 2, signature: "6/8 · 每小节两大拍", title: "华盛顿邮报进行曲",
      recording: { url: assetUrl("repertoire/sousa-washington-post.mp3"), offset: 6.65, bpm: 119 },
      totalBeats: 64.65, actions: CONCERT_ACTIONS };
  }
  return { id: mode, meter: 4, signature: "4/4", title: "乐团排练", totalBeats: 32.65,
    actions: rehearsalActions(rightOnly) };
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
  // The right-hand cutoff can overlap the final two beats of a left-hand diminuendo.
  const final = level.actions[level.actions.length - 1];
  if (final.kind === "cutoff" && beat >= final.from - 1) return final;
  // A landing can linger briefly, but never cover the next gesture.
  const cue = level.actions.find(action => action.kind !== "pattern" && beat >= action.from - 1 && beat < action.at)
    ?? level.actions.find(action => action.kind === "entrance" && beat >= action.at && beat < action.at + JUDGMENT_GRACE_BEATS);
  return cue ?? level.actions.find(action => action.kind === "pattern" && beat < action.at)
    ?? level.actions.find(action => beat < action.at) ?? final;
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
