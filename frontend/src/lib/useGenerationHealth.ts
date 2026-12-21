import { useEffect } from "react";
import { useAppStore } from "../state/store";
import { staticSite } from "./site";
import { generationStatus } from "./generationStatus";

/** 查看文件、设置、写谱时只读状态。进入分轨生成页才启动本机模型。 */
export function useGenerationHealth(prepare = false) {
  const health = useAppStore((s) => s.health);
  const refreshHealth = useAppStore((s) => s.refreshHealth);
  const status = generationStatus(health);

  useEffect(() => {
    if (staticSite) return;
    const refresh = () => void refreshHealth();
    refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refreshHealth]);

  useEffect(() => {
    if (staticSite) return;
    if (prepare && status.state === "idle") {
      void refreshHealth("acestep");
      return;
    }
    if (!health && prepare) {
      // 笔记本刚唤醒或主服务短暂离线时，自动恢复检测。
      const retry = window.setInterval(() => void refreshHealth(), 5000);
      return () => window.clearInterval(retry);
    }
    // 加载中尽快解锁按钮。轮询之间留出间隔，避免慢请求堆积。
    if (status.state !== "starting" && !(prepare && status.local)) return;
    const timer = window.setTimeout(() => void refreshHealth(), status.state === "starting" ? 1500 : 15_000);
    return () => window.clearTimeout(timer);
  }, [prepare, health, status.state, status.local, refreshHealth]);

  return { health, refreshHealth, status };
}
