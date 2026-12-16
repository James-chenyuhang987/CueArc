import type { Lesson } from "./curriculum";
import { patternPointAt, type Meter } from "./patterns";
import { WRIST_PATTERNS } from "./wristPatterns";

/** The recorded up/down stroke changes direction close to mid-beat. Keep
 * this timing local to the lesson so the recognition templates stay intact. */
const LIFT_PEAK = .5;
export function lessonPointAt(meter: Meter, beat: number) {
  const pattern = WRIST_PATTERNS[meter];
  if (meter !== 1) return patternPointAt(pattern, beat);
  const bottom = pattern.ictus[0], top = pattern.rebound[0];
  const angle = (beat % 1) * 2 * Math.PI;
  const rise = (1 - Math.cos(angle)) / 2;
  return {
    x: bottom.x + (top.x - bottom.x) * rise - .05 * Math.sin(angle),
    y: bottom.y + (top.y - bottom.y) * rise,
  };
}

export function strokePhase(beat: number) {
  const phase = beat % 1;
  if (phase < .09 || phase > .95) return "落拍";
  return phase < LIFT_PEAK ? "回弹" : "下落";
}

export interface LessonStep {
  title: string;
  instruction: string;
  /** Position on the same beat clock as the full demonstration. */
  from: number;
  to: number;
  /** Finger flexion from relaxed extension (0) to a loose grip (1). */
  fingers?: readonly [number, number];
}
interface Guide {
  why: string;
  steps: LessonStep[];
}

const prepare = (beat: number): LessonStep => ({
  title: "摆好手型", instruction: "肘部自然下垂，手放在胸前，手指微曲就好。",
  from: beat, to: beat, fingers: [.20, .45],
});
const directions: Record<Meter, LessonStep[]> = {
  1: [],
  2: [
    { title: "第一拍", instruction: "在胸前轻点一下，手腕回弹，给出强拍。", from: 1.55, to: 2 },
    { title: "第二拍", instruction: "手向右兜起，指尖放松，第二拍比第一拍轻。", from: 0, to: 1 },
    { title: "回到一", instruction: "手腕往回带一点，再落回起点。", from: 1, to: 2 },
  ],
  3: [
    { title: "第一拍", instruction: "指尖微曲，向下给出这一小节的重心。", from: 2.55, to: 3 },
    { title: "第二拍", instruction: "顺着回弹向右带出，动作轻一点。", from: 0, to: 1 },
    { title: "第三拍", instruction: "向中间收回，手腕顺势上提。", from: 1, to: 2 },
    { title: "回到一", instruction: "手腕轻轻弹起再落下，三拍连成一个起伏。", from: 2, to: 3 },
  ],
  4: [
    { title: "第一拍", instruction: "胸前向下轻点，清楚地给出强拍。", from: 3.55, to: 4 },
    { title: "第二拍", instruction: "放松手指，手腕向左收一点，轻轻带过弱拍。", from: 0, to: 1 },
    { title: "第三拍", instruction: "手腕向右带出小弧线，给次强拍多一点分量。", from: 1, to: 2 },
    { title: "第四拍", instruction: "手腕回中，顺势提一点，留出呼吸。", from: 2, to: 3 },
    { title: "回到一", instruction: "从预备位置落回第一拍，让下一小节稳稳开始。", from: 3, to: 4 },
  ],
};

