import type { ConductSample } from "../camera/cameraIntentSource";
import { LANDING_WEIGHT, studyRubric, studyTargets, type Study } from "./advanced";
import { center, median, observed, stillness, type ExpressionResult } from "./expressivePractice";
import { ExpressionVoice } from "./expressionVoice";
import { beatIndexAt, type BeatGrid } from "./metronome";
import type { Point } from "./patterns";

interface Sample extends Point { at: number }
interface Phrase {
  right: number[];
  left: Sample[];
  peak?: Sample;
  event?: number;
}

const clamp = (n: number) => Math.max(0, Math.min(1, n));
const average = (a: number[]) => a.reduce((sum, n) => sum + n, 0) / a.length;
const interval = (p: Phrase, start: number, end: number) => p.left.filter(s => s.at >= start && s.at <= end);
const accuracy = (error: number, full = .1, limit = .42) => clamp((limit - Math.abs(error)) / (limit - full));
// Treat the same slight anticipation as a downbeat at both ends of a round.
const DOWNBEAT_LEAD = .16;

// Measure motion relative to the learner's own resting hand. An open hand
// alone never plays a cue. The audio and final report use the same event.
function detect(p: Phrase, offbeat: boolean, point: Sample) {
  if (p.event !== undefined) return;
  const { at, x, y } = point;
  if (offbeat && at >= 3 && at <= 5.1) {
    const rest = interval(p, 1.9, 2.9);
    if (rest.length < 3 || stillness(rest) < .4) return;
    if (y - center(rest).y >= .04 && (!p.peak || y > p.peak.y)) p.peak = point;
    const peak = p.peak;
    if (!peak || at - peak.at < .055 || at - peak.at > .9 || at < 3.8) return;
    if (peak.y - y >= .033 || peak.x - x >= .038) p.event = at;
  } else if (!offbeat && at >= 4.1 && at <= 5.65) {
    const hold = interval(p, 3, 4);
    if (hold.length < 3) return;
    const anchor = center(hold);
    if (anchor.y - y >= .048 || x - anchor.x >= .055) p.event = at;
  }
}

export type StudyResult = ExpressionResult;

/** Unlike the basic four-beat exercises, a phrase here can be 1, 2 or 4
 * bars long and include nonuniform landing intervals and deliberate rests. */
export class StudyPractice {
  private readonly duration: number;
  private readonly phrases = new Map<number, Phrase>();
  private readonly hits: number[] = [];
  private readonly voice?: ExpressionVoice;
  private readonly duet: boolean;
  private readonly offbeat: boolean;
  private recent: Point[] = [];
  private stopped = false;
  private sounding = false;
  private lastTime = -Infinity;
  status = "";

  constructor(private study: Study, private grid: BeatGrid, private bars: number, context?: AudioContext) {
    this.duration = study.pulses / study.division;
    this.offbeat = study.kind === "offbeat";
    this.duet = this.offbeat || study.kind === "fermata";
    if (this.duet && context) this.voice = new ExpressionVoice(context);
  }

  push = (sample: ConductSample) => {
    if (this.stopped || sample.t <= this.lastTime) return;
    this.lastTime = sample.t;
    const b = beatIndexAt(this.grid, sample.t);
    if (sample.beat && sample.ictus && sample.ictusAt !== null) {
      const hit = beatIndexAt(this.grid, sample.ictusAt);
      if (hit >= -DOWNBEAT_LEAD && hit <= b) this.hits.push(hit);
    }
    if (b < 0) return;
    const index = Math.floor(b / this.duration);
    if (index * this.study.cycle.length >= this.bars) return;
    const at = b - index * this.duration;
    let p = this.phrases.get(index);
    if (!p) {
      p = { left: [], right: [] };
      this.phrases.set(index, p);
      this.recent = [];
      this.sounding = false;
      this.voice?.level(0);
      this.status = "";
    }
    if (sample.beat) p.right.push(at);
    if (!this.duet) return;
    if (sample.expr) {
      const prev = p.left[p.left.length - 1];
      if (!prev || at - prev.at > .35) {
        this.recent = [];
        p.peak = undefined;
      }
      this.recent.push(sample.expr);
      if (this.recent.length > 3) this.recent.shift();
      const [a, m = a, z = m] = this.recent;
      const point = { at, x: median(a.x, m.x, z.x), y: median(a.y, m.y, z.y) };
      p.left.push(point);
      if (this.recent.length === 3) detect(p, this.offbeat, point);
    }
    const active = this.offbeat ? p.event !== undefined && at < 6
      : at >= 2 && at < 5 && p.event === undefined;
    if (active && sample.expr) {
      if (!this.sounding) this.voice?.play(index, .72);
      else this.voice?.level(.72);
      this.sounding = true;
      this.status = this.offbeat ? "弦乐已进入" : "弦乐延长";
    } else if (!active) {
      this.sounding = false;
      this.voice?.level(0);
      this.status = !this.offbeat && p.event !== undefined && at < 6 ? "弦乐已收束" : "";
    }
  };

