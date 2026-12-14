import type { HandFrame, HandPoint } from "../camera/handTracker";

export const HAND_GAP_MS = 360;
type Side = "left" | "right";
type Selection = { beat: HandPoint | null; harmony: HandPoint | null; restart: boolean };

const otherSide = (side: Side): Side => side === "right" ? "left" : "right";
const distance = (a: HandPoint, b: HandPoint) => Math.hypot(a.x - b.x, a.y - b.y);

/** Keep following the same palm if MediaPipe briefly changes its handedness label. */
export class PlayingHandTracker {
  private side: Side = "right";
  private beat: HandPoint | null = null;
  private harmony: HandPoint | null = null;
  private seenAt = -Infinity;
  private missed = false;

  reset(): void {
    this.side = "right";
    this.beat = null;
    this.harmony = null;
    this.seenAt = -Infinity;
    this.missed = false;
  }

  update(frame: HandFrame): Selection {
    const elapsed = frame.t - this.seenAt;
    const restart = this.beat !== null && (elapsed > HAND_GAP_MS || elapsed < 0);
    if (restart) this.reset();

    let side: Side = frame.right ? "right" : "left";
    const previousBeat = this.beat;
    if (previousBeat) {
      const score = (candidate: Side): number => {
        const hand = frame[candidate];
        if (!hand) return Infinity;
        const movement = distance(hand, previousBeat);
        // A fast downbeat can cross much of the image between frames. After
        // an occlusion or label change require a nearby palm to resume.
        const continuous = !this.missed && candidate === this.side && elapsed <= 170;
        const radius = continuous
          ? Math.min(0.55, 0.08 + 0.0048 * elapsed)
          : Math.min(0.21, 0.075 + 0.0017 * elapsed);
        if (movement > radius) return Infinity;
        const other = frame[otherSide(candidate)];
        if (this.harmony && !other && distance(hand, this.harmony) + 0.035 < movement) return Infinity;
        const otherMovement = this.harmony && other ? Math.min(0.25, distance(other, this.harmony)) : 0;
        return movement + 0.5 * otherMovement + (candidate === this.side ? 0 : 0.04);
      };
      const right = score("right");
      const left = score("left");
      if (!Number.isFinite(Math.min(right, left))) {
        this.missed = true;
        return { beat: null, harmony: null, restart };
      }
      side = right <= left ? "right" : "left";
    }

    const beat = frame[side];
    if (!beat) return { beat: null, harmony: null, restart };
    const other = frame[otherSide(side)];
    // Drop an ambiguous or discontinuous harmony sample so the UI starts
    // measuring the next lift from a fresh baseline.
    const canCue = other && distance(beat, other) > 0.06 &&
      (!this.harmony || distance(other, this.harmony) < 0.42);
    this.side = side;
    this.beat = beat;
    this.harmony = other;
    this.seenAt = frame.t;
    this.missed = false;
    return { beat, harmony: canCue ? other : null, restart };
  }
}
