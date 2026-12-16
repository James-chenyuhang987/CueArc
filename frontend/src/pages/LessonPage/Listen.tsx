import { useEffect, useRef } from "react";
import type { Lesson } from "../../lib/teaching/curriculum";
import { ExpressionVoice } from "../../lib/teaching/expressionVoice";
import { pianoBeat } from "../../lib/teaching/lessonAudio";
import { demoTempo, type LessonStep } from "../../lib/teaching/lessonGuide";
import type { DemoFrame } from "../../lib/teaching/lessonVideos";
import type { Meter } from "../../lib/teaching/patterns";

interface Props {
  lesson: Lesson;
  groupFour: boolean;
  meter: Meter;
  bpm: number;
  frame: DemoFrame;
  step?: LessonStep;
  onError: () => void;
}

/** 声音跟随画面时钟，切换步骤、重播或暂停立即清理上一段。 */
export function Listen({ lesson, groupFour, meter, bpm, frame, step, onError }: Props) {
  const sound = useRef<{ctx: AudioContext; voice: ExpressionVoice; last: number}>();
  useEffect(() => {
    if (!frame.playing || (step && step.from === step.to)) return;
    let ctx: AudioContext | undefined;
    try {
      ctx = new AudioContext();
      sound.current = { ctx, voice: new ExpressionVoice(ctx), last: -1 };
      if (ctx.state === "suspended") void ctx.resume().catch(onError);
    } catch {
      onError();
    }
    return () => {
      sound.current?.voice.stop();
      sound.current = undefined;
      void ctx?.close().catch(() => {});
    };
  }, [lesson, meter, step, frame.revision, frame.playing, onError]);
  useEffect(() => {
    const s = sound.current;
    if (!s || !frame.playing) return;
    const { beat } = frame;
    const pulse = Math.floor(beat * (groupFour ? 2 : 1));
    const phase = beat % 8;
    if (s.last !== pulse) {
      const pickup = lesson.id === "upbeat-start" && pulse === meter - 2;
      if (!pickup && (!step || step.from !== step.to)) {
        const length = 60 / demoTempo(beat, lesson.id, meter, bpm, step);
        if (groupFour) pianoBeat(s.ctx, s.ctx.currentTime, lesson, 4, pulse, length / 2);
        else pianoBeat(s.ctx, s.ctx.currentTime, lesson, meter, pulse, length);
      }
      s.last = pulse;
    }
    if (lesson.hands === "right" || lesson.id === "independence") return;
    const level = lesson.id.includes("dynamics") ? .22 + .7 * (1 - Math.abs(phase - 4) / 4)
      : lesson.id === "left-release" ? (phase < 7 ? .68 : 0)
      : phase >= 4 && (phase < 7 || lesson.id.endsWith("cue") || lesson.id === "left-hand") ? .78 : 0;
    if (level) s.voice.play(Math.floor(beat / 8), level);
    else s.voice.level(0);
  }, [frame, lesson, groupFour, bpm, meter, step]);
  return null;
}
