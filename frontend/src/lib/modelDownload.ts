import { useEffect } from "react";
import { create } from "zustand";
import { api, type InstallInfo, type GenerationMode } from "./api";
import { durationOptions } from "./duration";
import { staticSite } from "./site";
import { useAppStore, type PageId } from "../state/store";

// 仅在当前窗口保存未创建的草稿。去下载模型再回来，曲名和时长仍在。
export const emptyDraft = { name: "", seconds: durationOptions[0].seconds as number, mode: null as GenerationMode | null };
export const useProjectDraft = create(() => emptyDraft);

type Action = "check" | "refresh" | "start" | "full" | "boost" | "pause";
type Download = {
  info: InstallInfo | null;
  busy: boolean;
  error: string;
  request: (action: Action) => Promise<void>;
};

let sequence = 0;
export const useModelDownload = create<Download>((set, get) => ({
  info: null, busy: false, error: "",
  request: async (action) => {
    if (staticSite || get().busy) return;
    const id = ++sequence;
    if (action !== "check") set({ busy: true, error: "" });
    try {
      const info = await (action === "start" || action === "boost" || action === "full" ? api.installModel(action === "boost", action === "full") :
        action === "pause" ? api.pauseModel() : api.modelStatus(action === "refresh"));
      if (id !== sequence) return;
      const installed = info.installed && get().info?.installed === false;
      set({ info, busy: false, error: "" });
      if (installed) void useAppStore.getState().refreshHealth();
    } catch (e) {
      if (id === sequence) set({ busy: false, error: e instanceof TypeError ?
        "暂时无法连接 CueArc，请重新检测。" : (e as Error).message });
    }
  },
}));

export function percent(info: InstallInfo) {
  return Math.min(info.phase === "done" ? 100 : 99, Math.floor(100 * info.downloaded / info.total));
}

// 侧栏常驻，离开下载页也能看到进度。没有任务时只在打开、返回和手动检查时查询。
export function useModelMonitor(page: PageId) {
  const { info, request, busy, error } = useModelDownload();
  const watch = page === "models" || page === "generate" || page === "file";
  useEffect(() => {
    if (staticSite) return;
    const check = () => void request("check");
    check();
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, [request, watch ? page : null]);
  useEffect(() => {
    if (!info?.running || busy) return;
    const timer = window.setInterval(() => void request("check"), error ? 5000 : 1200);
    return () => window.clearInterval(timer);
  }, [info?.running, busy, request, error]);
  if (!info?.running) return "";
  return info.phase === "weights" ? percent(info) + "%" : "安装中";
}
