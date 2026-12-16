import type { Lesson } from "./curriculum";
import type { Meter } from "./patterns";
export { lessonPointAt } from "./wristPatterns";

const LIFT_PEAK = .5;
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
  title: "手型准备", instruction: "右手放在胸前，四指微曲，拇指靠近食指。",
  from: beat, to: beat, fingers: [.20, .45],
});
const directions: Record<Meter, LessonStep[]> = {
  1: [],
  2: [
    { title: "第一拍", instruction: "手腕从左边顺着浅弧落向中间，给出重拍。", from: 1.5, to: 2 },
    { title: "第二拍", instruction: "向右荡起，再回落到第二个点，轻轻带出弱拍。", from: 0, to: 1 },
    { title: "回到一", instruction: "顺着弧线摆回左边，回落时再数一。", from: 1, to: 2 },
  ],
  3: [
    { title: "第一拍", instruction: "指尖微曲，向下给出这一小节的重心。", from: 2.5, to: 3 },
    { title: "第二拍", instruction: "顺着回弹向右带出，动作轻一点。", from: 0, to: 1 },
    { title: "第三拍", instruction: "向中间收回，手腕顺势上提。", from: 1, to: 2 },
    { title: "回到一", instruction: "手腕轻轻弹起再落下，三拍连成一个起伏。", from: 2, to: 3 },
  ],
  4: [
    { title: "第一拍", instruction: "手腕朝下轻点，第一拍最有分量。", from: 3.5, to: 4 },
    { title: "第二拍", instruction: "落手就回弹，手腕向身体内侧收一点。", from: 0, to: 1 },
    { title: "第三拍", instruction: "向外带出小弧线，给次强拍多一点分量。", from: 1, to: 2 },
    { title: "第四拍", instruction: "手腕回中，轻轻带过弱拍。", from: 2, to: 3 },
    { title: "回到一", instruction: "顺势提腕，再落回第一拍，让下一小节稳稳开始。", from: 3, to: 4 },
  ],
};

function cueSteps(both: boolean): LessonStep[] {
  return [
    { title: "放松", instruction: both ? "右手打四拍，左手停在胸前。" : "先听钢琴，右手休息，左手放松。", from: 0, to: 2 },
    { title: "看向弦乐", instruction: "第三拍看向想邀请的声部，左手仍然放松。", from: 2, to: 3 },
    { title: "轻提预备", instruction: "第四拍随呼吸轻提左腕，手掌稍稍打开。", from: 3, to: 3.5 },
    { title: "示意进入", instruction: both ? "左手朝弦乐轻送，与右手的第一拍同时落下。" : "左手轻轻向外送，下一小节第一拍请弦乐加入。", from: 3.5, to: 4 },
  ];
}

const startingCues: Record<string, string> = {
  "two-beat": "放松拇指，虎口留出小弧，准备左右摆动。",
  "three-beat": "掌心斜向下，四指微曲，准备连起三个拍点。",
  "one-beat": "手腕接着前臂，指尖微曲，准备一次长回弹。",
  "left-hand": "左手停在胸前，手指自然弯着，右手休息。",
  "left-dynamics": "左掌朝上，指尖微曲，从胸前偏低处起手。",
  "left-release": "左掌轻托，手指稍稍展开，准备保持长音。",
  "independence": "左手放松，右手在胸前准备打拍。",
  "duet-cue": "左掌微朝内，右手保持打拍的弧度。",
  dynamics: "左手掌心朝上，右手掌心斜向下。",
  ensemble: "左手自然等待，右腕准备打第一拍。",
  "upbeat-start": "手腕放松，指尖略弯，给弱起留出小回弹。",
  "tempo-change": "右手轻轻拢圆，变速时保持这个手型。",
  articulation: "手指放松，手腕留出转弯的余地。",
  finale: "右手准备落拍，左手放在胸前等弦乐进入。",
};

/** 手型准备是每课的第一步，复用原有预备帧，不改变第一拍的位置。 */
export function lessonGuide(lesson: Lesson, meter: Meter): Guide {
  if (lesson.study) return { why: lesson.standard, steps: lesson.study.steps };
  const { why, steps } = movementGuide(lesson, meter);
  const hasSetup = steps[0].from === steps[0].to;
  const first = hasSetup ? steps[0] : prepare(0);
  const setup = { ...first, title: "手型准备", instruction: startingCues[lesson.id] ?? first.instruction };
  return { why, steps: [setup, ...steps.slice(hasSetup ? 1 : 0)] };
}

