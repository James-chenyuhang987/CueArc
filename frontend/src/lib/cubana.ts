import type { FormationSection, InstrumentRole, Project } from "./api";
import { createMeterTimeline, type MeterTimeline } from "./meter";
import { assetUrl } from "./site";
import score from "./cubana.json";

const { bpm, bars, meters, voices } = score;
const barSeconds = 180 / bpm; // 3/4 与 6/8 都有六个等长的八分音符。
const at = (bar: number) => (bar - 1) * barSeconds;
const duration = bars * 180 / bpm;
const time_signature = meters[1];
const meter_changes = Object.entries(meters).slice(1).map(([bar, signature]) =>
  ({ at: at(Number(bar)), time_signature: signature }));

export const cubana: Project = {
  project_id: "cubana", name: "古巴舞曲", style_description: "Cubana", created_at: "",
  key: "A major", bpm, time_signature, meter_changes, segment_duration: duration,
  instruments: voices.map(({ id, name, role }) => ({
    id, display_name: name, library_key: id, family: "", role: role as InstrumentRole, current_take_id: id,
    takes: [{
      take_id: id, task_type_used: "score", created_at: "", params: { bpm, time_signature, meter_changes },
    audio_file: id + ".flac", url: assetUrl(`assets/cubana/${id}.flac?v=orchestra1`),
    }],
  })),
};
export const seatPan = new Map(voices.map(v => [v.id, v.pan]));
const grid = createMeterTimeline(bpm, time_signature, meter_changes, duration, "once");
export const cubanaTimeline: MeterTimeline = {
  ...grid,
  excerpt: { id: cubana.project_id, first: 0, last: grid.pulses.length - 1, step: 1,
    start: 0, leadIn: barSeconds, release: duration },
};

const [from, through] = score.challenge;
export const crescendo = { start: at(from), end: at(through + 1), bars: `${from}–${through}` };
const phrases: [number, string, number, FormationSection["shape"]?][] = [
  [1, "大管与竖琴", .3], [2, "轻托", .46, "rise"], [3, "回声", .3],
  [from - 1, "准备渐强", .27], [from, "渐强 · p → mf", .68, "rise"],
  [through + 1, "应答", .68], [8, "高音回落", .38, "fall"], [9, "轻托", .52, "rise"],
  [10, "渐弱", .34, "fall"], [11, "回声", .28], [12, "木管应答", .65],
  [13, "放松", .42], [15, "渐弱", .33, "fall"], [16, "主题重现", .31],
  [17, "再渐强", .59, "rise"], [18, "回声", .32], [19, "双簧管接唱", .66],
  [21, "轻托", .7, "rise"], [22, "应答", .7], [23, "高音回落", .47, "fall"],
  [24, "木管与弦乐", .48], [26, "收束", .22, "fall"],
];
export const cubanaSections = phrases.map(([bar, label, intensity, shape], i): FormationSection => ({
  id: "cubana-" + bar, label, kind: "main", intensity, shape: shape ?? "flat",
  duration: at(phrases[i + 1]?.[0] ?? bars + 1) - at(bar), is_climax: bar === through + 1,
}));
