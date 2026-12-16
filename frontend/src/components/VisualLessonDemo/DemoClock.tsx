import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { demoPosition, demoTempo, type LessonStep } from "../../lib/teaching/lessonGuide";
import type { DemoFrame } from "../../lib/teaching/lessonVideos";
import type { Meter } from "../../lib/teaching/patterns";

interface Props {
  lessonId: string;
  meter: Meter;
  bpm: number;
  playing: boolean;
  step?: LessonStep;
  replay: number;
  audioClock?: RefObject<AudioContext>;
  children: (frame: DemoFrame) => ReactNode;
}

/** Reset the clock without remounting a buffered video, local file or camera. */
export function DemoClock({ lessonId, meter, bpm, playing, step, replay, children, audioClock }: Props) {
  const key = [lessonId, meter, step?.title, replay].join("/");
  const [clock, setClock] = useState({ key, elapsed: 0 });
  if (clock.key !== key) setClock({ key, elapsed: 0 });
  const [visible, setVisible] = useState(() => !document.hidden);
  useEffect(() => {
    const update = () => setVisible(!document.hidden);
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  const setup = !!step && step.from === step.to;
  const held = setup && clock.elapsed >= 2;
  const running = playing && visible && !held;
  // Dragging the tempo slider must not repeatedly restart the animation clock.
  const tempo = useRef(bpm);
  useLayoutEffect(() => { tempo.current = bpm; }, [bpm]);
  useEffect(() => {
    if (!running) return;
    let frame: number;
    let previous = performance.now();
    let lastAudio = audioClock?.current?.currentTime;
    function tick(now: number) {
      // An audio device can take longer than an eighth note to start. When
      // listening to groups, advance only as fast as the audio clock.
      const audio = audioClock?.current?.currentTime;
      const elapsed = audio === undefined ? now - previous : (audio - (lastAudio ?? 0)) * 1000;
      const minutes = Math.min(Math.max(elapsed, 0), 250) / 60000;
      previous = now;
      lastAudio = audio;
      const currentTempo = tempo.current;
      setClock(current => {
        if (current.key !== key) return current;
        const { beat } = demoPosition(current.elapsed, lessonId, meter, step);
        return { key, elapsed: current.elapsed + minutes * demoTempo(beat, lessonId, meter, currentTempo, step) };
      });
      frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [key, lessonId, meter, running, step, audioClock]);
  const pos = step && !playing && clock.elapsed === 0
    ? { beat: step.to, progress: 1 }
    : setup ? { beat: step.to, progress: Math.min(1, clock.elapsed / 2) }
    : demoPosition(clock.elapsed, lessonId, meter, step);
  return <>{children({ ...pos, playing: running, revision: replay })}</>;
}
