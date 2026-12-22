import type { FormationSection, InstrumentRole, Project } from "./api";
import { createMeterTimeline, type MeterTimeline } from "./meter";
import { assetUrl } from "./site";
import score from "./triana.json";

const { bpm, bars, meters, voices } = score;
const barSeconds = 180 / bpm; // 3/4 与 6/8 都有六个等长的八分音符。
const at = (bar: number) => (bar - 1) * barSeconds;
const duration = bars * 180 / bpm;
const time_signature = meters[1];
const meter_changes = Object.entries(meters).slice(1).map(([bar, signature]) =>
  ({ at: at(Number(bar)), time_signature: signature }));

export const triana: Project = {
  project_id: "triana", name: "特里亚纳的节庆", style_description: "Triana en fiesta", created_at: "",
  key: "G major", bpm, time_signature, meter_changes, segment_duration: duration,
  instruments: voices.map(({ id, name, role }) => ({
    id, display_name: name, library_key: id, family: "", role: role as InstrumentRole, current_take_id: id,
    takes: [{
      take_id: id, task_type_used: "score", created_at: "", params: { bpm, time_signature, meter_changes },
      audio_file: id + ".flac", url: assetUrl("assets/triana/" + id + ".flac"),
    }],
  })),
};
export const seatPan = new Map(voices.map(v => [v.id, v.pan]));
const grid = createMeterTimeline(bpm, time_signature, meter_changes, duration, "once");
const last = grid.pulses.findIndex(p => Math.abs(p.at - at(bars)) < 1e-6);
export const trianaTimeline: MeterTimeline = {
  ...grid,
  excerpt: { id: triana.project_id, first: 0, last, step: 1, start: 0,
    leadIn: barSeconds, release: grid.pulses[last + 1].at },
};

const phrases: [number, string, number, FormationSection["shape"]?][] = [
  [1, "全奏", .95], [5, "弦乐与木管", .77], [10, "木管主题", .48], [13, "弦乐回应", .29],
  [15, "小渐强", .5, "rise"], [16, "渐弱", .45, "fall"], [18, "轻奏", .26],
  [20, "双簧管", .38], [25, "长笛加入", .45], [30, "预备渐强", .29],
  [32, "渐强挑战", .67, "rise"], [34, "乐团齐奏", 1], [39, "弦乐上行", .88],
  [42, "渐弱", .48, "fall"], [44, "收拍", .3],
];
export const trianaSections = phrases.map(([bar, label, intensity, shape], i): FormationSection => ({
  id: "triana-" + bar, label, kind: "main", intensity, shape: shape ?? "flat",
  duration: at(phrases[i + 1]?.[0] ?? bars + 1) - at(bar), is_climax: bar === 34,
}));

const clamp = (value: number) => Math.max(0, Math.min(1, value));
type Palm = { x: number; y: number; spread: number };
export type CrescendoResult = { score: number; tracked: boolean };

// 用等长时间段的平均值比较动作，避免高帧率、指尖抖动或一次跳变获得满分。
export class TrianaDynamics {
  private bins = Array.from({ length: 6 }, () => ({ y: 0, open: 0, count: 0 }));
  private lastSeen = -Infinity;
  private lastUpdate = -Infinity;
  private target = .78;
  private level = .78;

  sample(seconds: number, palm: Palm, bothVisible = true) {
    const open = .65 * clamp(palm.spread) + .35 * clamp((.48 - palm.x) / .33);
    this.target = .34 + .66 * (.72 * clamp((palm.y - .22) / .48) + .28 * open);
    this.lastSeen = seconds;
    // 右手暂时出画时左手仍能调音，挑战只评价双手同时在场的部分。
    if (!bothVisible || seconds < at(32) || seconds >= at(34)) return;
    const bin = this.bins[Math.min(5, Math.floor((seconds - at(32)) / (at(34) - at(32)) * 6))];
    bin.count++;
    bin.y += (palm.y - bin.y) / bin.count;
    bin.open += (open - bin.open) / bin.count;
  }

  // 短暂遮挡时保持力度。长时间丢手再缓慢回到乐谱的基础音量。
  gain(seconds: number) {
    const missing = seconds - this.lastSeen > .4;
    const dt = Math.max(0, seconds - this.lastUpdate);
    this.lastUpdate = seconds;
    this.level += ((missing ? .78 : this.target) - this.level) * (1 - Math.exp(-dt / (missing ? .45 : .12)));
    return this.level;
  }

  result(seconds: number): CrescendoResult | null {
    if (seconds < at(34)) return null;
    const seen = this.bins.filter(bin => bin.count);
    if (seen.length < 2) return { score: 0, tracked: false };
    const first = seen[0], end = seen[seen.length - 1];
    const lift = clamp((end.y - first.y - .018) / .14);
    const open = clamp((end.open - first.open - .015) / .15);
    let steps = 0;
    for (let i = 1; i < seen.length; i++) {
      const dy = seen[i].y - seen[i - 1].y;
      steps += clamp((dy - .005) / .022);
    }
    const sustained = clamp(steps / 3);
    return { score: Math.round(50 * lift + 20 * open + 30 * sustained * lift), tracked: true };
  }
}
