import { useEffect, useState } from "react";

interface UpdateState {
  automatic: boolean;
  phase: "idle" | "checking" | "downloading" | "ready" | "current" | "disk" | "error";
  checked: number;
  version: string;
  percent: number;
}
declare global {
  interface Window {
    cuearcUpdates?: {
      state(): Promise<UpdateState>;
      check(): Promise<UpdateState>;
      toggle(enabled: boolean): Promise<UpdateState>;
      restart(): Promise<UpdateState>;
      subscribe(callback: (state: UpdateState) => void): () => void;
    };
  }
}

export function useDesktopUpdates() {
  const [state, setState] = useState<UpdateState | null>(null);
  const [failed, setFailed] = useState(false);
  const api = window.cuearcUpdates;
  useEffect(() => {
    if (!api) return;
    let active = true;
    const unsubscribe = api.subscribe(value => { if (active) { setFailed(false); setState(value); } });
    api.state().then(value => { if (active) setState(prev => prev ?? value); }).catch(() => setFailed(true));
    return () => { active = false; unsubscribe(); };
  }, [api]);
  const run = (task?: Promise<UpdateState>) => {
    setFailed(false);
    task?.catch(() => setFailed(true));
  };
  const message = failed ? "操作失败，请重试。" : !state ? "正在读取更新设置…" : {
    idle: state.automatic ? "等待检查" : "已关闭自动更新",
    checking: "正在检查新版本…",
    downloading: "正在下载 v" + state.version + " · " + state.percent + "%",
    current: "没有更新的正式版",
    ready: "v" + state.version + " 已校验" + (state.automatic ? "，退出时安装" : "，可重启安装"),
    disk: "可用空间不足，请清理后重试。",
    error: "无法获取或校验新版本，已保留当前版本。",
  }[state.phase];
  return { state, message, failed, run };
}
