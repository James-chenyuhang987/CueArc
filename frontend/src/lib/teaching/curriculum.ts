/** 课程按学习顺序排列。动作说明、示范和试听都可离线使用。 */
import { expressiveLabel, expressiveRubric } from "./expressivePractice";
import { ADVANCED_LESSONS, studyRubric, type Study } from "./advanced";
import type { Meter } from "./patterns";
import type { PieceMusic } from "./piece";

/** 评分维度。第 5 步实现打分时按这些维度算，这里先把「本课评什么」定下来。 */
export type RubricDimension =
  | "ictusTiming"
  | "tempoStability"
  | "patternShape"
  | "ictusClarity"
  | "articulationContrast"
  | "planeConsistency"
  | "dynamicsMatch"
  | "handIndependence"
  | "cueAccuracy"
  | "gesturePurpose";

export const DIMENSIONS: Record<RubricDimension, { label: string; how: string; basis: string }> = {
  ictusTiming: {
    label: "拍点准确度",
    how: "看每次落手与音乐相差多久、有几拍对上，以及偏差是否稳定。",
    basis: "落点和声音同时出现，乐手就容易跟上。",
  },
  tempoStability: {
    label: "速度稳定性",
    how: "比较各小节的拍速、前后段的变化，以及你的平均速度与曲速的差距。",
    basis: "保持每小节用时一致，乐手就能预判下一拍。",
  },
  patternShape: {
    label: "拍型准确度",
    how: "比较每小节的手势走向和示范轨迹。",
    basis: "按拍号改变方向，让乐手看清当前是第几拍。",
  },
  ictusClarity: {
    label: "拍点清晰度",
    how: "看落点附近的手速变化是否足够明显。",
    basis: "落手前稍加速，到达拍点后回弹。",
  },
  articulationContrast: {
    label: "回弹对比", how: "比较相邻两小节的手腕起伏，看看断奏时回弹有没有收小。",
    basis: "连奏时连贯带过，断奏时缩小弧线，保持原速。",
  },
  planeConsistency: {
    label: "落点高度",
    how: "看各拍落点的高度差，相对于整条拍型有多大。",
    basis: "想象胸前有一个水平面，每拍都落回这个高度。",
  },
  dynamicsMatch: {
    label: "力度变化",
    how: "比较每小节的挥拍幅度与音乐力度。力度平稳时，看幅度能否保持一致。",
    basis: "渐强时稍微放宽弧线，渐弱时逐渐收小。手留在画面里就好。",
  },
  handIndependence: {
    label: "双手独立性", how: "左手有自己的任务，右手保持稳定的四拍。",
    basis: "给提示时，右手照常走完这一拍。",
  },
  cueAccuracy: {
    label: "进入时机", how: "比较左手送出提示的时刻与下一小节第一拍。",
    basis: "提前一拍轻提手腕，留出呼吸的时间。",
  },
  gesturePurpose: {
    label: "预备与收回", how: "看左手能否从放松过渡到预备，并在给完提示后回位。",
    basis: "手掌始终摊开，乐手就很难判断何时加入。",
  },
};

export interface RubricItem {
  dimension: RubricDimension;
  /** 本课这一项占多少权重，同一课加起来为 1。 */
  weight: number;
}

export type Unit = 1 | 2 | 3 | 4 | 5;
export interface Lesson {
  id: string;
  unit: Unit | 6;
  study?: Study;
  hands: "right" | "left" | "both";
  title: string;
  goal: string;
  standard: string;
  points: string[];
  pitfalls: string[];
  meters: Meter[];
  bpm: number;
  music: PieceMusic;
  rubric: RubricItem[];
}

export const UNITS: { unit: Unit; title: string; summary: string }[] = [
  { unit: 1, title: "掌握节奏", summary: "四拍起步，听懂不同的重音。" },
  { unit: 2, title: "认识左手", summary: "让弦乐加入、起伏和结束。" },
  { unit: 3, title: "双手配合", summary: "右手稳拍，左手带领声部。" },
  { unit: 4, title: "进阶表达", summary: "用速度和触感塑造乐句。" },
  { unit: 5, title: "毕业演出", summary: "独立完成一首十六小节的作品。" },
];

const music = (style: PieceMusic["style"], bars = 8): PieceMusic =>
  ({ style, bars, dynamics: Array(bars).fill(.55) });

const patternRubric: RubricItem[] = [
  { dimension: "patternShape", weight: .35 }, { dimension: "ictusTiming", weight: .3 },
  { dimension: "planeConsistency", weight: .15 }, { dimension: "tempoStability", weight: .2 },
];

