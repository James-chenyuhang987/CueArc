import { sides, type BeatSide, type DualSample } from "./camera/dualBeat";
import { ConductJudge, TRACK_GAP_MS, type JudgingFrame, type Verdict } from "./conductJudge";
import type { MeterTimeline } from "./meter";

export interface HandFeedback {
  tracked: boolean;
  visible: boolean;
  verdict: Verdict | null;
}

export type DualFeedback = Record<BeatSide, HandFeedback>;
const initial = (): HandFeedback => ({ tracked: false, visible: false, verdict: null });
export const emptyFeedback = (): DualFeedback => ({ left: initial(), right: initial() });

/** 两手各自跟踪和判分，共用一条音乐时钟。同一拍只驱动一次舞台闪光。 */
export class DualJudge {
  private judges: Record<BeatSide, ConductJudge>;
  private seen = { left: -Infinity, right: -Infinity };
  private shown = { left: -Infinity, right: -Infinity };
  private played = { left: -Infinity, right: -Infinity };
  private flashed = -1;
  private lead: BeatSide = "right";
  feedback = emptyFeedback();

  constructor(timeline: MeterTimeline) {
    this.judges = { left: new ConductJudge(timeline, true), right: new ConductJudge(timeline, true) };
  }

  get tempoRatio() { return this.judges[this.lead].tempoRatio; }

  private update(side: BeatSide, changes: Partial<HandFeedback>) {
    this.feedback = { ...this.feedback, [side]: { ...this.feedback[side], ...changes } };
  }

  pause(side?: BeatSide) {
    if (!side) {
      const lead = this.lead;
      for (const hand of sides) this.pause(hand);
      this.lead = lead;
      return;
    }
    this.judges[side].pause();
    this.played[side] = this.seen[side] = -Infinity;
    const other = side === "left" ? "right" : "left";
    if (side === this.lead && Number.isFinite(this.played[other])) this.lead = other;
    if (this.feedback[side].tracked) this.update(side, { tracked: false, visible: false });
  }

  expire(now: number) {
    for (const side of sides) {
      const state = this.feedback[side];
      if (state.tracked && now - this.seen[side] > TRACK_GAP_MS) this.pause(side);
      else if (state.visible && now - this.shown[side] > 1600) this.update(side, { visible: false });
    }
  }

  sample(frame: JudgingFrame, hands: DualSample, point: (t: number) => JudgingFrame) {
    this.expire(frame.t);
    let flash = false;
    for (const side of sides) {
      const hand = hands[side];
      if (!hand) continue;
      this.seen[side] = frame.t;
      const x = side === "left" ? 1 - hand.beat.x : hand.beat.x;
      const stroke = hand.ictusAt == null ? undefined : point(hand.ictusAt);
      const results = this.judges[side].sample({ ...frame, x }, stroke);
      const verdict = results[results.length - 1];
      if (!verdict) {
        if (!this.feedback[side].tracked) this.update(side, { tracked: true });
        continue;
      }
      this.shown[side] = frame.t;
      this.update(side, { tracked: true, verdict, visible: true });
      if (verdict.offsetMs == null) continue;
      this.played[side] = verdict.serial;
      if (verdict.serial > this.flashed) {
        this.flashed = verdict.serial;
        flash = true;
      }
    }
    // 分别估速，绝不把左右手的时间差当作拍长。右手稳定领拍，缺席时左手接续。
    const { left, right } = this.played;
    if (Number.isFinite(Math.max(left, right))) {
      this.lead = right >= left - 1 ? "right" : "left";
    }
    return flash;
  }
}
