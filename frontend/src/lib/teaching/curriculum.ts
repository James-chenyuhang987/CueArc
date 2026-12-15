/**
 * 指挥教学的课程数据。
 *
 * 全部是静态内容 —— 不走后端、不需要联网、不需要摄像头。没配天琴密钥、没插摄像头的
 * 人也应该能把讲解和示范完整看完，这是「降低门槛」的最低要求。
 *
 * ## 编排依据
 *
 * 顺序取自 ConductIT（欧盟指挥教育项目）的单元划分：先把右手的图形拍型练到不用想，
 * 再谈两只手的独立性，最后才是力度与速度的变化。这个顺序不是随便排的 —— 左手要能
 * 做别的事，前提是右手已经能自己走完拍型；力度变化又建立在拍型稳定之上。
 *
 * `standard` 一栏是对教材要点的中文转述，不是原文照抄。
 */

import type { Meter } from "./patterns";
import type { PieceMusic } from "./piece";

/** 评分维度。第 5 步实现打分时按这些维度算，这里先把「本课评什么」定下来。 */
export type RubricDimension =
  | "ictusTiming"
  | "tempoStability"
  | "patternShape"
  | "ictusClarity"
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
    label: "双手独立性",
    how: "对镜看一看，左手给提示时，右手能否继续打稳拍子？",
    basis: "右手保持节拍，左手只在需要提示时动作。",
  },
  cueAccuracy: {
    label: "进入提示",
    how: "对镜看一看，能否看出你在提示哪个声部、哪一拍进入？",
    basis: "先看向要进入的声部，再用左手给预备动作。",
  },
  gesturePurpose: {
    label: "手势意图",
    how: "对镜看一看，左手的每个动作是否都有清楚的用意？",
    basis: "给完提示后，左手回到静止位置。",
  },
};

export interface RubricItem {
  dimension: RubricDimension;
  /** 本课这一项占多少权重，同一课加起来为 1。 */
  weight: number;
}

export interface Lesson {
  id: string;
  unit: 1 | 2 | 3;
  title: string;
  /** 一句话说清这节课要练成什么。 */
  goal: string;
  /** 行业标准依据（中文转述）。教学价值主要在这一栏。 */
  standard: string;
  /** 讲解要点，逐条列出。 */
  points: string[];
  /** 常见错误，写出来比只讲对的更有用。 */
  pitfalls: string[];
  /** 本课示范哪些拍型。空数组表示这一课没有图形拍型可示范（如站姿）。 */
  meters: Meter[];
  /** 练习曲与示范动画的默认速度。 */
  bpm: number;
  /**
   * 本课练习曲怎么写。
   *
   * M7e 之前这里是一段喂给音频生成模型的提示词（`practicePrompt`），要求它
   * 「BPM 必须准、要有打击乐、开头带一小节数拍」—— 三条都是**请求**，模型给不给
   * 是另一回事，所以还得配一套能量起始点检测去猜拍网格在哪。现在练习曲是自己
   * 写谱渲染的（`backend/practice.py`），这三条从请求变成了事实。
   */
  music: PieceMusic;
  rubric: RubricItem[];
}

export const UNITS: { unit: 1 | 2 | 3; title: string; summary: string }[] = [
  {
    unit: 1,
    title: "拍子怎么打",
    summary:
      "找到落点，练习二、三、四拍，再把快速三拍合成一个动作。",
  },
  {
    unit: 2,
    title: "两只手分开用",
    summary:
      "右手维持拍子，左手提示声部进入，再练弱起的预备拍。",
  },
  {
    unit: 3,
    title: "把音乐讲出来",
    summary:
      "用动作大小表达强弱，用拍点间隔表达快慢。",
  },
];

/** 一条平的力度曲线。绝大多数课不考力度，写成常量比每课抄一串数字清楚。 */
const flat = (bars: number, level = 0.6): number[] => Array.from({ length: bars }, () => level);