function expressive(id: string, unit: 2 | 3 | 5, title: string, goal: string, standard: string,
  points: string[], pitfall: string, bpm = 80): Lesson {
  const track = music("lyric", unit === 5 ? 16 : 8);
  if (id.includes("dynamics")) track.dynamics = track.dynamics.map((_, i) => i % 2 ? .88 : .22);
  return { id, unit, hands: unit === 2 ? "left" : "both", title, goal, standard, points, pitfalls: [pitfall],
    meters: [4], bpm, music: track, rubric: expressiveRubric(id) };
}

export const LESSONS: Lesson[] = [
  {
    id: "patterns", unit: 1, hands: "right", title: "四拍 · 建立节奏",
    goal: "四指微曲，虎口留空。在胸前打出强、弱、次强、弱。",
    standard: "第一拍定重心，第三拍稍有分量，第四拍回升，带向下一小节。",
    points: ["双肩放松，手指自然微曲。手腕向下轻点，随即回弹。",
      "第二拍向内，第三拍向外，第四拍回升。跟着低音找到下一拍。"],
    pitfalls: ["手腕走小弧线，落点保持在相近高度。"],
    meters: [4], bpm: 80, music: music("march"), rubric: patternRubric,
  },
  {
    id: "two-beat", unit: 1, hands: "right", title: "二拍 · 感受推进",
    goal: "放松拇指，手腕沿浅弧左右摆动，打出一强一弱。",
    standard: "先听四拍中的第一、三拍，再跟二拍进行曲感受一强一弱。",
    points: ["第一拍下沉，沿浅弧带向外侧。", "第二拍轻点，手腕弹回起点。"],
    pitfalls: ["左右摆动时也要有落点，别把两拍滑成一拍。"],
    meters: [2], bpm: 88, music: music("march", 12), rubric: patternRubric,
  },
  {
    id: "three-beat", unit: 1, hands: "right", title: "三拍 · 感受流动",
    goal: "掌心微拢，跟着圆舞曲的一强两弱画出三角形。",
    standard: "第一拍落下后，两个轻拍把音乐带回新的第一拍。",
    points: ["下落、向外、回升，转弯时手腕放松。", "心里数一、二、三，让最后一拍接住下一小节。"],
    pitfalls: ["别把第三拍的回升拖成第四拍。"],
    meters: [3], bpm: 96, music: music("waltz"), rubric: patternRubric,
  },
  {
    id: "one-beat", unit: 1, hands: "right", title: "一拍 · 控制律动",
    goal: "手指放松，心里数三拍，一小节只落手一次。",
    standard: "快速圆舞曲可以按整小节指挥。速度数字表示每分钟的大拍数。",
    points: ["数一时轻落，二、三留在一次回弹里。", "手指放松，下一次落手对准新小节。"],
    pitfalls: ["若连续点了三下，试着把二、三交给伴奏。"],
    meters: [1], bpm: 64, music: music("waltz", 24),
    rubric: [{ dimension: "tempoStability", weight: .4 }, { dimension: "ictusClarity", weight: .25 },
      { dimension: "ictusTiming", weight: .35 }],
  },
  expressive("left-hand", 2, "提示进入", "右手休息，左手从微曲到展掌，请弦乐加入。",
    "第四拍给乐手留出呼吸的时间，弦乐在下一小节开头加入。",
    ["第三拍看向弦乐，第四拍轻提手腕。", "下一拍向外轻送，听见弦乐后放松回位。"],
    "左手在胸前轻送即可，保持一个手型不会重复触发。", 72),
  expressive("left-dynamics", 2, "渐强与渐弱", "左掌向上托起，弦乐渐强。翻掌放低，弦乐渐弱。",
    "平稳的高度变化让长音逐渐变强，再慢慢退回。",
    ["掌心微托，用四拍缓慢抬起。", "翻转掌心，用四拍轻轻放低。"],
    "把动作分给四拍，留出渐变的空间。", 72),
  expressive("left-release", 2, "延续与结束", "左掌轻托，让弦乐延续。指尖轻拢，收住句尾。",
    "稳定的掌心让长音延续，小而明确的收束让乐手一起停下。",
    ["左手托住，在胸前保持稳定。", "第二小节第四拍收腕放低，听弦乐停止。"],
    "收束之前别急着放下左手。", 76),
  expressive("independence", 3, "双手独立", "左手自然停在胸前，右手继续打四拍。",
    "左手保持安静，可以让下一次提示更清楚。",
    ["两手都留在镜头里。", "右手下、内、外、上，左手保持放松。"], "左手无需跟着打拍。"),
  expressive("duet-cue", 3, "声部进入", "左掌轻送，让弦乐加入，右手继续打拍。",
    "右手让全团同步，左手单独邀请弦乐。",
    ["右手打稳四拍，左手第四拍轻提。", "下一拍左手送出，右手照常落拍。"], "左手回位时，留意右手的第二拍。"),
  expressive("dynamics", 3, "力度表达", "右手等速，左掌上托渐强、下压渐弱。",
    "把速度交给右手，左手就能独立塑造乐句。",
    ["右手在胸前稳定打拍。", "左手用四拍抬起，再用四拍放低。"], "渐强时别跟着加速。"),
  expressive("ensemble", 3, "完整指挥", "右手打两小节，左手展掌、轻托、收拢，带出完整乐句。",
    "明确的预备和收束，让弦乐的起止与伴奏对齐。",
    ["第一小节第四拍预备，下一拍让弦乐加入。", "托住旋律，到第二小节第四拍收束，右手继续。"],
    "收束只交给左手，钢琴仍在继续。", 84),
  {
    id: "upbeat-start", unit: 4, hands: "right", title: "弱起与预备拍",
    goal: "手腕轻提，指尖轻送，把第一个音带到弱拍上。", standard: "乐手从预备动作里读出第一个音的速度。",
    points: ["找到第一个音，提前一拍轻提。", "带出弱拍，再落向强拍。"], pitfalls: ["让弱起轻一些，给下一拍留出重心。"],
    meters: [4, 3], bpm: 88, music: { ...music("march"), pickup: true },
    rubric: [{ dimension: "ictusTiming", weight: .5 }, { dimension: "patternShape", weight: .3 },
      { dimension: "ictusClarity", weight: .2 }],
  },
  {
    id: "tempo-change", unit: 4, hands: "right", title: "渐快与渐慢",
    goal: "指尖保持微曲，用两小节放慢，再用两小节回到原速。", standard: "回弹用时的变化让乐手预判下一拍。",
    points: ["拉长两拍之间的弧线用时。", "保持幅度，再逐拍缩短间隔。"], pitfalls: ["慢下来时也要让手腕持续移动。"],
    meters: [4, 3], bpm: 96, music: music("march"),
    rubric: [{ dimension: "ictusTiming", weight: .6 }, { dimension: "patternShape", weight: .4 }],
  },
  {
    id: "articulation", unit: 4, hands: "right", title: "连奏与断奏",
    goal: "连奏时指尖放松，断奏时稍稍靠拢，拍速保持不变。", standard: "连奏时手腕连续带过，断奏时落点短而有弹性。",
    points: ["第一小节平滑衔接每一拍。", "第二小节缩小回弹，清楚地分开四个短音。"],
    pitfalls: ["断奏只改变触感，节拍仍然均匀。"], meters: [4], bpm: 84, music: music("lyric"),
    rubric: [{ dimension: "articulationContrast", weight: .4 }, { dimension: "tempoStability", weight: .3 },
      { dimension: "ictusTiming", weight: .3 }],
  },
  expressive("finale", 5, "毕业演出 · 晨光", "独立指挥十六小节的钢琴与弦乐。",
    "每两个小节构成一次问答。让钢琴先唱，弦乐回应，最后一起结束。",
    ["右手维持四拍，每逢奇数小节末拍用左手预备。", "偶数小节第一拍引入弦乐，托住长音，第四拍收束。"],
    "最后一次收束后，让双手都回到放松的位置。", 88),
];

