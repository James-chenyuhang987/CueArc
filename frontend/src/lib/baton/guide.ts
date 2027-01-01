import { lessonPointAt } from "../teaching/wristPatterns";
import { holdEnd, targetEnd, targetIndex, type BatonChart, type Target } from "./chart";
import { clamp01, strokePower } from "./motion";

// 约 45° 手腕转动覆盖示范区。下行动画按半个余弦走，峰值角速度为转角 × π / (2 × 时长)。
// 用与判分相同的力度模型反求高度，避免渐强练习里本来较浅的横向拍看起来反而更弱。
function height(t: Target, fallMs: number) {
  if (t.power == null) return null;
  let lo = 5, hi = 31;
  for (let i = 0; i < 7; i++) {
    const arc = (lo + hi) / 2;
    if (strokePower({ arc, speed: arc * Math.PI * 500 / fallMs }) < t.power) lo = arc;
    else hi = arc;
  }
  return hi / 45;
}

/** 音频预滚和设备延迟不能在真正的预备拍前多显示一拍。 */
export function countDown(chart: BatonChart, ms: number) {
  return ms >= 0 ? 0 : Math.min(chart.countIn, Math.ceil(-ms * chart.bpm / 60000));
}

const ease = (n: number) => .5 - .5 * Math.cos(Math.PI * n);

export function batonCue(chart: BatonChart, ms: number, i = targetIndex(chart,ms)) {
  const t = chart.targets[i], next = chart.targets[i+1];
  const period = 60000 / chart.bpm;
  const span = targetEnd(chart,i) - t.at;
  const progress = clamp01((ms - t.at) / span);
  const resume = t.hold && next && ms >= holdEnd(chart,i);
  const prepare = ms < 0 || resume || (!t.hold && next?.prepare && next.at - ms < period * .55);
  const instruction = ms < -period ? "听预备拍" : prepare ? "提腕预备" :
    t.hold && progress > .24 ? "稳住棒尖" : t.cue;
  const destination = next && (resume || (!t.hold && progress > .52)) ? next : t;
  return { instruction, destination, progress };
}

/** 指挥者视角，y 向上。分解动作、播放示范和计分时的引导共用一条时间线。 */
export function batonPointAt(chart: BatonChart, ms: number) {
  const i = targetIndex(chart,ms);
  const t = chart.targets[i], next = chart.targets[i+1];
  const start = lessonPointAt(t.meter,t.slot-1);
  const period = 60000 / chart.bpm;
  if (ms < 0) {
    const lift = clamp01(1 + ms / period);
    return { x: start.x, y: start.y + (height(t,period/2) ?? .46) * Math.sin(Math.PI * lift) ** 2 };
  }
  const span = targetEnd(chart,i) - t.at;
  const u = clamp01((ms-t.at)/span);
  if (!next) return t.hold ? start : { x: start.x, y: start.y + .19 * ease(Math.min(1,u * 2)) };

  const wait = (holdEnd(chart,i) - t.at) / span;
  const progress = clamp01((u-wait)/(1-wait));
  const peak = next.touch === "short" ? .81 : next.touch === "long" ? .42 : .56;
  const v = progress < peak ? .5 * progress / peak : .5 + .5 * (progress-peak) / (1-peak);
  const p = lessonPointAt(t.meter,t.slot-1+v);
  const end = lessonPointAt(t.meter,t.slot);
  const landing = lessonPointAt(next.meter,next.slot-1);
  const f = v * v * (3 - 2*v);
  const rise = height(next,span * (1-wait) * (1-peak));
  // 三拍子的第二拍横向幅度大。多留一点垂直回弹，慢速 7/8 的三音组也能明确地下点。
  const rebound = t.meter === 3 && t.slot === 1 ? .1 * Math.sin(Math.PI * v) ** 2 : 0;
  let y = p.y + (landing.y-end.y)*f + rebound;
  if (rise != null || next.touch) {
    const top = Math.max(start.y+.06,landing.y + (rise ?? (next.touch === "short" ? .16 : .4)));
    y = v < .5 ? start.y + (top - start.y) * ease(2*v) : top + (landing.y - top) * ease(2*v - 1);
  }
  return { x: p.x + (landing.x - end.x)*f, y };
}
