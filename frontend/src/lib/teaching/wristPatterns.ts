import { PATTERNS, type BeatPattern, type Meter } from "./patterns";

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
