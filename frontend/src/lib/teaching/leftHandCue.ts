import type { Lesson } from "./curriculum";
import { handTechnique, type Technique } from "./handTechnique";
import { leftMotion, type LessonStep } from "./lessonGuide";
import { fermataMotion, offbeatHandBeat, studyGesture } from "./advancedGesture";

type Direction = "up" | "down" | "send" | "back" | "close" | "stay";
export interface LeftCue {
  pose: Technique;
  /** Positive x follows the mirrored camera towards the player's right. */
  x: number;
  view: "palm" | "profile" | "cupped";
  direction: Direction;
  title: string;
  hint: string;
}

type Instruction = Pick<LeftCue, "direction" | "title" | "hint">;
const cue = (direction: Direction, title: string, hint: string): Instruction => ({ direction, title, hint });

function instructions(lesson: Lesson, t: number, waiting: boolean): Instruction {
  const id = lesson.id;
  const delayed = lesson.study?.kind === "offbeat";
  const fermata = lesson.study?.kind === "fermata";
  const held = id === "left-release" || id === "ensemble" || id === "finale";
  if (id === "independence") return cue("stay", "左手停在胸前", "只用右手打拍");
  if (waiting) {
    if (id.includes("dynamics")) return cue("stay", "掌心朝上", "从胸前偏低处开始");
    if (id === "left-release" || fermata) return cue("stay", "掌心轻托", "手指自然弯曲");
    return cue("stay", "左手停在胸前", "手指自然弯曲");
  }
  if (id.includes("dynamics")) {
    return t < 4 ? cue("up", "掌心向上托", "四拍抬起 · 渐强")
      : cue("down", "翻掌向下压", "四拍放低 · 渐弱");
  }
  if (fermata) {
    if (t < 2) return cue("up", "掌心向上托", "慢慢抬起手腕");
    if (t < 4.5) return cue("stay", "托住长音", "保持高度，等收拍");
    if (t < 5.5) return cue("close", "收腕合指", "长音在这里停");
    return t < 9 ? cue("stay", "左手放松", "右手准备再起") : cue("up", "回到起点", "手指放松");
  }
  if (held && (id === "left-release" || t >= 4.5)) {
    if (t < 6) return cue("stay", "托住长音", id === "left-release" ? "掌心向上，保持高度" : "手指放松，保持高度");
    if (t < 6.45) return cue("stay", "准备收腕", "第 4 拍合拢手指");
    if (t < 7) return cue("close", "向内收腕", "第 4 拍合拢手指");
    if (id === "left-release" && t >= 7.45) return cue("up", "重新托起", "准备下一句");
    return cue("stay", "收住停稳", "手指轻拢，不用握拳");
  }
  const landing = delayed ? 4.5 : 4;
  if (t < 2) return cue("stay", "左手停在胸前", delayed ? "第 4 拍后半再抬手" : "第 4 拍轻提手腕");
  if (t < landing - 1) return cue("stay", "看向弦乐", delayed ? "第 4 拍后半再抬手" : "下一拍提腕张手");
  if (t < landing - .5) return cue("up", "提腕张手", delayed ? "等第 1 拍的后半拍" : "下一拍向左轻送");
  if (delayed && t < 4.15) return cue("stay", "先稳住", "等后半拍再送");
  if (t < landing + .25) return cue("send", "向左轻送", delayed ? "后半拍让弦乐进入" : "第 1 拍让弦乐进入");
  if (held) return cue("stay", "托住长音", "保持掌心舒展");
  if (t < landing + 1) return cue("back", "收回胸前", "手指慢慢放松");
  return cue("stay", "左手放松", "听弦乐继续演奏");
}

/** The example and the practice panel follow the same musical time and wrist motion.
 * No camera coordinates are used to draw the target or fed back into scoring. */
export function leftHandCue(lesson: Lesson, beat: number | null, progress = 1, step?: LessonStep): LeftCue {
  const { id, study } = lesson;
  const at = Math.max(0, beat ?? 0);
  const cycle = study ? study.pulses / study.division : 8;
  const phase = at % cycle;
  const setup = step && step.from === step.to;
  const pose = study ? studyGesture(study, "left", at, progress, step) : handTechnique(id, "left", 4, at, progress, step);
  // Offbeat entrance shares the basic wrist trajectory, delayed by half a beat.
  const x = study?.kind === "offbeat" ? leftMotion("left-hand", offbeatHandBeat(phase * study.division)).x
    : study?.kind === "fermata" ? fermataMotion(phase * study.division).x
      : leftMotion(id, at).x;
  // A step pauses on its destination. Don't show the next movement at the boundary.
  const instruction = step && !setup && at >= step.to
    ? cue("stay", step.title, step.instruction)
    : instructions(lesson, phase, beat === null || !!setup);
  const view = id.includes("dynamics") ? "profile"
    : id === "left-release" || study?.kind === "fermata" ? "cupped" : "palm";
  return { pose, x, view, ...instruction };
}
