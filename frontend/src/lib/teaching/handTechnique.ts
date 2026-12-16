import { demoFingers, leftMotion, type LessonStep } from "./lessonGuide";
import type { Lesson } from "./curriculum";
import type { Meter } from "./patterns";
import { lessonPointAt } from "./wristPatterns";

export type HandSide = "left" | "right";
export const HAND_PARTS = { fingers: "手指", thumb: "虎口", palm: "掌心", wrist: "手腕" } as const;
export type HandPart = keyof typeof HAND_PARTS;
export type HandNotes = Record<HandPart, string>;

export interface Technique {
  side: HandSide;
  focus: HandPart;
  notes: HandNotes;
  /** Short cue for the full-speed demo. Fine detail belongs in the close-up. */
  cue: string;
  /** Flexion and abduction are independent. Finger flexion does not spread the hand. */
  curl: number;
  spread: number;
  /** -1 = palm down, 0 = inward, +1 = palm up. */
  roll: number;
  tilt: number;
  lift: number;
}

const rightBase: HandNotes = {
  fingers: "四指自然微曲，指尖靠近，留一点缝。",
  thumb: "拇指轻靠食指一侧，虎口留一小道弧。",
  palm: "掌心斜向下，掌中留空，像轻轻罩住小球。",
  wrist: "手腕接着前臂，轻点后顺势弹回。",
};
const leftBase: HandNotes = {
  fingers: "四指松松弯着，让指尖自然靠近。",
  thumb: "拇指放松，和食指之间留一道小弧。",
  palm: "掌心略朝内，手停在胸前偏低处。",
  wrist: "手腕放松，等到预备拍再动。",
};

interface Description { cue: string; focus: HandPart; notes: HandNotes }

function rightNotes(id: string, meter: Meter, t: number, step?: LessonStep): Description {
  const describe = (cue: string, focus: HandPart, notes: Partial<HandNotes>): Description =>
    ({ cue, focus, notes: { ...rightBase, ...notes } });
  const setup = !!step && step.from === step.to;
  const stroke = step && !setup ? Math.floor(step.to) % meter : Math.floor(t) % meter;
  if (id === "articulation") {
    const detached = step?.from === 4 || (step?.to !== 4 && t % 8 >= 4);
    return detached ? describe("指尖轻聚", "wrist", {
      fingers: "指尖稍聚，轻点后松开，分出四个短音。",
      thumb: "虎口留缝，短音也要能立刻放松。",
      palm: "掌心略向下，保持小而圆的掌形。",
      wrist: "手腕短促回弹，弧线比连奏小一些。",
    }) : describe("指尖松弛", "fingers", {
      fingers: "指尖稍展开，沿同一条弧线带过四个音。",
      palm: "掌中留空，平稳带过拍点。",
      wrist: "手腕连续转弯，让音和音连起来。",
    });
  }
  if (id === "upbeat-start") {
    const preparing = setup || stroke === meter - 2;
    return describe(preparing ? "轻提手腕" : stroke === meter - 1 ? "指尖轻送" : "掌心回稳",
      preparing ? "wrist" : "fingers", {
        fingers: "预备时指尖微曲，弱拍起音时轻轻展开。",
        palm: "掌心微斜，弱起时轻送，强拍再向下落。",
        wrist: "先轻提手腕，给弱起留出一拍呼吸。",
      });
  }
  if (id === "tempo-change") return describe("指形保持", "wrist", {
    fingers: "快慢变化时，四指保持同样的弧度。",
    thumb: "加快时也让虎口保持松弛。",
    wrist: "渐慢时放长回弹，渐快时缩短用时。",
  });
  if (id === "two-beat") return describe("虎口留空", setup ? "thumb" : "wrist", {
    fingers: "四指轻轻靠拢，随手腕左右摆动。",
    thumb: "虎口留一小弧，换方向时拇指跟着走。",
    palm: "掌心略向下，两个落点保持相近的朝向。",
    wrist: stroke === 1 ? "第二拍轻点后弹回，弧线走得浅一些。" : "第一拍手腕轻沉，回弹时顺势向外带。",
  });
  if (id === "three-beat") return describe("掌心微拢", setup ? "palm" : "wrist", {
    fingers: "四指自然弯曲，让两个弱拍轻一些。",
    palm: "掌心留一道浅弧，转弯时也保持圆润。",
    wrist: ["手腕轻沉，第一拍带出重心。", "随回弹向外转腕，轻轻带出第二拍。", "手腕向内回升，接到下一小节。"][stroke],
  });
  if (id === "one-beat") return describe("一次回弹", "wrist", {
    fingers: "指尖松弛，默数二、三时保持同一手型。",
    palm: "掌心微向下，第一拍轻落一次。",
    wrist: "一次回弹带过二、三，下一小节再落手。",
  });
  if (id !== "patterns") return describe("右腕稳拍", "wrist", {
    fingers: "左手做动作时，右手四指仍保持微曲。",
    palm: "左掌翻转或收回时，右掌仍斜向下。",
    wrist: "右腕照常打完四拍，保持原来的速度。",
  });
  return describe("指尖微曲", setup ? "fingers" : (["wrist", "thumb", "palm", "wrist"] as const)[stroke], {
    wrist: setup ? "手腕和前臂自然相接，在胸前留出回弹空间。"
      : ["第一拍向下轻点，手腕立刻回弹。", "第二拍手腕向内带，手指跟着走。", "第三拍转腕向外，给次强拍一点分量。", "第四拍提腕回中，为下一次下落做准备。"][stroke],
    thumb: !setup && stroke === 1 ? "向内收时，拇指和食指之间仍留着空隙。" : rightBase.thumb,
    palm: !setup && stroke === 2 ? "向外带出第三拍，掌心仍斜向下。" : rightBase.palm,
  });
}

