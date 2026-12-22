import { useEffect, useState } from "react";
import { sharedAudioEngine } from "./audioEngine";
import { computePeaks } from "./waveform";
import type { Take } from "./api";

/** 把某个乐器当前 take 加载进共享的 AudioEngine，并算出波形峰值。 */
export function useInstrumentTrack(trackId: string, take: Take | null, pan: number) {
  const [attempt, setAttempt] = useState(0);
  const source = take ? JSON.stringify([trackId, take.take_id, take.url, take.silence_before, pan, attempt]) : null;
  const [result, setResult] = useState<{ source: string; peaks: Float32Array | null; error: string } | null>(null);

  // 切乐器、切版本或离开时才卸载。同一版的降噪切换要等新文件解码完再交叉淡化。
  useEffect(() => () => sharedAudioEngine.unload(trackId), [trackId, take?.take_id, pan]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setResult(null);

    if (!take || !source) {
      sharedAudioEngine.unload(trackId);
      return;
    }

    (async () => {
      await sharedAudioEngine.init();
      if (signal.aborted) return;
      const buffer = await sharedAudioEngine.loadTrack(trackId, take.url, pan, signal, true, take.silence_before);
      if (signal.aborted) return;
      setResult({ source, peaks: computePeaks(buffer, 200), error: "" });
    })().catch((err) => {
      if (signal.aborted) return;
      sharedAudioEngine.unload(trackId);
      console.error("加载音轨失败", trackId, err);
      // 只写进控制台的话，界面会永远停在波形的呼吸动画上 —— 那个动画的意思是
      // 「在加载」，而此刻已经不加载了。得说出来，并且给一条能自己走出去的路。
      setResult({ source, peaks: null, error: err instanceof Error ? err.message : String(err) });
    });

    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, trackId, take?.url, pan]);

  // 切乐器或时长的首帧就要隐藏旧波形。等 effect 清空时，上一条的试听按钮可能仍可点击。
  const current = result?.source === source ? result : null;
  const ready = !!current?.peaks;
  return { peaks: current?.peaks ?? null, ready, error: current?.error ?? "",
    retry: () => setAttempt((n) => n + 1), duration: ready ? sharedAudioEngine.duration(trackId) : 0 };
}