export function lessonGuide(lesson: Lesson, meter: Meter): Guide {
  switch (lesson.id) {
    case "posture": return {
      why: "乐手从手腕转向的瞬间判断何时发声。手指微曲、手腕放松，落点就容易看清，回弹也能把下一拍连起来。",
      steps: [
        { title: "放松手指", instruction: "坐着或站着都可以。手放在胸前，指间留点空隙，自然弯曲。", from: 0, to: 0, fingers: [.18, .45] },
        { title: "提腕预备", instruction: "随呼吸轻提手腕，肩和肘保持放松。", from: 0, to: LIFT_PEAK },
        { title: "落到拍点", instruction: "手指保持微曲，向下落到蓝点，手腕别锁紧。", from: LIFT_PEAK, to: 1 },
        { title: "轻轻回弹", instruction: "碰到拍点就弹起，再落回同一高度。", from: 0, to: 1 },
      ],
    };
    case "patterns": return {
      why: ({
        1: "",
        2: "第一拍向下、第二拍向右上，像走路时一重一轻。保持手指微曲，让手腕在弱拍轻快地带起下一步。",
        3: "第一拍落稳，后两拍轻轻荡开再收回，圆舞曲就有了摇曳感。手指微曲、腕部柔软，能把三拍连成一个弧。",
        4: "第一拍最稳，第三拍向外展开，托住次强拍。手指微曲、腕部灵活，第二和第四拍就能轻轻带过，让进行曲走得稳。",
      })[meter],
      steps: [prepare(meter - .45), ...directions[meter]],
    };
    case "one-beat": return {
      why: "快速三拍里，第一拍支撑整小节，第二、三拍顺势流过。手指放松，只给一个清楚的落点，能让旋律连贯地向前走。",
      steps: [
        prepare(LIFT_PEAK),
        { title: "落在一", instruction: "心里数「一」，用手腕给出唯一的落点。", from: LIFT_PEAK, to: 1 },
        { title: "带过二", instruction: "手腕向上回弹，数到「二」时继续走。", from: 0, to: 1 / 3 },
        { title: "接住三", instruction: "数到「三」时手腕轻轻转向，准备落到下一小节。", from: 1 / 3, to: 2 / 3 },
      ],
    };
    case "left-hand": return {
      why: "右手守住节拍，左手朝要进入的声部展开，乐手就能分清谁该发声。提前抬手给他们呼吸时间，柔和的掌形适合引出连贯的旋律。",
      steps: [
        { title: "双手分工", instruction: "右手继续打拍，左手放松，指尖自然弯曲。", from: 0, to: 2, fingers: [.25, .49] },
        { title: "左手预备", instruction: "看向要加入的声部，左手随呼吸轻提。", from: 2, to: 3 },
        { title: "示意进入", instruction: "左手朝乐手轻轻展开，和右手的第一拍一起到位。", from: 3, to: 4, fingers: [.4, .17] },
        { title: "收回左手", instruction: "左手放低，手指放松弯回，右手照常打拍。", from: 4, to: 5.5, fingers: [.17, .49] },
      ],
    };
    case "upbeat-start": return {
      why: `第一声从第 ${meter} 拍开始。提前一拍吸气、提腕，乐手就能从动作看出起奏的速度。放松指尖，轻轻带出弱拍，让旋律自然走向下一个强拍。`,
      steps: [
        prepare(meter - 2.6),
        { title: "给预备拍", instruction: `随吸气走向第 ${meter - 1} 拍，提前给出速度。`, from: meter - 2.6, to: meter - 2 },
        { title: "弱拍起奏", instruction: `腕部放松，轻轻带出第 ${meter} 拍，第一声从这里开始。`, from: meter - 2, to: meter - 1, fingers: [.45, .32] },
        { title: "落在强拍", instruction: "手腕轻提，落回第一拍，让乐句站稳。", from: meter - 1, to: meter },
      ],
    };
    case "dynamics": return {
      why: "同样的拍速下，逐渐展开手掌、放大弧线，能邀请乐团把声音推向高潮。把手慢慢收拢、缩小动作，旋律就能轻柔地退回去。",
      steps: [
        { title: "轻声起拍", instruction: "手指微曲，用小弧线打四拍，拍点仍要清楚。", from: 0, to: 4 },
        { title: "逐渐展开", instruction: "手掌渐渐展开，弧线稍宽一点，拍速保持不变。", from: 12, to: 20 },
        { title: "慢慢收小", instruction: "指尖逐渐弯回，收小拍型，最后一拍也要落稳。", from: 20, to: 28 },
      ],
    };
    case "tempo-change": return {
      why: "乐手会从回弹的速度预判下一拍。让手指自然弯曲、手腕持续移动，拉长间隔像句尾的呼吸，缩短间隔则把音乐向前推。",
      steps: [
        prepare(meter - .45),
        { title: "找到原速", instruction: "手腕保持弹性，先用相同的间隔打一小节。", from: 0, to: meter },
        { title: "拉长间隔", instruction: "逐拍放慢回弹，在两拍之间持续移动。", from: 0, to: 2 * meter },
        { title: "缩短间隔", instruction: "手型、幅度保持稳定，逐拍加快回弹。", from: 2 * meter, to: 4 * meter },
      ],
    };
    default: return { why: lesson.standard, steps: [prepare(0)] };
  }
}

/** A step loops independently and rests briefly on its landing before replaying. */
export function demoPosition(elapsed: number, lessonId: string, meter: Meter, step?: LessonStep) {
  if (!step) return { beat: elapsed + (lessonId === "upbeat-start" ? meter - 2 : 0), progress: 0 };
  const duration = Math.max(.85, step.to - step.from);
  const progress = Math.min(1, (elapsed % (duration + .65)) / duration);
  return { beat: step.from + (step.to - step.from) * progress, progress };
}

// A single isolated stroke teaches its destination. Counting its lead-in as
// the last beat of the previous bar makes "第一拍" show "4" during the descent.
export function demoCount(beat: number, id: string, meter: Meter, step?: LessonStep) {
  const parts = id === "one-beat" ? 3 : 1;
  const length = meter * parts;
  const single = step && step.to > step.from && step.to - step.from <= 1;
  const time = single && (id === "patterns" || id === "one-beat" || id === "upbeat-start")
    ? step.to : beat;
  return { count: Math.floor(time * parts) % length, length };
}

export function demoTempo(beat: number, id: string, meter: Meter, bpm: number, step?: LessonStep) {
  if (id !== "tempo-change" || (step && step.to - step.from <= meter)) return bpm;
  const phrase = (beat / (2 * meter)) % 2;
  return bpm * (1 - .35 * (1 - Math.abs(phrase - 1)));
}

export function demoFingers(id: string, beat: number, level: number, progress: number, step?: LessonStep) {
  if (step?.fingers) {
    const [a, b] = step.fingers;
    const t = progress * progress * (3 - 2 * progress);
    return a + (b - a) * t;
  }
  if (id === "left-hand") return .49 - Math.max(0, 1 - Math.abs(beat % 8 - 4) / 1.6) * .32;
  if (id === "dynamics") return .60 - .46 * level;
  return .45;
}

export function demoDynamics(levels: readonly number[], beat: number, meter: Meter) {
  const bar = (beat / meter) % levels.length;
  const from = Math.floor(bar);
  const start = levels[from];
  const end = levels[(from + 1) % levels.length];
  return { level: start + (end - start) * (bar - from), rising: end >= start };
}
