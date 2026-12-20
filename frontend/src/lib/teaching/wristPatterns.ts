import { PATTERNS, patternPointAt, type BeatPattern, type Meter } from "./patterns";

/**
 * 徒手示范和摄像头引导。让各拍落在相近的高度，腕部小幅回弹，
 * 只在回到一之前稍多提一点。手绘画板仍保留展开的纸面图式。
 */
export const WRIST_PATTERNS: Record<Meter, BeatPattern> = {
  1: PATTERNS[1],
  2: {
    ...PATTERNS[2],
    ictus: [{ x: .42, y: .20 }, { x: .73, y: .28 }],
    rebound: [{ x: .54, y: .44 }, { x: .45, y: .73 }],
  },
  3: {
    ...PATTERNS[3],
    ictus: [{ x: .41, y: .20 }, { x: .83, y: .21 }, { x: .55, y: .29 }],
    rebound: [{ x: .57, y: .43 }, { x: .76, y: .47 }, { x: .43, y: .73 }],
  },
  4: {
    ...PATTERNS[4],
    ictus: [{ x: .43, y: .20 }, { x: .12, y: .21 }, { x: .86, y: .21 }, { x: .55, y: .29 }],
    rebound: [{ x: .36, y: .44 }, { x: .47, y: .39 }, { x: .76, y: .47 }, { x: .44, y: .73 }],
  },
};

/** 课堂、摄像头引导和关卡示范共用同一条轨迹。 */
export const LESSON_PATTERNS: Record<Meter, BeatPattern> = {
  ...WRIST_PATTERNS,
  2: {
    meter: 2,
    curve: "swing",
    ictus: [{ x: .43, y: .23 }, { x: .57, y: .23 }],
    rebound: [{ x: .82, y: .61 }, { x: .18, y: .61 }],
    mnemonic: ["下沉", "轻带"],
    strokes: ["向右带", "向左回"],
  },
  3: {
    ...WRIST_PATTERNS[3],
    ictus: [{ x: .29, y: .22 }, { x: .78, y: .23 }, { x: .50, y: .29 }],
    rebound: [{ x: .53, y: .36 }, { x: .69, y: .57 }, { x: .35, y: .72 }],
  },
  4: {
    ...WRIST_PATTERNS[4],
    mnemonic: ["下", "内", "外", "上"],
  },
};

/** 课程示范和跟练使用同一个位置函数。每个整拍都是拍点，半拍到达回弹顶点。 */
export function lessonPointAt(meter: Meter, beat: number) {
  const pattern = LESSON_PATTERNS[meter];
  if (meter > 1) return patternPointAt(pattern, beat);
  const bottom = pattern.ictus[0], top = pattern.rebound[0];
  const angle = (beat % 1) * 2 * Math.PI;
  const rise = (1 - Math.cos(angle)) / 2;
  return {
    x: bottom.x + (top.x - bottom.x) * rise - .05 * Math.sin(angle),
    y: bottom.y + (top.y - bottom.y) * rise,
  };
}

/** 最后一挥在回弹顶点之后转向下个拍号的第一拍，避免半途换拍时光点横跳。 */
export function guidePointAt(meter: Meter, beat: number, landingMeter?: Meter) {
  const point = lessonPointAt(meter, beat);
  if (!landingMeter) return point;
  const index = Math.floor(beat);
  const phase = beat - index;
  const u = Math.max(0, phase * 2 - 1);
  const original = lessonPointAt(meter, index + 1);
  const landing = lessonPointAt(landingMeter, 0);
  // 截短小节时原本可能只是浅浅的弱拍。略提腕给新强拍留出预备幅度。
  const lift = Math.max(0, .61 - LESSON_PATTERNS[meter].rebound[index % meter].y);
  const w = u * u * (3 - 2 * u);
  return {
    x: point.x + (landing.x - original.x) * w,
    y: point.y + (landing.y - original.y) * w + lift * Math.sin(phase * Math.PI) ** 2,
  };
}
