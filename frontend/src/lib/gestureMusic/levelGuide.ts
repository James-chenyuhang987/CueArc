import { LESSON_PATTERNS } from "../teaching/wristPatterns";
import { levelActionAt, levelBarAt, type ConductingLevel, type LevelAction } from "./levelChart";

/** The action list follows the score. The two guides keep their own place in it. */
export function levelGuides(level: ConductingLevel, position: number, preview?: LevelAction) {
  const active = preview ?? levelActionAt(level, position);
  const firstLeft = level.actions.find(action => action.hand === "left");
  if (!firstLeft) return { active, right: active, dual: false };

  const pulse = level.actions.find(action => action.kind === "pattern" && position >= action.from && position < action.at);
  // After the two scored bars in rehearsal, keep the same motion as an unscored metronome.
  const right = active.kind === "cutoff" ? active : pulse ?? level.actions[0];
  let left: LevelAction | undefined;
  if (active.hand === "left") left = active;
  else if (!preview) left = level.actions.find(action => action.hand === "left" && position < action.at);
  else if (active.kind === "cutoff") left = level.actions.find(action => action.hand === "left" && action.at === active.at);
  else left = firstLeft;
  const secondary = active.hand === "left" ? pulse : left && position >= left.from ? left : undefined;
  return { active, right, left, dual: true, secondary };
}

function cueInstruction(action: LevelAction, beat: number) {
  if (beat < action.from) return `${Math.ceil(action.from - beat)} 拍后开始`;
  if (beat >= action.at) return action.kind === "entrance" ? "落定" : "停住";
  const duration = action.at - action.from;
  const offset = beat - action.from;
  if (action.kind === "cutoff") return offset < duration / 2 ? "轻提" : "收住";
  const direction = action.kind === "entrance" ? (offset < duration / 2 ? "轻提" : "落下")
    : action.kind === "crescendo" ? "托起" : "下压";
  return duration === 1 ? direction : `${direction} · 第 ${Math.floor(offset) + 1} / ${duration} 拍`;
}

export function leftGuideText(level: ConductingLevel, action: LevelAction, beat: number, preview: boolean) {
  if (preview || action.from - beat > level.meter) {
    return `第 ${levelBarAt(level, action.from)} 小节开始 · 共 ${action.at - action.from} 拍`;
  }
  return cueInstruction(action, beat);
}

export function rightGuideText(
  level: ConductingLevel, action: LevelAction, beat: number, preview: boolean, dual: boolean,
) {
  if (action.kind !== "pattern") return preview ? "" : cueInstruction(action, beat);
  if (level.id === "patterns") return "";
  if (!dual) {
    if (preview) return "先挥两小节，再用右手提示进入和力度。";
    const next = level.actions.find(step => step.kind === "entrance");
    return next ? `第 ${levelBarAt(level, next.at)} 小节 · ${next.title}` : "";
  }
  if (preview || beat < 0) return level.id === "concert" ? "末小节换成收拍" : "前两小节拍型计分";
  const index = Math.floor(beat) % level.meter;
  const instruction = level.id === "rehearsal" && beat >= 2 * level.meter
    ? "辅助跟拍" : LESSON_PATTERNS[level.meter].strokes[index];
  return `${instruction} · 第 ${index + 1} / ${level.meter} 拍`;
}
