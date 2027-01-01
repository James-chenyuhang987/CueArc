import { useEffect, useRef, useState } from "react";
import { BatonAudio, type Accompaniment } from "../../lib/baton/audio";
import type { BatonChart } from "../../lib/baton/chart";
import { baton, ready } from "../../lib/baton/device";
import { BatonJudge, type BatonReport, type Mark } from "../../lib/baton/judge";
import { strokePower } from "../../lib/baton/motion";

export interface PlayerProps {
  chart: BatonChart;
  audio: Accompaniment;
  onActive?: (active: boolean) => void;
  onFinish?: (report: BatonReport) => void;
}

interface Run {
  audio: BatonAudio;
  judge: BatonJudge | null;
  paused: boolean;
  raf: number;
  unsubscribe?: () => void;
  release?: () => void;
}

function dispose(run: Run) {
  cancelAnimationFrame(run.raf);
  run.unsubscribe?.();
  run.release?.();
  if (run.judge) baton.stopVibration();
  run.audio.close();
}

export function useBatonPlayer({ chart, audio, onActive, onFinish }: PlayerProps) {
  const run = useRef<Run | null>(null);
  const [stage, setStage] = useState<"idle" | "loading" | "playing" | "paused">("idle");
  const [report, setReport] = useState<BatonReport | null>(null);
  const [demo, setDemo] = useState(false);
  const [ms, setMs] = useState(0);
  const [mark, setMark] = useState<Mark | null>(null);
  const [notice, setNotice] = useState("");
  const [switching, setSwitching] = useState(false);
  const active = stage !== "idle";

  function stop(message = "") {
    const session = run.current;
    if (!session) return;
    run.current = null;
    dispose(session);
    setStage("idle");
    setSwitching(false);
    setNotice(message);
    setMark(null);
    setMs(0);
    onActive?.(false);
  }

  useEffect(() => {
    const hide = () => {
      if (document.hidden) stop("切到后台，已停止。本轮不计分。");
    };
    document.addEventListener("visibilitychange", hide);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      if (run.current) {
        dispose(run.current);
        run.current = null;
      }
    };
  }, []);

  async function start(preview: boolean) {
    if (run.current || (!preview && !ready(baton.snapshot()))) return;
    const player = new BatonAudio(chart, audio);
    const judge = preview ? null : new BatonJudge(chart);
    const session: Run = { audio: player, judge, paused: false, raf: 0 };
    run.current = session;
    setNotice("");
    setMark(null);
    setReport(null);
    setMs(-chart.countIn * 60000 / chart.bpm);
    setDemo(preview);
    setStage("loading");
    onActive?.(true);
    const lost = () => {
      if (run.current === session) stop("右手柄体感中断。本轮未计分，请检查连接后重新开始。");
    };
    if (judge) session.unsubscribe = baton.subscribe(() => {
      if (!ready(baton.snapshot())) lost();
    });
    try {
      await player.start();
    } catch (e) {
      if (run.current === session) stop(e instanceof Error ? e.message : "伴奏加载失败，请重试。");
      return;
    }
    if (run.current !== session) return;
    if (judge && !ready(baton.snapshot())) { lost(); return; }
    setStage("playing");
    let lastFrame = performance.now(), previousDraw = -Infinity, nextDemo = 0;
    if (judge) {
      baton.resetSwing();
      session.release = baton.onFrame(frame => {
        if (session.paused || player.context?.state !== "running" || document.hidden) return;
        lastFrame = performance.now();
        const time = player.time(frame.t);
        judge.observe(time,frame.speed,frame.down);
        if (!frame.stroke) return;
        const hit = judge.strike(time - (frame.t-frame.stroke.at),frame.stroke);
        if (!hit) return;
        setMark(hit);
        if (hit.stroke) {
          const t = chart.targets[hit.index];
          player.hit(hit.index,strokePower(hit.stroke));
          baton.vibrate(t.slot === 1 || !!t.voice ? "accent" : "light");
        }
      });
    }
    const tick = () => {
      if (session !== run.current) return;
      if (session.paused) lastFrame = performance.now();
      else {
        const time = player.time();
        if (judge) {
          if (performance.now() - lastFrame > 560 || !ready(baton.snapshot())) { lost(); return; }
          const closed = judge.advance(time);
          if (closed) setMark(closed);
        } else {
          while (chart.targets[nextDemo]?.at <= time) {
            player.hit(nextDemo, chart.targets[nextDemo].power ?? .5);
            nextDemo++;
          }
        }
        player.tick(time);
        if (time >= chart.duration) {
          const result = judge?.finish(time);
          stop(result ? "" : preview ? "示范结束。可以拖动进度条分解动作。" :
            "没有检测到有效落棒，未生成成绩。请先在设置里试挥，检查落棒次数。");
          if (result) {
            setReport(result);
            onFinish?.(result);
            baton.vibrate("finish");
          }
          return;
        }
        if (time-previousDraw >= 1000/60) { setMs(time); previousDraw = time; }
      }
      session.raf = requestAnimationFrame(tick);
    };
    tick();
  }

  async function togglePause() {
    const session = run.current;
    if (!session || switching || stage === "loading") return;
    setSwitching(true);
    const pause = !session.paused;
    if (session.judge) { baton.stopVibration(); baton.resetSwing(); }
    session.paused = true;
    try {
      if (pause) await session.audio.pause();
      else await session.audio.resume();
      if (run.current !== session) return;
      session.paused = pause;
      setSwitching(false);
      setStage(pause ? "paused" : "playing");
    } catch {
      if (run.current === session) stop("伴奏无法继续，请重新开始。本轮未计分。");
    }
  }

  const reset = () => { setReport(null); setNotice(""); setMs(0); };
  return { active, stage, demo, ms, setMs, mark, report, notice, switching, start, togglePause, stop, reset,
    combo: run.current?.judge?.combo ?? 0, hits: run.current?.judge?.hits ?? 0 };
}
