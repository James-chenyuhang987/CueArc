import { useCallback, useEffect, useRef, useState } from "react";
import { sharedAudioEngine } from "../../lib/audioEngine";
import { GestureMusicPlayer, type MusicBar } from "../../lib/gestureMusic/music";

interface Sounding {
  bar: MusicBar;
  id: number;
}

export function usePhrasePlayback() {
  const player = useRef<GestureMusicPlayer | null>(null);
  const generation = useRef(0);
  const serial = useRef(0);
  const [sounding, setSounding] = useState<Sounding | null>(null);
  const [error, setError] = useState("");

  const getPlayer = () => player.current ??= new GestureMusicPlayer();
  const stop = useCallback(() => {
    generation.current++;
    player.current?.stop();
    setSounding(null);
  }, []);
  const fail = (epoch: number) => {
    if (generation.current !== epoch) return;
    stop();
    setError("声音未能播放，请点旋律卡重新试听。");
  };

  useEffect(() => {
    // 文件项目的试听轨会循环播放，进入手势作曲时应交出声音。
    sharedAudioEngine.stop();
    const stopWhenHidden = () => {
      if (document.hidden) stop();
    };
    document.addEventListener("visibilitychange", stopWhenHidden);
    window.addEventListener("pagehide", stop);
    return () => {
      document.removeEventListener("visibilitychange", stopWhenHidden);
      window.removeEventListener("pagehide", stop);
      generation.current++;
      player.current?.dispose();
      player.current = null;
    };
  }, [stop]);

  const activate = () => {
    const epoch = generation.current;
    setError("");
    void getPlayer().prime().catch(() => fail(epoch));
  };
  const play = (bar: MusicBar) => {
    const epoch = generation.current;
    const id = ++serial.current;
    void getPlayer().enqueue(bar, () => {
      if (generation.current === epoch) setSounding({ bar, id });
    }, () => {
      if (generation.current !== epoch) return;
      setSounding((old) => old?.id === id ? null : old);
    }).catch(() => fail(epoch));
  };
  return { activate, stop, play, sounding, error };
}
