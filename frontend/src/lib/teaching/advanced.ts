import type { Lesson, RubricItem } from "./curriculum";
import type { LessonStep } from "./lessonGuide";
import type { Meter } from "./patterns";
import { lessonPointAt } from "./wristPatterns";

export type StudyKind = "compound" | "regroup" | "five" | "seven" | "offbeat" | "fermata" | "suite";
export interface StudyBar {
  signature: string;
  /** Durations in eighth notes. A right-hand landing starts each group, except a silent prep. */
  groups: number[];
  start: number;
  end: number;
}
export interface Study {
  kind: StudyKind;
  cycle: StudyBar[];
  pulses: number;
  /** 6/8 uses dotted-quarter BPM. In changing meters the quarter is held constant. */
  division: 2 | 3;
  steps: LessonStep[];
  advice: string;
}

type StudySource = {
  kind: StudyKind;
  title: string;
  goal: string;
  why: string;
  advice: string;
  prep: string;
  bars: [signature: string, groups: number[]][];
  /** Locations of isolated movements in eighth notes from the beginning of the phrase. */
  moves: [title: string, from: number, to: number, instruction: string][];
  bpm: number;
};

const studies: StudySource[] = [
  {
    kind: "compound", title: "6/8 · 两个大拍", bpm: 66,
    goal: "听六个小音，只在第 1、4 个音落手。每次回弹带过三个音。",
    why: "这段音乐把六个八分音符分成两组。指尖微曲，手腕连续划弧，就能把每组三个音带成一个大拍。这里的 BPM 以附点四分音符为一拍。",
    advice: "轻声数「一二三、四五六」，只让一和四落到手上。",
    prep: "四指微曲，手掌拢圆，手腕留出走弧线的空间。",
    bars: [["6/8", [3, 3]]],
    moves: [
      ["一二三", 0, 3, "第一音轻沉，沿浅弧向外。第二、三音只回弹。"],
      ["四五六", 3, 6, "第四音再落手，手腕往回带，五和六连起来。"],
      ["合成两拍", 0, 6, "让两个大拍等长，第二拍轻一点。"],
    ],
  },
  {
    kind: "regroup", title: "6/8 与 3/4 · 换拍", bpm: 84,
    goal: "八分音符保持等长。先打两个大拍，再打三个小拍。",
    why: "两小节各有六个八分音符。先按三加三分组，再改成二加二加二。换拍前缩短下一次回弹，让乐手预知新重音。",
    advice: "听住连续的小音，第一小节落两次，第二小节落三次。",
    prep: "指尖放松，掌心微向下。换拍时只改变回弹的时长和走向。",
    bars: [["6/8", [3, 3]], ["3/4", [2, 2, 2]]],
    moves: [
      ["两大拍", 0, 6, "先用两道弧线带过六个音，每组三音。"],
      ["三小拍", 6, 12, "同样六个音，改在第 1、3、5 音落手。"],
      ["跨小节", 3, 10, "第二个大拍回弹后，下一拍向下落，接出三拍。"],
      ["两拍换三拍", 0, 12, "听着相同的小音间隔，让重音从两组变成三组。"],
    ],
  },
  {
    kind: "five", title: "5/8 · 长短换位", bpm: 86,
    goal: "一小节挥两次。先短后长，再长后短，五个小音始终等长。",
    why: "两个八分音符组成短拍，三个组成长拍。短拍走小弧，长拍多带一个音。虎口放松，换组时手指不用加力。",
    advice: "先念「短、长｜长、短」，每个长拍多等一个小音再落手。",
    prep: "拇指放松，虎口留出小弧，手腕准备一短一长两次回弹。",
    bars: [["5/8", [2, 3]], ["5/8", [3, 2]]],
    moves: [
      ["短接长", 0, 5, "数一二、三四五，只在一和三落手。"],
      ["长接短", 5, 10, "数一二三、四五，第二次落手推迟一个小音。"],
      ["交换重心", 0, 10, "连打两小节，听清长拍从后半移到前半。"],
    ],
  },
  {
    kind: "seven", title: "7/8 · 移动重音", bpm: 90,
    goal: "在三次挥拍里，先把长拍放到末尾，再换到开头。",
    why: "七个八分音符可以排成短短长，也能排成长短短。用手腕画三拍，长拍多走一个小音，乐手就能预判下一个重音。",
    advice: "先练一、三、五落手，再换成一、四、六落手。",
    prep: "指尖并拢一些，手腕放松。短拍小转弯，长拍留足回弹。",
    bars: [["7/8", [2, 2, 3]], ["7/8", [3, 2, 2]]],
    moves: [
      ["短短长", 0, 7, "前两拍各走两个音，末拍用三个音回中。"],
      ["长短短", 7, 14, "第一拍托满三个音，随后两拍轻快转腕。"],
      ["长拍相邻", 4, 10, "小节线两边都是长拍。手腕回到第一拍，再稳稳向外带。"],
      ["完整换组", 0, 14, "右手保持三拍走向，听长拍换了位置。"],
    ],
  },
  {
    kind: "offbeat", title: "切分音 · 后半拍进入", bpm: 76,
    goal: "右手照常打四拍，左掌在第二小节第一拍的后半拍送出。",
    why: "钢琴守住正拍，弦乐从「一、和」的「和」进入，跨过第二拍延续。左手先呼吸再轻送，让乐手听见切分，右腕仍匀速回弹。",
    advice: "右手落下时默念「一」，弹起到「和」时左手向外送。",
    prep: "左手微曲停在胸前，右手准备四拍。先分开两只手的任务。",
    bars: [["4/4", [2,2,2,2]], ["4/4", [2,2,2,2]]],
    moves: [
      ["稳住正拍", 0, 6, "让右腕跟着钢琴走，左手在胸前等。"],
      ["吸气预备", 6, 8, "第四拍后半轻提左腕，右手落在下一小节第一拍。"],
      ["后半拍送出", 8, 9, "右手弹起时，左掌打开送出，听弦乐加入。"],
      ["越过第二拍", 9, 12, "让弦乐延续过第二拍，左手慢慢收回。"],
      ["两手合练", 0, 16, "数「四、和、一、和」，最后一个「和」送出左掌。"],
    ],
  },
  {
    kind: "fermata", title: "延长记号 · 收束与再起", bpm: 72,
    goal: "第三拍托住长音，收束后留一拍呼吸，再带出下一小节。",
    why: "延长记号下的时长由音乐决定。本练习把第三拍延至三拍，右手停下拍型，左掌托住声音。收束后给一拍预备，乐团才知道何时再起。",
    advice: "第三拍后不再点拍。轻收左腕结束长音，再提右腕给下一拍。",
    prep: "左掌向上，手指自然弯曲。右手准备打拍，保留提腕空间。",
    bars: [["4/4", [2,2,6,2]], ["4/4", [2,2,2,2]]],
    moves: [
      ["落到长音", 0, 4, "右手打到第三拍，左掌轻托，听见长音。"],
      ["延长", 4, 9, "左掌托稳，右腕缓缓回中，不再补拍。"],
      ["收束", 9, 10, "左指轻拢，收腕停音，右手暂时停拍。"],
      ["呼吸再起", 10, 12, "在休止中提右腕，下一小节第一拍清楚落下。"],
      ["完整乐句", 0, 20, "托住、收束、预备、再起，听弦乐怎样回应。"],
    ],
  },
  {
    kind: "suite", title: "合奏练习 · 变拍小品", bpm: 88,
    goal: "连续指挥 6/8、5/8、7/8 和 3/4，小音间隔不变。",
    why: "每个小节的第一拍给乐团共同的落点。先看下一小节的分组，再用当前拍的回弹准备下一次转向。",
    advice: "先听低音找到每小节的开头，再练五拍与七拍之间的衔接。",
    prep: "右手放在胸前，虎口留空。先看清下一小节，再决定回弹时长。",
    bars: [["6/8", [3,3]], ["5/8", [2,3]], ["7/8", [2,2,3]], ["3/4", [2,2,2]]],
    moves: [
      ["两次挥拍", 0, 11, "第一小节两拍等长，第二小节改成短接长。"],
      ["两拍换三拍", 8, 18, "长拍回中后，给出七拍的短、短、长。"],
      ["回到均分", 15, 24, "听完七拍最后三个音，换成三组等长的两音。"],
      ["完整四小节", 0, 24, "听着低音换拍，右手始终保持自然弧度。"],
    ],
  },
];