  stop() {
    if (this.stopped) return;
    this.stopped = true;
    this.voice?.stop();
  }

  score(endedAt = this.lastTime): StudyResult | null {
    const targets = studyTargets(this.study);
    const length = this.duration;
    const end = beatIndexAt(this.grid, endedAt);
    const landings: number[] = [], spacing: number[] = [], left: number[] = [];
    const missed: string[] = [];
    let assessed = 0, extra = 0, found = 0;
    let previous: { target: number; hit: number } | undefined;
    const barsPerPhrase = this.study.cycle.length;
    for (let i = 0; i * barsPerPhrase < this.bars; i++) {
      const p = this.phrases.get(i);
      const base = i * length;
      if (base + length > end + 1e-6) break;
      const times = p?.left.map(s => s.at) ?? [];
      // At 144 BPM a 3-frame dropout at 30 fps separates observations by
      // .32 beats. Allow up to 150 ms at high tempos only if we actually
      // observed the entrance/release. Never generate a missing gesture.
      const cueGap = p?.event === undefined ? .30 : Math.max(.30, Math.min(.36, .15 * this.grid.bpm / 60));
      const rightSeen = p && observed(p.right, 0, length);
      const leftSeen = !this.duet || (observed(times, 0, length) &&
        observed(times, this.offbeat ? 3.35 : 4.25, this.offbeat ? 4.85 : 5.35, cueGap));
      if (!p || !rightSeen || !leftSeen) {
        const first = i * barsPerPhrase + 1;
        const range = barsPerPhrase === 1 ? String(first) : first + "–" + (first + barsPerPhrase - 1);
        const hand = leftSeen ? "右手" : rightSeen ? "左手" : "双手";
        missed.push("第 " + range + " 小节" + hand + "画面不连续");
        previous = undefined;
        continue;
      }
      assessed += this.study.cycle.length;
      // Adjacent targets are at least a beat apart. Disjoint matching
      // windows assign an early downbeat to the following phrase only.
      const lastPhrase = (i + 1) * this.study.cycle.length === this.bars;
      const until = base + length - (lastPhrase ? DOWNBEAT_LEAD : .42);
      const hits = this.hits.filter(t => t >= base - .42 && t < until);
      let matched = 0;
      for (const local of targets) {
        const target = base + local;
        const hit = hits.reduce((best, t) => Math.abs(t - target) < Math.abs(best - target) ? t : best, Infinity);
        const valid = Math.abs(hit - target) < .42;
        landings.push(accuracy(hit - target));
        if (valid) matched++;
        if (previous) {
          const delta = (hit - previous.hit) - (target - previous.target);
          spacing.push(valid && Number.isFinite(previous.hit) ? accuracy(delta, .105, .4) : 0);
        }
        previous = { target, hit: valid ? hit : Infinity };
      }
      found += matched;
      extra += hits.length - matched;
      if (this.duet) {
        const quality = p.event === undefined ? 0 : accuracy(p.event - (this.offbeat ? 4.5 : 5), .2, .53);
        left.push(this.offbeat ? quality : .7 * quality + .3 * stillness(interval(p, 2.2, 4.45)));
      }
    }
    if (!assessed || !found) return null;
    const penalty = landings.length / (landings.length + extra);
    const first = Math.round(100 * average(landings) * penalty);
    const second = Math.round(100 * (this.duet ? average(left) : average(spacing) * penalty));
    const good = (v: number[]) => v.filter(n => n >= .85).length;
    const detail = this.duet
      ? `${good(left)} / ${left.length} 次${this.offbeat ? "弦乐进入对准了后半拍" : "稳住长音并及时收束"}。`
      : `${good(spacing)} / ${spacing.length} 个间隔符合乐句的分组。`;
    return {
      total: Math.round(LANDING_WEIGHT * first + (1 - LANDING_WEIGHT) * second),
      evidence: `已评 ${assessed} / ${this.bars} 小节 · 命中 ${found} / ${landings.length} 拍` +
        (extra ? ` · 额外 ${extra} 拍` : "") + (missed.length ? " · " + missed[0] : "") +
        (missed.length > 1 ? `（另有 ${missed.length - 1} 处）` : ""),
      complete: assessed === this.bars,
      measures: [
        { label: studyRubric(this.study, true).label, score: first,
          detail: `${good(landings)} 次落手紧跟重音。`,
          advice: extra > landings.length - found ? studyRubric(this.study, true).basis : "先听低音，手腕落到最低点时和低音对齐。" },
        { label: studyRubric(this.study, false).label, score: second, detail, advice: this.study.advice },
      ],
    };
  }
}
