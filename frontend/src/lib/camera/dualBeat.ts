import type { ConductIntent } from "../gesture";
import type { Point } from "../teaching/patterns";
import { ConductingModel } from "./conductingModel";
import { STALE_FRAME_MS, type HandFrame } from "./handTracker";

export const sides = ["left", "right"] as const;
export type BeatSide = typeof sides[number];
export type DualSample = Record<BeatSide, { beat: Point; ictusAt: number | null } | null>;

/** 两边分别回看腕部拐点。不能把另一只手当表情手，也不能用它填补空帧。 */
class BeatTracker {
  readonly model: ConductingModel;
  private seen = -Infinity;

  constructor(private side: BeatSide) {
    this.model = new ConductingModel({ liveScoring: true, strictHands: true, swapHands: side === "left" });
  }

  reset() {
    const active = Number.isFinite(this.seen);
    this.seen = -Infinity;
    this.model.reset();
    return active;
  }

  read(frame: HandFrame, t: number, excluded: boolean, lost: (side: BeatSide) => void) {
    const hand = frame[this.side];
    if ((excluded || frame.t - this.seen >= STALE_FRAME_MS) && Number.isFinite(this.seen)) {
      this.reset();
      lost(this.side);
    }
    if (!hand) return null;
    this.seen = frame.t;
    const previous = this.model.lastIctusAt;
    const intent = this.model.read({ t, left: null, right: null, [this.side]: hand });
    const at = this.model.lastIctusAt;
    return { intent, sample: { beat: this.model.lastView.beat!, ictusAt: at > previous ? at : null } };
  }
}

export class DualBeat {
  readonly left = new BeatTracker("left");
  readonly right = new BeatTracker("right");

  setBaseBpm(bpm: number) {
    for (const side of sides) this[side].model.setBaseBpm(bpm);
  }

  reset() {
    for (const side of sides) this[side].reset();
  }

  read(frame: HandFrame, raw: HandFrame, t: number, lost: (side: BeatSide) => void) {
    const left = this.left.read(frame, t, !!raw.left && !frame.left, lost);
    const right = this.right.read(frame, t, !!raw.right && !frame.right, lost);
    if (!left && !right) return null;
    // 音乐只接收一次混音。较大动作决定力度，停住一只手不会把另一手的音量折半。
    const intent: ConductIntent = { ...(right ?? left)!.intent };
    if (left && right) {
      intent.effort = Math.max(left.intent.effort, right.intent.effort);
      intent.density = Math.max(left.intent.density, right.intent.density);
      intent.beatPulse = Math.max(left.intent.beatPulse, right.intent.beatPulse);
      intent.stillness = Math.min(left.intent.stillness, right.intent.stillness);
    }
    return { intent, dual: { left: left?.sample ?? null, right: right?.sample ?? null } };
  }
}
