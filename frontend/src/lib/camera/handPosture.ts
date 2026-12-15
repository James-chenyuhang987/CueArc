type Landmark = { x: number; y: number; z: number };
export type HandPosture = "张掌" | "半握" | "握拳";

const distance = (a: Landmark, b: Landmark) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** Finger reach relative to bone length, measured in MediaPipe world coordinates. */
export function handPosture(points: readonly Landmark[] | undefined): HandPosture | undefined {
  if (!points || points.length < 21) return undefined;
  let straight = 0, curled = 0;
  for (const base of [5, 9, 13, 17]) {
    const [knuckle, middle, end, tip] = points.slice(base, base + 4);
    const length = distance(knuckle, middle) + distance(middle, end) + distance(end, tip);
    const reach = distance(knuckle, tip) / length;
    if (!Number.isFinite(reach)) return undefined;
    if (reach >= 0.93) straight++;
    if (reach <= 0.73) curled++;
  }
  if (straight >= 3) return "张掌";
  if (curled >= 3) return "握拳";
  return "半握";
}

/** Describe the visible fingers without inferring musical intent from a static pose. */
export function poseLabel(pose: HandPosture) {
  return { 张掌: "手指舒展", 半握: "手指微曲", 握拳: "五指收拢" }[pose];
}
