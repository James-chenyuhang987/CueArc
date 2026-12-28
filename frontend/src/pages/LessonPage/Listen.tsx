import { useEffect, useRef, type MutableRefObject } from "react";
import type { Lesson } from "../../lib/teaching/curriculum";
import { resetPracticeInput } from "../../lib/practiceAudio";
import { ExpressionVoice } from "../../lib/teaching/expressionVoice";
import { pianoBeat, studyPulse } from "../../lib/teaching/lessonAudio";
import { studyPosition } from "../../lib/teaching/advanced";
import { demoTempo, type LessonStep } from "../../lib/teaching/lessonGuide";
import type { DemoFrame } from "../../lib/teaching/lessonVideos";
import type { Meter } from "../../lib/teaching/patterns";

interface Props {
  lesson: Lesson;
  groupFour: boolean;
  meter: Meter;
  bpm: number;
  frame: DemoFrame;
  audioClock?: MutableRefObject<AudioContext | null>;
  step?: LessonStep;
  onError: () => void;
  getContext: () => AudioContext;
}

/** 声音跟随画面时钟，切换步骤、重播或暂停立即清理上一段。 */
export function Listen({ lesson, groupFour, meter, bpm, frame, step, onError, audioClock, getContext }: Props) {
  const sound = useRef<{ctx: AudioContext; voice: ExpressionVoice; last: number}>();
  useEffect(() => {
    if (!frame.playing || (step && step.from === step.to)) return;
    let ctx: AudioContext | undefined;
    try {
      ctx = getContext();
      sound.current = { ctx, voice: new ExpressionVoice(ctx), last: -1 };
      if (audioClock) audioClock.current = ctx;
      if (ctx.state === "suspended") void ctx.resume().catch(onError);
    } catch {
      onError();
    }
    return () => {
      sound.current?.voice.stop();
      sound.current = undefined;
      if (audioClock) audioClock.current = null;
      if (ctx) resetPracticeInput(ctx);
    };
  }, [lesson, meter, step, frame.revision, frame.playing, onError, audioClock, getContext]);
  useEffect(() => {
    const s = sound.current;
    if (!s || !frame.playing) return;
    const { beat } = frame;
    if (lesson.study) {
      const study = lesson.study;
      const pos = studyPosition(study, beat, step);
      const voice = pos.holding || (study.kind === "offbeat" && pos.t >= 9 && pos.t < 12);
      if (s.last !== pos.pulse) {
        const span = step ? step.to - step.from : 1;
        const seconds = 60 / (bpm * study.division) * Math.max(.85, span) / span;
        studyPulse(s.ctx, s.ctx.currentTime, study, pos.pulse, seconds);
        s.last = pos.pulse;
        if (voice) s.voice.play(Math.floor(pos.absoluteBar / 2), .72);
      }
      s.voice.level(voice ? .72 : 0);
      return;
    }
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
