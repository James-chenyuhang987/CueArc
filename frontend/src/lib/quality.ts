import type { HealthInfo, InstallInfo, GenerationMode } from "./api";

export function suggestedMode(health: HealthInfo | null, info: InstallInfo | null): GenerationMode {
  if (!health || health.auto_quality === false || health.generation_backend !== "local") return "score";
  // A custom endpoint may be remote. Never start sending projects there as a side effect of detection.
  if (!/^http:\/\/(localhost|127\.0\.0\.1):8001\/?$/i.test(health.acestep_api_url)) return "score";
  if (health.generation_backend_ready) return "multitrack";
  if (info?.running && info.include_boost) return "score";
  if (info?.installed && info.enabled && info.device && info.device.profile !== "standard" &&
      (health.acestep_state === "idle" || health.acestep_state === "starting")) return "multitrack";
  return "score";
}

export const lmSize = (name?: string | null) => name?.match(/(0\.6B|1\.7B|4B)$/)?.[1] || "";

export function hardwareText(info: InstallInfo) {
  const device = info.device;
  if (!device) return "正在检测设备…";
  const gb = (bytes: number) => Math.round(bytes / 1024 ** 3) + " GB";
  return [device.gpu, device.ram && (gb(device.ram) + (info.platform === "mac" ? " 统一内存" : " 内存")),
    device.vram && gb(device.vram) + " 显存"].filter(Boolean).join(" · ") || "无法读取硬件信息";
}

export function qualitySummary(info: InstallInfo | null, health: HealthInfo | null) {
  if (!info?.device || !health) return "正在检测设备…";
  if (health.generation_backend !== "local") return "已指定其他生成服务，保留当前设置。";
  const running = health.generation_backend_ready;
  const lm = lmSize(running ? health.acestep_lm : info.next_lm);
  const model = (running ? health.acestep_model : info.model)?.replace(/^acestep-v15-/i, "") || "ACE-Step";
  const tier = info.device.profile;
  if (running || suggestedMode({ ...health, auto_quality: true }, info) === "multitrack") {
    return (running ? "当前使用 " : "启动时使用 ") + model.replace(/^./, c => c.toUpperCase()) + (lm ? " + " + lm : "");
  }
  if (info.running && info.include_boost) return "正在安装推荐配置，可先用标准模式。";
  if (info.installed) return "当前优先用标准模式，可在模型页检查 AI 服务。";
  if (tier === "standard" || !info.enabled) return "建议使用标准模式，可直接创作。";
  if (info.available !== null && info.available < info.required) return "空间不足，先用标准模式。";
  return "支持 Turbo" + (tier === "turbo" ? "" : " + " + tier) + "，安装前可用标准模式。";
}
