import { cubanaSections } from "./cubana";
import type { FormationSection, SectionShape } from "./api";
import { meterPosition, type MeterTimeline } from "./meter";

// 按选段内的小节和拍定位配器变化。只给表情手提示，不改用户保存的构型或音量。
type Phrase = [bar: number, beat: number, label: string, intensity: number, shape?: SectionShape];
const phrases: Record<string, Phrase[]> = {
  "beethoven-7-ii": [
    [1, 1, "弦乐主题", .2], [16, 1, "引入木管", .3, "rise"], [17, 2, "木管加入", .42],
    [22, 1, "引入圆号", .5, "rise"], [23, 2, "长笛与圆号", .65, "rise"], [25, 1, "全奏", .88],
  ],
  "beethoven-egmont-coda": [
    [1, 1, "长号与弦乐", .6], [2, 1, "全奏", .9], [6, 3, "收小动作", .6],
    [7, 1, "引入全奏", .6, "rise"], [8, 1, "全奏", .9], [14, 1, "突出强拍", .92],
    [22, 1, "收小动作", .6, "fall"], [23, 1, "引入全奏", .65, "rise"],
    [24, 1, "全奏", .9], [27, 1, "一、三拍加重", .85], [28, 1, "终止和弦", .8],
  ],
};

export function scoreSections(timeline: MeterTimeline): FormationSection[] | undefined {
  const { excerpt, spans: [span] } = timeline;
  if (excerpt?.id === "cubana") return cubanaSections;
  if (!excerpt || !phrases[excerpt.id]) return;
  const at = ([bar, beat]: Phrase) => excerpt.start + (bar - 1) * span.barSeconds + (beat - 1) * span.unitSeconds;
  const list = phrases[excerpt.id];
  const result = list.map((entry, i): FormationSection => ({
    id: excerpt.id + i, kind: "main", label: entry[2], intensity: entry[3], shape: entry[4] ?? "flat",
    is_climax: false, duration: (list[i + 1] ? at(list[i + 1]) : timeline.duration) - at(entry),
  }));
  if (excerpt.start) result.unshift({ id: "count", kind: "intro", label: "预备", intensity: 0,
    shape: "flat", is_climax: false, duration: excerpt.start });
  return result;
}

export function scorePhase({ excerpt }: MeterTimeline, seconds: number): "prepare" | "release" | "play" {
  if (excerpt && seconds < excerpt.start - 1e-8) return "prepare";
  if (excerpt && seconds >= excerpt.release - 1e-8) return "release";
  return "play";
}

export function guideFrame(timeline: MeterTimeline, seconds: number) {
  const { excerpt } = timeline;
  const phase = scorePhase(timeline, seconds);
  // 没有内置预备段的曲目借用第一小节的轨迹，播放时间仍从乐队入拍时算起。
  const before = seconds < 0 && !!excerpt?.leadIn;
  const position = meterPosition(timeline, before ? seconds + excerpt.leadIn : seconds);
  const serial = position.serial - (before ? position.span.meter : 0);
  const remaining = excerpt ? excerpt.first - serial : 0;
  const last = phase === "play" && serial === excerpt?.last;
  // 古巴舞曲每小节时长相同，但挥数随换拍改变。
  const bar = !excerpt || phase !== "play" ? 0 : excerpt.id === "cubana"
    ? Math.floor((position.seconds + 1e-8) / position.span.barSeconds) + 1
    : Math.floor((serial - excerpt.first) / position.span.meter) + 1;
  // 最后一挥需要小幅回弹才能确认腕部转折。停在回弹上行段，不再指向下一拍。
  const beat = last ? Math.min(position.beat, position.pulse.beat + .32) : position.beat;
  return { position, phase, remaining, last, bar, serial, beat };
}