export const LESSONS: Lesson[] = [
  {
    id: "posture",
    unit: 1,
    title: "手位与落点",
    goal: "每次落回同一高度。",
    standard: "固定落点的高度，乐手容易看清拍子。",
    points: [
      "坐稳或站稳，肩膀放松，双肘自然下垂。",
      "手放在胸前，手指自然微曲，手腕轻点后回弹。",
    ],
    pitfalls: ["如果落点越来越高，先放松肩，再找回起始高度。"],
    meters: [],
    bpm: 84,
    music: { style: "lyric", bars: 8, dynamics: flat(8, 0.5) },
    rubric: [
      { dimension: "planeConsistency", weight: 0.6 },
      { dimension: "ictusClarity", weight: 0.4 },
    ],
  },
  {
    id: "patterns",
    unit: 1,
    title: "二、三、四拍",
    goal: "按拍号走完一小节。",
    standard: "第一拍向下，最后一拍的反弹为下一小节做准备。",
    points: [
      "跟着光点打拍，方向以你自己的左右为准。",
      "在舒服的范围内转腕，每拍落回相近的高度。",
    ],
    pitfalls: ["四拍的第二拍向左，第三拍才向右。"],
    meters: [4, 3, 2],
    bpm: 88,
    music: { style: "march", bars: 8, dynamics: flat(8) },
    rubric: [
      { dimension: "patternShape", weight: 0.4 },
      { dimension: "ictusTiming", weight: 0.25 },
      { dimension: "planeConsistency", weight: 0.2 },
      { dimension: "tempoStability", weight: 0.15 },
    ],
  },
  {
    id: "one-beat",
    unit: 1,
    title: "一小节打一拍",
    goal: "把快速三拍合成一个动作。",
    standard: "第一拍给落点，第二、三拍留在反弹里。",
    points: [
      "落手时数一，抬手时默数二、三。",
      "下一次落回蓝点，就是新小节。",
    ],
    pitfalls: ["反弹太急会提前进入下一小节。"],
    meters: [1],
    bpm: 90,
    music: { style: "waltz", bars: 24, dynamics: flat(24, 0.5) },
    rubric: [
      { dimension: "tempoStability", weight: 0.5 },
      { dimension: "ictusClarity", weight: 0.3 },
      { dimension: "ictusTiming", weight: 0.2 },
    ],
  },
  {
    id: "left-hand",
    unit: 2,
    title: "左手提示进入",
    goal: "右手稳拍，左手提示声部进入。",
    standard: "预备动作让乐手提前知道何时进入。",
    points: [
      "右手继续打四拍，先看向要进入的声部。",
      "左手在胸前轻提，在声部进入的那一拍给提示，然后放下。",
    ],
    pitfalls: ["提示进入时，留意右手是否跟着停了。"],
    // 左手要练的是「不跟着右手镜像」，右手仍然得有拍型在走，否则无从对照。
    meters: [4],
    bpm: 84,
    // 力度一路起伏，左手才有事可做
    music: { style: "lyric", bars: 8, dynamics: [0.3, 0.35, 0.55, 0.75, 0.75, 0.5, 0.4, 0.3] },
    rubric: [
      { dimension: "handIndependence", weight: 0.4 },
      { dimension: "cueAccuracy", weight: 0.3 },
      { dimension: "gesturePurpose", weight: 0.3 },
    ],
  },
  {
    id: "upbeat-start",
    unit: 2,
    title: "弱起的预备拍",
    goal: "在第一个音之前给出预备。",
    standard: "乐手根据前一拍的方向和速度判断何时进入。",
    points: [
      "先数清第一个音在第几拍。",
      "如果第四拍进入，就用第三拍的方向做预备。",
    ],
    pitfalls: ["如果预备动作总是向下，乐手容易误认成第一拍。"],
    // 弱起讲的就是「预备拍打在拍型的哪个位置」，没有拍型这一课无从谈起。
    meters: [4, 3],
    bpm: 88,
    music: { style: "march", bars: 8, dynamics: flat(8), pickup: true },
    rubric: [
      { dimension: "ictusTiming", weight: 0.5 },
      { dimension: "patternShape", weight: 0.3 },
      { dimension: "ictusClarity", weight: 0.2 },
    ],
  },

  {
    id: "dynamics",
    unit: 3,
    title: "用幅度控制力度",
    goal: "拍速相同，幅度随力度变化。",
    standard: "手腕画的弧线稍宽一些，乐手就能感到力度在增加。",
    points: [
      "渐强时逐渐放大整条轨迹，渐弱时收小。",
      "保持前后两拍间隔相同。",
    ],
    pitfalls: ["动作缩小时，落点仍要清晰。"],
    meters: [4],
    bpm: 80,
    // 八小节从极弱推到齐奏再收回来，正是本课要用拍型大小表达的东西
    music: { style: "lyric", bars: 8, dynamics: [0.12, 0.28, 0.44, 0.6, 0.78, 0.92, 0.6, 0.28] },
    rubric: [
      { dimension: "dynamicsMatch", weight: 0.5 },
      { dimension: "tempoStability", weight: 0.3 },
      { dimension: "patternShape", weight: 0.2 },
    ],
  },
  {
    id: "tempo-change",
    unit: 3,
    title: "渐慢与渐快",
    goal: "逐拍改变间隔。",
    standard: "乐手从反弹的快慢预判下一拍。",
    points: [
      "渐慢时拉长反弹，渐快时缩短反弹。",
      "动作幅度保持稳定。示范会变速，跟练曲保持定速。",
    ],
    pitfalls: ["渐慢时继续移动，避免在半空停住。"],
    meters: [4, 3],
    bpm: 84,
    // 音乐速度固定，练的是「你能不能跟住」，见本课讲解最后一条
    music: { style: "march", bars: 8, dynamics: flat(8) },
    rubric: [
      { dimension: "ictusTiming", weight: 0.4 },
      { dimension: "tempoStability", weight: 0.3 },
      { dimension: "patternShape", weight: 0.3 },
    ],
  },
];

export function findLesson(id: string | null): Lesson | null {
  if (!id) return null;
  return LESSONS.find((l) => l.id === id) ?? null;
}

export function lessonsOfUnit(unit: 1 | 2 | 3): Lesson[] {
  return LESSONS.filter((l) => l.unit === unit);
}

/** 课程列表里的序号（跨单元连续），讲解页也用它。 */
export function lessonIndex(id: string): number {
  return LESSONS.findIndex((l) => l.id === id) + 1;
}
