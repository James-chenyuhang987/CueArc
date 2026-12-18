import test from "node:test";
import assert from "node:assert/strict";
import { generationStatus } from "../src/lib/generationStatus";
import type { HealthInfo } from "../src/lib/api";

function health(state: HealthInfo["acestep_state"], changes: Partial<HealthInfo> = {}): HealthInfo {
  return {
    backend: "ok", generation_backend: "local", generation_backend_ready: state === "ready",
    acestep_api_url: "http://localhost:8001", acestep_reachable: state === "ready",
    synth_fallback_enabled: true, acestep_state: state,
    capabilities: { name: "local", display_name: "本机 ACE-Step", text2music: true,
      lego: true, repaint: true, lora: false, note: "" },
    ...changes,
  };
}

test("分轨加载时不显示错误或提供演示音频", () => {
  for (const status of [null, health("idle"), health("starting")]) {
    const result = generationStatus(status);
    assert.equal(result.loading, true);
    assert.equal(result.ready || result.demo || result.retry, false);
    assert.doesNotMatch(result.message, /演示|失败/);
  }
  const result = generationStatus(health("ready"));
  assert.equal(result.ready, true);
  assert.equal(result.loading || result.demo, false);
});

test("启动失败和超时允许重试，端口占用时不会覆盖现有服务", () => {
  for (const state of ["failed", "timeout"] as const) {
    const result = generationStatus(health(state));
    assert.equal(result.retry, true);
    assert.equal(result.demo || result.ready || result.loading, false);
  }
  const busy = generationStatus(health("busy"));
  assert.equal(busy.retry || busy.demo || busy.ready, false);
  assert.match(busy.message, /8001/);
});

test("未安装或手动管理时，仅在服务允许的情况下提供演示选项", () => {
  for (const state of ["manual", "incomplete"] as const) {
    assert.equal(generationStatus(health(state)).demo, true);
    assert.equal(generationStatus(health(state, { synth_fallback_enabled: false })).demo, false);
  }
  for (const state of ["uninitialized", "unreachable", undefined] as const) {
    assert.equal(generationStatus(health(state)).demo, false);
  }
  const cloud = generationStatus(health("idle", { generation_backend: "tme" }));
  assert.equal(cloud.local || cloud.loading || cloud.demo || cloud.retry, false);
  assert.equal(cloud.state, undefined);
});