export interface AdvancedLesson extends Lesson { study: Study }
export const LANDING_WEIGHT = .55;

export const ADVANCED_LESSONS: AdvancedLesson[] = studies.map(source => {
  const division = source.kind === "compound" ? 3 : 2;
  let pulses = 0;
  const cycle = source.bars.map(([signature, groups]) => {
    const start = pulses;
    pulses += groups.reduce((sum, n) => sum + n, 0);
    return { signature, groups, start, end: pulses };
  });
  const steps = [
    { title: "手型准备", instruction: source.prep, from: 0, to: 0 },
    ...source.moves.map(([title, from, to, instruction]) => ({ title, instruction, from: from / division, to: to / division })),
  ];
  const study: Study = { kind: source.kind, cycle, pulses, division, steps, advice: source.advice };
  const both = study.kind === "offbeat" || study.kind === "fermata";
  const rubric: RubricItem[] = [
    { dimension: "ictusTiming", weight: LANDING_WEIGHT },
    { dimension: both ? "cueAccuracy" : "tempoStability", weight: 1 - LANDING_WEIGHT },
  ];
  return {
    id: "advanced-" + source.kind, title: source.title, goal: source.goal, standard: source.why, unit: 6,
    hands: both ? "both" : "right", bpm: source.bpm, study,
    points: steps.slice(1, -1).map(s => s.instruction), pitfalls: [source.advice],
    meters: [cycle[0].groups.length as Meter], music: { style: "lyric", bars: 8, dynamics: Array(8).fill(.55) },
    rubric,
  };
});