function leftNotes(id: string, phase: number, step?: LessonStep): Description {
  const describe = (cue: string, focus: HandPart, notes: Partial<HandNotes>): Description =>
    ({ cue, focus, notes: { ...leftBase, ...notes } });
  if (id === "independence") return describe("左手静候", "wrist", {
    fingers: "指尖松弛地靠在一起，右手打拍时保持原样。",
    palm: "左掌微朝内，停在胸前偏低处。",
    wrist: "左腕安静放松，右腕单独回弹。",
  });
  if (id.includes("dynamics")) {
    const down = step ? step.from === 4 : phase >= 4;
    return down ? describe("翻掌渐弱", "palm", {
      fingers: "指尖逐渐靠近，保持柔和的弧度。",
      palm: "掌心缓缓转向下，用四拍把声音放轻。",
      wrist: "手腕带着整只手匀速放低。",
    }) : describe("托掌渐强", "palm", {
      fingers: "四指微曲托起，随声音增强慢慢舒展。",
      palm: "掌心朝上，像托着一团空气，缓缓抬起。",
      wrist: "手腕和前臂一起抬，用满四拍。",
    });
  }
  const full = id === "ensemble" || id === "finale";
  const close = id === "left-release" || full;
  const end = step && step.from !== step.to && step.to < 8 ? step.to : phase;
  if (close && end >= 6.45) return describe("指尖轻拢", "fingers", {
    fingers: "四指向掌心轻拢，在第四拍一起停住。",
    thumb: "拇指随四指靠近，虎口仍留一点空隙。",
    palm: "掌心转向内侧，收束后短暂停住。",
    wrist: "沿短弧收腕，让弦乐在句尾一起停。",
  });
  if (id === "left-release" || (full && end > 4.45)) return describe("托住长音", "palm", {
    fingers: "手指微曲，保持指尖稳定，示意长音继续。",
    palm: "掌心斜向上，保持托住的形状。",
    wrist: "手腕保持平稳，到收束拍再动作。",
  });
  if ((end > 3 || (!step && end === 3)) && end < 4) return describe("轻提预备", "thumb", {
    fingers: "随呼吸轻轻展开四指，让乐手看见预备。",
    thumb: "拇指稍离开食指，虎口柔和打开。",
    palm: "掌心由内侧转向斜上方，朝向弦乐。",
    wrist: "第四拍轻提左腕，留出向外送的距离。",
  });
  if (end >= 4 && end <= 4.45) return describe("展掌示意", "palm", {
    fingers: "指尖柔和舒展，随手一起送向弦乐。",
    thumb: "拇指放在食指旁，手掌自然打开。",
    palm: "掌心朝向弦乐，第一拍向外轻送。",
    wrist: "送出的瞬间对齐第一拍，随后放松。",
  });
  if (!full && (step?.from === 4 || phase > 4.45 && phase < 5.5)) return describe("放松回位", "fingers", {
    fingers: "听到弦乐后，指尖恢复自然弧度。",
    wrist: "慢慢回到胸前，让弦乐继续演奏。",
  });
  return describe("左手放松", "fingers", { fingers: "指尖自然微曲，等到第四拍再舒展。" });
}

