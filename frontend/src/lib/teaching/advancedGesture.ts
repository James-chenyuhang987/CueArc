import { studyPosition, type Study } from "./advanced";
import { handTechnique, type HandSide, type Technique } from "./handTechnique";
import type { LessonStep } from "./lessonGuide";

const smooth = (x: number) => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

/** Hold on the downbeat, then land on its second eighth note. */
export function offbeatHandBeat(t: number) {
  return t >= 8 && t < 9 ? 3.5 + .5 * Math.max(0, (t - 8.3) / .7) : Math.max(0, (t - 1) / 2);
}

export function fermataMotion(t: number) {
  const closing = smooth((t - 9.2) / .8);
  const release = closing - smooth((t - 18) / 2);
  return { x: .5 + .16 * release, prep: smooth(t / 4) - closing, release };
}

export function studyGesture(study: Study, side: HandSide, beat: number, progress = 0, step?: LessonStep): Technique {
  const pos = studyPosition(study, beat, step);
  const setup = !!step && step.from === step.to;
  const { t, group, fraction, meter, wrist, size, holding, breath } = pos;
  if (side === "left") {
    if (study.kind === "offbeat") {
      // The prep, entry and recovery occur half a beat later than a downbeat cue.
      // Briefly hold the lifted wrist on "one", then finish the send on "and".
      const phase = offbeatHandBeat(t);
      const pose = handTechnique("left-hand", "left", 4, phase, progress, setup ? step : undefined);
      const action = setup ? 0 : step && step.to - step.from <= 4 ? step.to * 2 : t;
      pose.focus = action < 7 ? "fingers" : action < 9 ? "thumb" : action < 10 ? "palm" : "wrist";
      pose.cue = action < 7 ? "静候" : action < 9 ? "吸气轻提" : action < 10 ? "后半拍轻送" : "放松回位";
      pose.notes = {
        fingers: "第四拍后半轻轻展开手指，等右手回弹再送出。",
        thumb: "预备时松开拇指和食指，留出小弧。",
        palm: "在「一、和」的「和」翻掌轻送，让弦乐加入。",
        wrist: "左腕送出后自然收回，右手继续打拍。",
      };
      return pose;
    }
    const pose = handTechnique("left-release", "left", 4, 0, progress, setup ? step : undefined);
    const { release, prep } = fermataMotion(t);
    const close = t >= 9 && t < 11;
    pose.focus = (step ? step.from === 4.5 : close) ? "fingers" : "palm";
    pose.cue = close ? "收腕停音" : t >= 11 ? "放松" : t < 4 ? "准备托起" : "托住长音";
    pose.roll *= 1 - release;
    pose.lift = .32 + .25 * prep - .08 * release;
    pose.curl += .28 * release;
    pose.spread -= .21 * release;
    pose.notes = {
      fingers: "延长时手指自然微曲，休止前轻轻拢向掌心。",
      thumb: "收束时拇指跟着靠近，虎口仍留空。",
      palm: "掌心向上托住长音，收束后转向内侧。",
      wrist: "左腕稳定托住，收束时沿短弧向内放下。",
    };
    return pose;
  }
  const pose = handTechnique("patterns", "right", meter, group + fraction, progress, setup ? step : undefined);
  if (!setup) {
    pose.lift = wrist.y;
    pose.tilt = (wrist.x - .5) * 22;
  }
  if (study.kind === "offbeat" || study.kind === "fermata") {
    pose.focus = setup ? "fingers" : "wrist";
    pose.cue = holding ? "保持延长" : breath ? "提腕再起" : "稳拍";
    pose.notes = {
      fingers: "左手提示弦乐时，右手四指仍自然微曲。",
      thumb: "拇指靠近食指，保持虎口的小弧。",
      palm: "掌心斜向下，手掌和手腕一起移动。",
      wrist: study.kind === "offbeat" ? "第一拍落下再弹起，左掌在回弹时送出。"
        : "长音中缓缓移动手腕，休止时提腕准备下一拍。",
    };
    return pose;
  }
  const even = pos.bar.groups.every(n => n === size);
  const direction = size === 3 ? "用三个小音走完一道弧，中间只回弹。" : "用两个小音转腕回弹，把重心留给下一组。";
  pose.focus = setup ? study.kind === "five" ? "thumb" : "fingers" : "wrist";
  pose.cue = setup ? "四指微曲" : even ? (size === 3 ? "一挥三音" : "一挥两音") : size === 3 ? "长拍 · 三音" : "短拍 · 两音";
  pose.notes = {
    fingers: study.kind === "compound" ? "四指微曲，三个小音连起来，指尖只点一次。"
      : "换组时四指保持微曲，让手腕带动指尖。",
    thumb: "虎口留一道小弧。回弹时间变长时也别捏紧。",
    palm: "掌中留空，掌心略向下，组内小音平稳带过。",
    wrist: setup ? "手腕放松，准备在每组开头轻点一下。" : direction,
  };
  return pose;
}

export function studyCue(study: Study, beat: number) {
  const { t, size, group, holding, breath } = studyPosition(study, beat);
  if (study.kind === "offbeat") return t < 7 ? "右手稳拍" : t < 9 ? "左手预备" : t < 10 ? "后半拍送出" : "左手回位";
  if (study.kind === "fermata") return breath ? "休止 · 提腕预备" : holding ? (t >= 9 ? "左手收束" : "保持延长") : t >= 12 && t < 14 ? "再起" : "右手稳拍";
  return `第 ${group + 1} 组 · ${size === 3 ? "三音" : "两音"}`;
}
