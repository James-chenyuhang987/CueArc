/** Web Audio 的变速曲线。为摄像头保留近期历史，确认拍点时回查真实转折时刻。 */
export const RATE_GLIDE_SECONDS = .1;

interface Ramp {
  at: number;
  seconds: number;
  from: number;
  to: number;
  delay: number;
}

export class PlaybackClock {
  private ramps: Ramp[] = [];

  reset(start: number) {
    this.ramps = [{ at: start, seconds: 0, from: 1, to: 1, delay: 0 }];
  }

  private state(at: number) {
    if (!this.ramps.length) return { seconds: 0, rate: 1, delay: 0 };
    let i = this.ramps.length - 1;
    while (i > 0 && this.ramps[i].at > at) i--;
    const r = this.ramps[i];
    // 起播前允许负值，避免把设备延迟期间的挥手全算成正中第一拍。
    const dt = at - r.at;
    const ramp = Math.max(0, Math.min(dt, RATE_GLIDE_SECONDS));
    const rate = r.from + (r.to - r.from) * ramp / RATE_GLIDE_SECONDS;
    const seconds = r.seconds + ramp * (r.from + rate) / 2 + (dt - ramp) * rate;
    // 移调器平均延迟为半个 80 ms 窗口，直通时为 0。随变速缓慢过渡，
    // 避免刚跨过直通阈值就回退 40 ms，同一个换拍点在屏幕上闪两次。
    const target = Math.abs(1 / r.to - 1) >= .002 ? .04 : 0;
    const delay = r.delay + (target - r.delay) * ramp / RATE_GLIDE_SECONDS;
    return { seconds, rate, delay };
  }

  read(at: number, pitchShift = false) {
    const point = this.state(at);
    const { seconds, rate } = pitchShift && point.delay > 0 ? this.state(at - point.delay) : point;
    return { seconds, rate };
  }

  change(now: number, to: number) {
    const last = this.ramps[this.ramps.length - 1];
    if (!last || last.to === to || !Number.isFinite(to) || to <= 0) return null;
    const at = Math.max(last.at, now);
    const { seconds, rate: from, delay } = this.state(at);
    if (at === last.at) this.ramps.pop();
    this.ramps.push({ at, seconds, from, to, delay });
    while (this.ramps.length > 2 && this.ramps[1].at < at - 3) this.ramps.shift();
    return { at, from, to };
  }
}
