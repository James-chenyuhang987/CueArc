import { useEffect, useState, type ReactNode } from "react";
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
  children: (frame: DemoFrame) => ReactNode;
}

/** Reset the clock without remounting a buffered video, local file or camera. */
export function DemoClock({ lessonId, meter, bpm, playing, step, replay, children }: Props) {
  const key = [lessonId, meter, step?.title, replay].join("/");
  const [clock, setClock] = useState({ key, elapsed: 0 });
  if (clock.key !== key) setClock({ key, elapsed: 0 });
  const [visible, setVisible] = useState(() => !document.hidden);
  useEffect(() => {
    const update = () => setVisible(!document.hidden);
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  const running = playing && visible;
  useEffect(() => {
    if (!running) return;
    let frame: number;
    let previous = performance.now();
    function tick(now: number) {
      const minutes = Math.min(Math.max(now - previous, 0), 100) / 60000;
      previous = now;
      setClock(current => {
        if (current.key !== key) return current;
        const { beat } = demoPosition(current.elapsed, lessonId, meter, step);
        return { key, elapsed: current.elapsed + minutes * demoTempo(beat, lessonId, meter, bpm, step) };
      });
      frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [key, bpm, lessonId, meter, running, step]);
  const pos = step && !playing && clock.elapsed === 0
    ? { beat: step.to, progress: 1 } : demoPosition(clock.elapsed, lessonId, meter, step);
  return <>{children({ ...pos, playing: running, revision: replay })}</>;
}
