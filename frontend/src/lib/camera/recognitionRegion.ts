import type { HandFrame } from "./handTracker";

export type RecognitionRegion = "full" | "left" | "right";

/** x is relative to the stage as the conductor sees it. Assign the centre line to the right. */
export function isInRegion(x: number, region: RecognitionRegion): boolean {
  return x >= 0 && x <= 1 && (region === "full" || (region === "left" ? x < 0.5 : x >= 0.5));
}

/** MediaPipe receives the original video. Both stage displays mirror it exactly once. */
export function visibleHands(frame: HandFrame, region: RecognitionRegion): HandFrame {
  if (region === "full") return frame;
  const keep = (hand: HandFrame["left"]) => hand && isInRegion(1 - hand.x, region) ? hand : null;
  return { ...frame, left: keep(frame.left), right: keep(frame.right) };
}
