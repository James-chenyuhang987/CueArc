import type { Meter } from "./patterns";

export interface LessonFilm {
  id: string;
  teacher: string;
  focus: string;
}

// Public classroom players only. Keep the clip chosen by the meter, not by the animation step.
const slatkin = (id: string, focus: string): LessonFilm => ({ id, teacher: "Leonard Slatkin", focus });
const films: Record<string, LessonFilm> = {
  posture: slatkin("Zch3QCwcoKY", "持棒与手位"),
  patterns: slatkin("p6gJEyy0OrA", "四拍的走向"),
  "short-patterns": slatkin("m5i9nH4v308", "二拍和三拍"),
  "one-beat": { id: "Nkj2wn58g-A", teacher: "Schott Music", focus: "圆舞曲中的合拍" },
  "left-hand": slatkin("yjHenYgkd5w", "左手的用法"),
  "upbeat-start": { id: "vE8qqsHwIE4", teacher: "Samuel Yawson", focus: "预备拍与弱起" },
  dynamics: { id: "bZ6ZYsqV3QY", teacher: "Francisco Navarro Lara", focus: "用动作表现渐强" },
  "tempo-change": { id: "LekKfGSBWj8", teacher: "よしたく先生", focus: "控制挥拍速度" },
};

export function lessonFilm(lessonId: string, meter: Meter): LessonFilm {
  return films[lessonId === "patterns" && meter !== 4 ? "short-patterns" : lessonId] ?? films.posture;
}

export function classroomUrl(film: LessonFilm) {
  return `https://www.youtube-nocookie.com/embed/${film.id}?playsinline=1&rel=0&hl=zh-CN`;
}

// Unedited real performance excerpts by Docuracy (CC BY-SA 4.0).
// Source URLs and attribution are recorded in THIRD_PARTY_NOTICES.md.
export const CONCERT_CLIPS = [
  "https://upload.wikimedia.org/wikipedia/commons/7/77/Gabriella_Teychenn%C3%A9_microclip-004.webm",
  "https://upload.wikimedia.org/wikipedia/commons/b/bc/Gabriella_Teychenn%C3%A9_microclip-006.webm",
  "https://upload.wikimedia.org/wikipedia/commons/0/04/Gabriella_Teychenn%C3%A9_microclip-008.webm",
] as const;

export function concertClipIndex(lessonId: string) {
  if (lessonId === "left-hand" || lessonId === "dynamics") return 1;
  if (lessonId === "upbeat-start" || lessonId === "tempo-change") return 2;
  return 0;
}

// Concert excerpts are examples of real motion. Only the classroom player
// and the diagram are specific to the selected lesson and meter.
const observation: Record<string, string> = {
  posture: "留意手腕怎样从下落转为回弹。",
  patterns: "跟着右手看，转向时数一拍。",
  "one-beat": "看一次落手能带过多长的乐句。",
  "left-hand": "比较两只手的动作和时机。",
  "upbeat-start": "先看抬腕，再看落手。",
  dynamics: "看手指开合和挥拍幅度。",
  "tempo-change": "注意两次落手之间的间隔。",
};

export function observationTip(id: string) {
  return observation[id] ?? observation.posture;
}
