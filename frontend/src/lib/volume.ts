import { create } from "zustand";
import { readPreference, savePreference } from "./preferences";

interface Volume {
  level: number;
  muted: boolean;
}

export function readVolume(): Volume {
  const saved = readPreference("volume");
  if (saved) {
    try {
      const { level, muted } = JSON.parse(saved);
      if (Number.isInteger(level) && level >= 1 && level <= 100 && typeof muted === "boolean") {
        return { level, muted };
      }
    } catch { /* 旧值损坏时沿用原始播放音量。 */ }
  }
  return { level: 100, muted: false };
}

export const useVolumeStore = create<Volume & {
  saved: boolean;
  setVolume: (percent: number) => void;
}>((set, get) => ({
  ...readVolume(),
  saved: true,
  setVolume(percent) {
    if (!Number.isFinite(percent)) return;
    const value = Math.max(0, Math.min(100, Math.round(percent)));
    // 拉到零和点静音都保留上一次的非零音量。
    const next = { level: value || get().level, muted: value === 0 };
    set({ ...next, saved: savePreference("volume", JSON.stringify(next)) });
  },
}));

function gainFor({ level, muted }: Volume) {
  return muted ? 0 : level / 100;
}

/** 每个播放器只在扬声器前调一次音量，保留指挥力度和录像的原始混音。 */
export function playbackOutput(ctx: AudioContext) {
  const output = ctx.createGain();
  output.gain.value = gainFor(useVolumeStore.getState());
  output.connect(ctx.destination);
  if (ctx.state === "closed") return output;
  const unsubscribe = useVolumeStore.subscribe(state => {
    const gain = output.gain;
    const now = ctx.currentTime;
    const current = gain.value;
    gain.cancelScheduledValues(now);
    // 暂停时音频时钟不走，直接应用新值，避免继续播放时短暂漏音。
    if (ctx.state === "suspended") {
      gain.setValueAtTime(gainFor(state), now);
      return;
    }
    gain.setValueAtTime(current, now);
    gain.linearRampToValueAtTime(gainFor(state), now + .015);
  });
  ctx.addEventListener("statechange", () => {
    if (ctx.state === "closed") unsubscribe();
  });
  return output;
}

/** 原生视频控件仍可独立调整本次播放。 */
export function bindMediaVolume(player: HTMLMediaElement) {
  const apply = (state: Volume) => {
    player.volume = gainFor(state);
    player.muted = state.muted;
  };
  apply(useVolumeStore.getState());
  return useVolumeStore.subscribe(apply);
}
