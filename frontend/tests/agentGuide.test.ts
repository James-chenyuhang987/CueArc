import assert from "node:assert/strict";
import test from "node:test";
import { api, type AgentMessage, type LLMStatus } from "../src/lib/api";
import { LESSONS } from "../src/lib/teaching/curriculum";
import { ADVANCED_LESSONS } from "../src/lib/teaching/advanced";
import { answerFromGuide } from "../src/lib/webGuide";
import { useAppStore } from "../src/state/store";

const status = (revision: string) => ({ revision, ready: !!revision }) as LLMStatus;
const state = useAppStore.getState;

test("subscription help explains desktop sign-in and identifies the active provider", async () => {
  assert.match(answerFromGuide("Gemini 订阅怎么登录？", null, true), /需要桌面版/);
  assert.match(answerFromGuide("GPT 订阅", null, false), /Codex CLI.*测试并启用/);
  for (const provider of ["chatgpt", "gemini"] as const) {
    await state().refreshAgentConfig({ ...status(provider), provider });
    assert.equal(state().agentProvider, provider);
  }
  await state().refreshAgentConfig(status(""));
  assert.equal(state().agentProvider, "builtin");
});

test("guide uses the current lesson for each suggested question", () => {
  for (const lesson of [...LESSONS, ...ADVANCED_LESSONS]) {
    const answer = (q: string) => answerFromGuide(q, lesson.id, false);
    assert.ok(answer("每一拍朝哪个方向挥手？").includes(lesson.title));
    assert.ok(answer("这个动作容易在哪里出错？").includes(lesson.pitfalls[0]));
    assert.ok(answer("我练习时该先注意什么？").includes(lesson.standard));
  }
});

test("storage, pairing, recordings and technique answers respect the question and platform", () => {
  const ask = (q: string, web = false) => answerFromGuide(q, null, web);
  assert.match(ask("生成的音轨保存在哪里"), /保存在本机/);
  assert.match(ask("生成的音轨保存在哪里", true), /当前浏览器/);
  assert.match(ask("怎么配对手机"), /左右手模式/);
  assert.match(ask("怎么配对手机", true), /右手指挥棒模式/);
  const stick = (q: string) => answerFromGuide(q, "left-dynamics", false, "baton");
  assert.match(stick("指挥棒怎么连接？"), /系统蓝牙.*连接蓝牙手柄/);
  assert.match(stick("渐强怎么做？"), /挥幅/);
  assert.doesNotMatch(stick("我练习时该先注意什么？"), /左掌|左手/);
  assert.match(stick("体感如何校准"), /回中/);
  assert.match(ask("录像怎么保存"), /刷新或关闭后清除/);
  assert.match(ask("蓝牙设备延迟"), /音画延迟校准/);
  assert.match(ask("左手怎样收拍"), /延续与结束/);
  assert.match(ask("6／8 与 3／4 怎么交替"), /换拍/);
});

test("offline and previous model conversations never accompany a new model request", async (t) => {
  const sent: AgentMessage[][] = [];
  t.mock.method(api, "agentChat", async (messages: AgentMessage[]) => {
    sent.push(messages);
    return { reply: "ok" };
  });
  state().clearAgent();
  await state().refreshAgentConfig(status(""));
  await state().askAgent("四拍怎么打？");
  assert.equal(sent.length, 0);
  assert.match(state().agentMessages[1].content, /第二拍向内/);
  await state().refreshAgentConfig(status("a"));
  await state().askAgent("第一问");
  await state().refreshAgentConfig(status("a"));
  await state().askAgent("第二问");
  await state().refreshAgentConfig(status("b"));
  await state().askAgent("第三问");
  state().clearAgent();
  await state().askAgent("第四问");
  assert.deepEqual(sent.map(turn => turn.map(m => m.content)), [
    ["第一问"], ["第一问", "ok", "第二问"], ["第三问"], ["第四问"],
  ]);
});

test("a late configuration check or model reply cannot replace the newly selected guide", async (t) => {
  const config = Promise.withResolvers<LLMStatus>();
  const reply = Promise.withResolvers<{ reply: string }>();
  t.mock.method(api, "llmConfig", () => config.promise);
  t.mock.method(api, "agentChat", () => reply.promise);
  state().clearAgent();
  await state().refreshAgentConfig(status("a"));
  const pending = state().askAgent("之前的请求");
  const checking = state().refreshAgentConfig();
  await state().refreshAgentConfig(status(""));
  config.resolve(status("a"));
  await checking;
  await state().askAgent("三拍怎么打？");
  reply.resolve({ reply: "过期回复" });
  await pending;
  assert.equal(state().agentBusy, false);
  assert.equal(state().agentMessages.length, 2);
  assert.match(state().agentMessages[1].content, /三拍 · 感受流动/);
});

test("baton help distinguishes authorizing a controller from data, with no camera required", () => {
  const answer = (q: string) => answerFromGuide(q,null,false,"baton");
  assert.match(answer("手柄已连接但是没反应"),/手柄信号诊断/);
  assert.match(answer("还要摄像头吗"),/无需摄像头/);
  assert.match(answer("评分规则"),/权重.*逐拍复盘/);
});