function ease(t: number) {
  const u = Math.max(0, Math.min(1, t));
  return u * u * (3 - 2 * u);
}

/** Translation and hand shape use the same beat position as the video, wrist path and music. */
export function handTechnique(id: string, side: HandSide, meter: Meter, beat: number,
  progress = 0, step?: LessonStep): Technique {
  const setup = step && step.from === step.to;
  const ramp = setup ? ease(progress) : 1;
  if (side === "left") {
    const phase = beat % 8;
    const motion = leftMotion(id, beat);
    const full = id === "ensemble" || id === "finale";
    let roll = 0;
    if (id.includes("dynamics")) {
      // The visual turn begins just before the change of direction. At a
      // held end pose show the shape just practised, not the next bar's.
      roll = 1 - 2 * ease((phase - 3.64) / .72) + 2 * ease((phase - 7.64) / .36);
      if (step) roll = step.from === 4 ? 1 - 2 * ease((beat - 4) / .55) : 1;
    } else if (id === "left-release") {
      roll = .85 * (1 - ease((phase - 6.4) / .6) + ease((phase - 7.45) / .55));
    } else if (id !== "independence") {
      roll = .8 * (ease((phase - 3) / .55) - (full ? ease((phase - 6.45) / .55) : ease(phase - 4)));
    }
    const curl = .18 + (motion.curl - .18) * ramp;
    return { ...leftNotes(id, phase, step), side, curl, roll: roll * ramp,
      spread: .12 + (.64 - curl) * .85, tilt: motion.tilt, lift: motion.y };
  }
  const pt = lessonPointAt(meter, beat);
  const accent = .024 * Math.pow(Math.max(0, Math.cos(beat * Math.PI * 2)), 2);
  let curl = .415 + accent;
  let swing = 1;
  if (setup) {
    curl = .2 + (id === "articulation" ? .04 : .25) * ramp;
  } else if (step?.fingers) {
    curl = demoFingers(id, beat, .5, progress, step);
  } else if (id === "articulation") {
    const t = beat % 8;
    const detached = step?.to === 4 ? 0 : step?.from === 4 ? 1
      : ease((t - 3.65) / .35) - ease((t - 7.65) / .35);
    curl = .24 + .23 * detached;
    swing = 1 - .36 * detached;
  } else if (id === "upbeat-start") {
    // Carry the open fingers from the pickup back to the first strong beat.
    const t = beat % meter;
    const open = ease(t - (meter - 2)) - ease(t - (meter - 1));
    curl = .45 - .13 * open;
  }
  return { ...rightNotes(id, meter, beat, step), side, curl, spread: .22 + .3 * (1 - ramp),
    roll: -.72 * ramp, tilt: (pt.x - .5) * 22 * swing * ramp,
    lift: setup ? .47 : .2 + (pt.y - .2) * swing };
}

/** 跟练只在换拍时更换参考图，取这一拍摆好手型的时刻。 */
export function practiceHand(lesson: Lesson, meter: Meter, beat: number | null) {
  const side = lesson.hands === "right" ? "right" : "left";
  const palm = lesson.id.includes("dynamics");
  const preparing = side === "left" && beat !== null && beat % 8 === 3;
  const at = beat === null ? 0 : beat + (palm ? .5 : preparing ? .4 : 0);
  const pose = handTechnique(lesson.id, side, meter, at);
  let label = pose.cue;
  if (palm) label = pose.roll > 0 ? "掌心向上" : "掌心向下";
  else if (side === "left") {
    if (pose.focus === "thumb") label = "虎口微开";
    else if (pose.roll > .35) label = pose.curl < .22 ? "手指舒展" : "掌心轻托";
    else if (pose.curl >= .58 || (at % 8 >= 7 && ["ensemble", "finale"].includes(lesson.id))) label = "指尖轻拢";
    else label = "四指微曲";
  }
  return { pose, label, palm };
}
