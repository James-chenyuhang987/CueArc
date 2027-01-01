import type { ConductSample, IntentSource } from "../intentSource";
import type { ConductIntent } from "../gesture";
import { baton, ready, deviceHint, type BatonDevice } from "./device";
import { strokePower } from "./motion";

/** 保留原始转折时刻。位置只表达校准后的相对转角，不合成另一只手。 */
export class BatonIntentSource implements IntentSource {
  readonly kind = "baton";
  private release?: () => void;
  private interrupted = false;
  private intent?: (intent: ConductIntent) => void;
  private sample?: (sample: ConductSample) => void;
  private beatMs = 600;

  constructor(private device: BatonDevice = baton) {}

  get disconnected() { return this.interrupted || !ready(this.device.snapshot()); }
  setBaseBpm(bpm: number) { this.beatMs = 60000 / Math.max(1, bpm); }
  onIntent(cb: (intent: ConductIntent) => void) { this.intent = cb; }
  onSample(cb: (sample: ConductSample) => void) { this.sample = cb; }
  onHit(accent: boolean) { this.device.vibrate(accent ? "accent" : "light"); }

  async start() {
    if (!ready(this.device.snapshot())) throw new Error(deviceHint(this.device.snapshot()));
    this.release?.();
    this.interrupted = false;
    this.device.resetSwing();
    // 演奏每 50 ms 检查一次连接。即使同一包立即恢复了体感，也不能悄悄续上这一轮。
    const stopWatching = this.device.subscribe(() => {
      if (!ready(this.device.snapshot())) this.interrupted = true;
    });
    let previous = -Infinity, lastBeat = -Infinity;
    const stopReading = this.device.onFrame(f => {
      if (this.disconnected || (!f.stroke && f.t - previous < 15)) return;
      previous = f.t;
      if (f.stroke) lastBeat = f.stroke.at;
      const intent: ConductIntent = {
        effort: .38 + .62 * f.effort, beatPulse: Math.exp(-(f.t - lastBeat) / (this.beatMs * .3)),
        tempoRatio: 1, density: f.effort, stillness: 1 - Math.min(1, f.speed / 20), expression: null,
        emphasis: { melody: 1 - f.x, harmony: .5, bass: f.x },
      };
      this.sample?.({
        t: f.t, intent, beat: { x: f.x, y: f.y }, beatSide: "right", expr: null,
        ictus: !!f.stroke, ictusAt: f.stroke?.at ?? null,
        batonPower: f.stroke ? strokePower(f.stroke) : undefined,
      });
      this.intent?.(intent);
    });
    this.release = () => { stopWatching(); stopReading(); };
  }

  stop() {
    this.release?.();
    this.release = this.intent = this.sample = undefined;
    this.device.stopVibration();
  }
}