export function studyLength(study: Study, bars: number) {
  const whole = Math.floor(bars / study.cycle.length);
  const remainder = bars % study.cycle.length;
  return (whole * study.pulses + study.cycle[remainder].start) / study.division;
}

export function studySignature(study: Study) {
  return [...new Set(study.cycle.map(s => s.signature))].join(" → ");
}

/** The same continuous position drives the hands, audio, group accents and feedback. */
export function studyPosition(study: Study, beat: number, step?: LessonStep) {
  const raw = Math.max(0, beat * study.division);
  // Isolated groups stop before the next accent. A cue, release or restart
  // must actually reach its destination, including the sound on that pulse.
  const held = step && step.from < step.to && beat >= step.to - 1e-7;
  const landing = (study.kind === "offbeat" && (raw === 8 || raw === 9)) ||
    (study.kind === "fermata" && [4, 10, 12].includes(raw));
  const at = Math.max(0, raw - (held && !landing ? 1e-6 : 0));
  const round = Math.floor(at / study.pulses);
  const t = at - round * study.pulses;
  const index = study.cycle.findIndex(bar => t < bar.end);
  const bar = study.cycle[index];
  const local = t - bar.start;
  let start = 0;
  let group = 0;
  while (group < bar.groups.length - 1 && local >= start + bar.groups[group]) start += bar.groups[group++];
  const size = bar.groups[group];
  const fraction = (local - start) / size;
  const meter = bar.groups.length as Meter;
  const wrist = lessonPointAt(meter, group + fraction);
  const fermata = study.kind === "fermata" && index === 0;
  const holding = fermata && group === 2;
  const breath = fermata && group === 3;
  if (holding) {
    // Keep rising smoothly into the silent prep. A dip at the release
    // looks like another downbeat to learners and to the camera.
    wrist.x = .86 - .24 * fraction;
    wrist.y = .21 + .29 * fraction;
  } else if (breath) {
    wrist.x = .62 - .19 * fraction;
    wrist.y = .2 + .3 * (1 - fraction) + .4 * Math.sin(Math.PI * fraction);
  }
  // When the number of strokes changes, meet the next pattern at its true first point.
  const next = study.cycle[(index + 1) % study.cycle.length];
  if (group === meter - 1 && next.groups.length !== meter) {
    const begin = lessonPointAt(next.groups.length as Meter, 0);
    const end = lessonPointAt(meter, 0);
    const blend = fraction * fraction * (3 - 2 * fraction);
    wrist.x += (begin.x - end.x) * blend;
    wrist.y += (begin.y - end.y) * blend;
  }
  const spot = Math.floor(local);
  return { bar, index, absoluteBar: round * study.cycle.length + index, group, size, fraction, pulse: Math.floor(at),
    t, local, spot, start, wrist, holding, breath, meter, accent: start === spot && !breath };
}

export function studyTargets(study: Study) {
  const result: number[] = [];
  for (let pulse = 0; pulse < study.pulses; pulse++) {
    const pos = studyPosition(study, pulse / study.division);
    if (pos.accent) result.push(pulse / study.division);
  }
  return result;
}

export function studyRubric(study: Study, timing: boolean) {
  if (timing) return {
    label: "右手落拍", how: "比较每次实际落手和分组重音，检查早晚、漏拍和多打的拍子。",
    basis: study.kind === "fermata" ? "延长和呼吸期间无需补拍。" : "每组开头落一次手，组内小音由回弹带过。",
  };
  if (study.kind === "offbeat") return {
    label: "后半拍进入", how: "比较左手送出的时刻和第二小节第一拍的后半拍。", basis: study.advice,
  };
  if (study.kind === "fermata") return {
    label: "延长与收束", how: "看长音期间左手是否稳定、收腕是否对准休止。", basis: study.advice,
  };
  return { label: "分组时值", how: "比较相邻落点的时间间隔和本课的长短组合。", basis: study.advice };
}