export function rubricInfo(lesson: Lesson, key: RubricDimension) {
  if (lesson.study) return studyRubric(lesson.study, key === "ictusTiming");
  const base = DIMENSIONS[key];
  if (lesson.hands === "right") return base;
  const label = expressiveLabel(lesson.id, key);
  const custom = { ...base, label };
  if (key === "dynamicsMatch" || (lesson.id.includes("dynamics") && key === "gesturePurpose"))
    return { label, how: "比较左手抬起、放低的时机与连续性。", basis: "用一小节渐强，再用一小节渐弱。" };
  if (lesson.id === "left-release" || (key === "gesturePurpose" && ["ensemble","finale"].includes(lesson.id)))
    return { label, how: "观察托住长音的稳定程度和收束时刻。", basis: "在第二小节的第四拍放低左手。" };
  if (key === "tempoStability") return { label, how: "比较右手落点和伴奏的拍点。", basis: "左手动作时，右手继续打拍。" };
  return custom;
}

export function findLesson(id: string | null): Lesson | null {
  return LESSONS.find(l => l.id === (id === "posture" ? "patterns" : id))
    ?? ADVANCED_LESSONS.find(l => l.id === id) ?? null;
}

export function lessonsOfUnit(unit: Unit): Lesson[] {
  return LESSONS.filter(l => l.unit === unit);
}

export function lessonIndex(id: string): number {
  return LESSONS.findIndex(l => l.id === id) + 1;
}
