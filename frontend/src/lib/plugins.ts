import { create } from "zustand";
import { readPreference, savePreference } from "./preferences";

export const BUILT_IN_PLUGINS = [
  { id: "gesture-level", label: "指挥关卡", description: "在「指挥体验」中练拍型、提示声部和指挥乐曲。" },
  { id: "conducting-videos", label: "真实指挥视频", description: "随拍号和示范速度播放徒手教学片段，也可选本地视频。" },
] as const;

type PluginId = typeof BUILT_IN_PLUGINS[number]["id"];

function readDisabledPlugins(): PluginId[] {
  const saved = readPreference("disabledPlugins")?.split(",") ?? [];
  return BUILT_IN_PLUGINS.map(({ id }) => id).filter((id) => saved.includes(id));
}

export const usePluginStore = create<{
  disabled: PluginId[];
  setEnabled: (id: PluginId, enabled: boolean) => void;
}>((set) => ({
  disabled: readDisabledPlugins(),
  setEnabled: (id, enabled) => set(({ disabled }) => {
    const next = disabled.filter((entry) => entry !== id);
    if (!enabled) next.push(id);
    savePreference("disabledPlugins", next.join(","));
    return { disabled: next };
  }),
}));

export function usePluginEnabled(id: PluginId) {
  return usePluginStore(({ disabled }) => !disabled.includes(id));
}
