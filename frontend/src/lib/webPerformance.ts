import type { InstrumentRole, PracticeSpec, Project } from "./api";
import { assetUrl } from "./site";

// 网页版演奏台使用构建时写好的八小节圆舞曲。构建脚本同时检查声部和拍长。
export const concertSpec = {
  style: "waltz", meter: 3, bpm: 90, bars: 8, count_in_bars: 0, key: "D major",
  dynamics: [.4, .48, .58, .67, .8, .85, .64, .43], seed: 314,
} satisfies PracticeSpec;
const voices: [string, string, InstrumentRole][] = [
  ["violin", "小提琴", "melody"], ["strings", "弦乐", "harmony"], ["cello", "大提琴", "bass"],
  ["timpani", "定音鼓", "rhythm"], ["percussion", "打击乐", "rhythm"],
];
const { key, bpm, meter, bars } = concertSpec;

export const webPerformance: Project = {
  project_id: "web-waltz", name: "八小节圆舞曲", style_description: "圆舞曲", created_at: "",
  key, bpm, time_signature: meter + "/4", segment_duration: bars * meter * 60 / bpm,
  instruments: voices.map(([id, display_name, role]) => ({
    id, library_key: id, display_name, role, family: "", current_take_id: id,
    takes: [{
      take_id: id, task_type_used: "score", params: { bpm, key, time_signature: meter + "/4" },
      created_at: "", audio_file: id + ".wav", url: assetUrl("stage/" + id + ".wav"),
    }],
  })),
};
