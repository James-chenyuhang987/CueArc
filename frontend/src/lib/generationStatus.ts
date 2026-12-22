import type { HealthInfo } from "./api";

const messages = {
  idle: "进入生成页后自动加载 ACE-Step",
  starting: "正在加载模型，通常需要几十秒…",
  ready: "已就绪",
  busy: "端口 8001 已占用，无法连接 ACE-Step",
  incomplete: "ACE-Step 组件不完整，可在「模型下载」中安装",
  failed: "ACE-Step 启动失败，请重试",
  timeout: "模型加载超时，请重试",
  unreachable: "ACE-Step 暂时没有响应",
  uninitialized: "ACE-Step 已连接，模型尚未加载",
  manual: "未连接 ACE-Step，可在「模型下载」中检查",
};

export function generationStatus(health: HealthInfo | null) {
  const local = health?.generation_backend === "local";
  const ready = health?.generation_backend_ready === true;
  const state = local && !ready ? health.acestep_state : undefined;
  const loading = !health || state === "idle" || state === "starting";
  const retry = state === "failed" || state === "timeout";
  const demo = !!(local && !ready && health.synth_fallback_enabled &&
    (state === "manual" || state === "incomplete"));
  const message = !health ? "正在检查生成服务…"
    : ready ? messages.ready
    : !local ? "请检查生成服务配置"
    : state ? messages[state] : "请从桌面重新打开 CueArc";
  return { local, ready, state, loading, retry, demo, message };
}