function movementGuide(lesson: Lesson, meter: Meter): Guide {
  switch (lesson.id) {
    case "patterns":
    case "two-beat":
    case "three-beat": return {
      why: ({
        1: "",
        2: "把刚才四拍里的第一、三拍拎出来，听听两个大拍。换到二拍进行曲，指尖轻松，手腕沿浅弧一重一轻地摆动。",
        3: "和二拍相比，圆舞曲多了一个轻拍。手指微曲，手腕向外荡开再收回，能把一强两弱连成一个起伏。",
        4: "第一拍定重心，第三拍托住次强拍。手指微曲，落手就回弹，第二、四拍能轻轻带过。",
      })[meter],
      steps: [prepare(meter - .5), ...directions[meter]],
    };
    case "one-beat": return {
      why: "圆舞曲快起来时，手指放松，只在第一拍落手。心里的二、三拍仍在走，整小节就连成了一次呼吸。",
      steps: [
        prepare(LIFT_PEAK),
        { title: "落在一", instruction: "心里数「一」，用手腕给出唯一的落点。", from: LIFT_PEAK, to: 1 },
        { title: "带过二", instruction: "手腕向上回弹，数到「二」时继续走。", from: 0, to: 1 / 3 },
        { title: "接住三", instruction: "数到「三」时手腕轻轻转向，准备落到下一小节。", from: 1 / 3, to: 2 / 3 },
      ],
    };
    case "left-hand":
    case "duet-cue": return {
      why: lesson.hands === "left"
        ? "第四拍提腕，让乐手有一拍时间呼吸。下一拍手掌朝弦乐轻送，大家就知道何时一起奏出第一个音。"
        : "右手给全团稳定的速度，左手向弦乐送出邀请。放松左手指尖，下一拍右手就容易继续走。",
      steps: [...cueSteps(lesson.hands === "both"),
        { title: "自然收回", instruction: "听见弦乐后，手指放松，左手回到胸前。", from: 4, to: 5 }],
    };
    case "left-dynamics":
    case "dynamics": return {
      why: lesson.hands === "left"
        ? "掌心朝上，平稳地托起长音，声音会渐渐饱满。掌心转下，慢慢放低，乐句就能轻柔地退回去。"
        : "右手让拍速保持不变，左手掌心慢慢抬起和放低。把强弱与快慢分开，渐强才不会变成抢拍。",
      steps: [
        { title: "轻声起", instruction: "左掌微托，指尖自然弯曲，从胸前偏低处开始。", from: 0, to: 0 },
        { title: "四拍渐强", instruction: "用四拍均匀托起左掌，停在舒服的高度。", from: 0, to: 4 },
        { title: "四拍渐弱", instruction: "掌心转下，用接下来的四拍缓缓放低。", from: 4, to: 8 },
      ],
    };
    case "left-release": return {
      why: "掌心稳定，乐手知道长音还要继续。收腕前稍作预备，指尖随手腕一起收拢，声音就能停得整齐。",
      steps: [
        { title: "托住", instruction: "左掌托住长音，手腕保持在同一高度。", from: 0, to: 4 },
        { title: "听满长音", instruction: "继续保持，到第二小节第三拍再准备收束。", from: 4, to: 6 },
        { title: "一起停", instruction: "第四拍向内收腕，指尖轻拢，弦乐在这里停止。", from: 6, to: 7 },
      ],
    };
    case "independence": return {
      why: "左手自然放松，手指微曲，把节拍留给右手。左手下一次抬起时，乐手更容易看见这个信号。",
      steps: [
        { title: "左手休息", instruction: "两手入镜，左手放在胸前偏低的位置。", from: 0, to: 0 },
        { title: "右手四拍", instruction: "右手下、内、外、上，左手保持放松。", from: 0, to: 4 },
        { title: "小节衔接", instruction: "右手连续打两小节，留意左手有没有跟着动。", from: 0, to: 8 },
      ],
    };
    case "ensemble":
    case "finale": return {
      why: lesson.id === "finale"
        ? "钢琴与弦乐每两小节一问一答。左掌引入、托住再收束，右手始终向前带，十六小节就能连成完整的乐句。"
        : "左掌轻送让弦乐加入，托住让声音延续，收腕让弦乐停下。右手继续给钢琴节拍，让两段音乐自然衔接。",
      steps: [...cueSteps(true),
        { title: "托住长音", instruction: "保持左掌舒展，托住弦乐，右手打到第三拍。", from: 4, to: 6 },
        { title: "收束", instruction: "第四拍收回左腕，右手继续带着钢琴走。", from: 6, to: 7 },
        { title: "连起两小节", instruction: "听钢琴起句，用左手引入弦乐，托住再收束。", from: 0, to: 8 },
      ],
    };
    case "upbeat-start": return {
      why: `第一声从第 ${meter} 拍开始。放松指尖，提前一拍吸气、提腕，让乐手从动作里读出起奏的速度。`,
      steps: [
        prepare(meter - 2.6),
        { title: "给预备拍", instruction: `随吸气走向第 ${meter - 1} 拍，提前给出速度。`, from: meter - 2.6, to: meter - 2 },
        { title: "弱拍起奏", instruction: `腕部放松，轻轻带出第 ${meter} 拍，第一声从这里开始。`, from: meter - 2, to: meter - 1, fingers: [.45, .32] },
        { title: "落在强拍", instruction: "手腕轻提，落回第一拍，让乐句站稳。", from: meter - 1, to: meter },
      ],
    };
    case "tempo-change": return {
      why: "乐手从回弹的速度预判下一拍。手指放松，拉长间隔像句尾的呼吸，缩短间隔让音乐继续向前。",
      steps: [
        prepare(meter - .5),
        { title: "找到原速", instruction: "手腕保持弹性，先用相同的间隔打一小节。", from: 0, to: meter },
        { title: "拉长间隔", instruction: "逐拍放慢回弹，在两拍之间持续移动。", from: 0, to: 2 * meter },
        { title: "缩短间隔", instruction: "手型、幅度保持稳定，逐拍加快回弹。", from: 2 * meter, to: 4 * meter },
      ],
    };
    case "articulation": return {
      why: "指尖放松，手腕沿弧线带过每一拍，旋律会更连贯。换成短促、有弹性的回弹，音与音之间就有了空隙。",
      steps: [
        { title: "连奏", instruction: "手腕持续移动，把四个音连成一个乐句。", from: 0, to: 4 },
        { title: "断奏", instruction: "缩小回弹，指尖轻巧地点出四个短音。", from: 4, to: 8 },
        { title: "交替", instruction: "一小节连奏，一小节断奏，落点间隔保持不变。", from: 0, to: 8 },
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

// A single isolated stroke teaches its destination.
export function demoCount(beat: number, id: string, meter: Meter, step?: LessonStep) {
  const parts = id === "one-beat" ? 3 : 1;
  const length = meter * parts;
  const single = step && step.to > step.from && step.to - step.from <= 1;
  const time = single && ["patterns", "two-beat", "three-beat", "one-beat", "upbeat-start"].includes(id)
    ? step.to : beat;
  return { count: Math.floor(time * parts) % length, length };
}

export function demoTempo(beat: number, id: string, meter: Meter, bpm: number, step?: LessonStep) {
  if (id !== "tempo-change" || (step && step.to - step.from <= meter)) return bpm;
  const phrase = (beat / (2 * meter)) % 2;
  return bpm * (1 - .35 * (1 - Math.abs(phrase - 1)));
}

function smooth(t: number) {
  const u = Math.max(0, Math.min(1, t));
  return u * u * (3 - 2 * u);
}

/** 两小节共用一条时间轴。左手示范、动作高低图和文字标注都从这里取样。 */
export function leftMotion(id: string, beat: number) {
  const t = beat % 8;
  if (id === "independence") return { x: .5, y: .22, curl: .48, tilt: 0, label: "休息" };
  if (id === "left-dynamics" || id === "dynamics") {
    const level = 1 - Math.abs(t / 4 - 1);
    return { x: .5, y: .22 + .56 * level, curl: .55 - .37 * level,
      tilt: 12 * Math.sin(t * Math.PI / 4), label: t < 4 ? "渐强" : "渐弱" };
  }
  const release = smooth((t - 6.45) / .55);
  if (id === "left-release") {
    const hold = 1 - release + smooth((t - 7.45) / .55);
    return { x: .7 - .2 * hold, y: .22 + .33 * hold, curl: .60 - .35 * hold,
      tilt: -9 * (1 - hold), label: t < 6 ? "托住" : t < 7 ? "准备收束" : "收束" };
  }
  const lift = smooth((t - 3) * 2), send = smooth((t - 3.5) * 2);
  const full = id === "ensemble" || id === "finale";
  const recover = full ? release : smooth(t - 4);
  const carry = full ? smooth((t - 4) / 2) : 0;
  const label = t < 2 ? "放松" : t < 3 ? "看向弦乐" : t < 3.5 ? "轻提预备" : t < 4 ? "向外送" :
    t < 4.5 ? "弦乐进入" : full ? (t < 6 ? "托住" : t < 7 ? "准备收束" : "收束") : t < 5 ? "回位" : "放松";
  return {
    x: .5 - .36 * (send - recover),
    y: .22 + (.56 * lift - .31 * send + .14 * carry) * (1 - recover),
    curl: .49 - .31 * (lift - recover),
    tilt: 12 * (send - recover),
    label,
  };
}

export function demoFingers(id: string, beat: number, level: number, progress: number, step?: LessonStep) {
  if (step?.fingers) {
    const [a, b] = step.fingers;
    return a + (b - a) * smooth(progress);
  }
  if (id === "dynamics" || id === "left-dynamics") return .55 - .37 * level;
  if (id === "articulation") return beat % 8 < 4 ? .24 : .47;
  if (["left-hand", "left-release", "duet-cue", "ensemble", "finale", "independence"].includes(id))
    return leftMotion(id, beat).curl;
  return .45;
}
