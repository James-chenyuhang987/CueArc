// On a fresh browser profile, exercise the actual /CueArc/ build with no server API.
import { chromium } from "playwright-core";
import { checkLessons } from "./check-lessons.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const url = process.argv[2] || "http://127.0.0.1:5174/CueArc/";
const version = JSON.parse(await readFile(new URL("../package.json", import.meta.url))).version;
const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--mute-audio"] });
const page = await browser.newPage({ viewport: { width: 1512, height: 860 } });
page.setDefaultTimeout(30_000);
const errors = [];
const button = name => page.getByRole("button", { name, exact: typeof name === "string" });
const text = value => page.getByText(value, { exact: typeof value === "string" }).first();
page.on("pageerror", error => errors.push(error.message));
page.on("dialog", async dialog => { errors.push(dialog.message()); await dialog.dismiss(); });
page.on("request", req => {
  if (!req.url().startsWith(new URL(url).origin + "/")) return;
  if (!req.url().startsWith(url) || req.url().includes("/api/")) errors.push(req.url());
});
page.on("response", res => {
  if (res.url().startsWith(url) && res.status() >= 400) errors.push(res.status() + " " + res.url());
});

try {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await text("v" + version).waitFor();
  await page.setViewportSize({ width: 1366, height: 768 });
  const headline = await page.getByRole("heading", { level: 1 }).boundingBox();
  const trace = await page.getByRole("img", { name: /光点沿指挥拍型/ }).boundingBox();
  assert.ok(trace.x > headline.x + headline.width);
  const main = page.getByRole("main");
  assert.equal(await main.getByText("问助手").count(), 0);
  assert.equal(await main.getByRole("textbox").count(), 0);
  for (const [width, height] of [[1366, 768], [1024, 768], [390, 844], [568, 320]]) {
    await page.setViewportSize({ width, height });
    assert.ok(await main.evaluate(el => el.scrollWidth === el.clientWidth && el.scrollHeight === el.clientHeight
      && [...el.querySelectorAll("button, a")].every(action => {
        const box = action.getBoundingClientRect();
        return box.width > 0 && box.bottom <= innerHeight && box.top >= 0;
      })), `homepage must fit ${width}×${height}`);
  }
  await page.setViewportSize({ width: 1512, height: 860 });
  await button("模型下载").click();
  await text("桌面版可用").waitFor();
  assert.equal(await button("下载并安装").count(), 0);
  await button("用标准模式创作 →").click();
  await text("标准模式 · 浏览器写谱").waitFor();
  await button("创作与指挥").click();
  assert.equal(await page.locator("dialog nav button").count(), 5);
  await page.keyboard.press("Escape");
  await button(/^指挥教学/).click();
  await text("从第一拍开始").waitFor();
  await button("基础教学").waitFor();
  await checkLessons(page);
  await page.getByRole("main").getByRole("button", { name: "基础教学", exact: true }).click();
  await page.getByRole("main").getByRole("button", { name: "进阶教学", exact: true }).click();
  await text("从六个音里听出两拍").waitFor();
  await button("考试").click();
  const choices = page.getByRole("group", { name: "考试选曲" }).getByRole("button");
  const examMidi = new Set();
  assert.equal(await choices.count(), 4);
  for (let i = 0; i < 4; i++) {
    const card = choices.nth(i);
    await card.click();
    await text("曲目就绪").waitFor();
    const title = (await card.innerText()).split("\n")[0];
    await text("考试曲目 · " + title).waitFor();
    assert.equal(await card.getAttribute("aria-pressed"), "true");
    assert.equal(await choices.evaluateAll(cards => cards.filter(c => c.ariaPressed === "true").length), 1);
    assert.ok(await button("开始考试").isEnabled());
    const midi = await text("下载 MIDI 乐谱").getAttribute("href");
    assert.ok(midi?.endsWith(".mid"));
    examMidi.add(midi);
  }
  assert.equal(examMidi.size, 4);

  // 不访问真实摄像头。等待授权时锁定选曲，取消或拒绝后均可换曲。
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = () => new Promise(() => {});
  });
  await button("开始考试").click();
  await button("取消启动").waitFor();
  assert.ok(await choices.evaluateAll(cards => cards.every(card => card.disabled)));
  await button("取消启动").click();
  await button("开始考试").waitFor();
  assert.ok(await choices.evaluateAll(cards => cards.every(card => !card.disabled)));
  await choices.first().click();
  await text("曲目就绪").waitFor();
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = async () => { throw new DOMException("Denied", "NotAllowedError"); };
  });
  await button("开始考试").click();
  await button("换一首").waitFor();
  assert.ok(await choices.evaluateAll(cards => cards.every(card => !card.disabled)));
  await choices.nth(1).click();
  await text("曲目就绪").waitFor();
  assert.ok(await button("开始考试").isEnabled());
  assert.equal(await button("重考本曲").count(), 0);
  await page.evaluate(() => { delete navigator.mediaDevices.getUserMedia; });
  await button("训练").click();
  await text("模型训练").waitFor();
  const launcher = button("打开助手");
  await launcher.focus();
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement.closest("[inert]") === null), true);
  assert.notEqual(await page.evaluate(() => document.activeElement.ariaLabel), "收起助手");
  await launcher.press("Enter");
  const input = page.getByRole("textbox", { name: "给指挥助手提问" });
  await input.fill("录像怎么回看？");
  await input.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  assert.equal(await input.inputValue(), "录像怎么回看？");
  await button("四拍怎么打？").click();
  await text(/第二拍向内/).waitFor();
  assert.ok(await input.evaluate(el => el === document.activeElement));
  assert.equal(await input.inputValue(), "录像怎么回看？");
  await input.press("Enter");
  await text(/不录麦克风/).waitFor();
  await input.press("Escape");
  assert.equal(await launcher.getAttribute("aria-expanded"), "false");
  assert.ok(await launcher.evaluate(el => el === document.activeElement));
  await button(/^指挥体验/).click();
  await page.getByLabel("项目名称").fill("午后练习");
  await button(/中乐曲/).click();
  await button("创建项目").click();
  await button(/第 10 秒转/).click();
  await button(/^室内乐/).click();
  await text(/全曲 0:48/).waitFor();
  await button("应用到生成页").click();
  await button("高级").click();
  await button("固定节拍").click();
  await page.getByLabel("速度（BPM）").fill("96");
  // 暂缓首件乐器的采样，保证快机器也能在第一轨完成前操作停止按钮。
  const firstSample = Promise.withResolvers();
  await page.route("**/samples/*.wav", async route => {
    await firstSample.promise;
    await route.continue();
  }, { times: 1 });
  try {
    await button("生成全部声部").click();
    await button("本轨完成后停止").click();
    assert.ok(await button("添加乐器").isDisabled());
    assert.ok(await page.getByLabel("速度（BPM）").isDisabled());
  } finally {
    firstSample.resolve();
  }
  await text("1 / 4 条音轨").waitFor();
  await button("补齐剩余 3 轨").click();
  await text("4 / 4 条音轨").waitFor();
  await button("生成全部声部").waitFor();
  const [download] = await Promise.all([page.waitForEvent("download"), button("导出 MIDI").click()]);
  const midi = await readFile(await download.path());
  assert.equal(midi.toString("ascii", 0, 4), "MThd");
  assert.equal(midi.readUInt16BE(10), 5);
  const wave = await page.getByRole("link", { name: "下载音轨" }).evaluate(async link => {
    const data = await (await fetch(link.href)).arrayBuffer();
    return [data.byteLength, new Int16Array(data, 44).some(n => Math.abs(n) > 100)];
  });
  assert.deepEqual(wave, [48 * 44100 * 2 + 44, true]);
  await button("去试听 →").click();
  await button("播放全部").click();
  await button("停止").click();
  await page.reload({ waitUntil: "domcontentloaded" });
  await button(/^指挥体验/).click();
  await button("午后练习").click();
  await text(/4 \/ 4 条音轨就绪/).waitFor();
  await text("96 BPM").waitFor();
  await button("去指挥 →").click();
  await text(/4\/4 · 0:10 转 3\/4/).waitFor();
  await button("双手打拍").click();
  assert.equal(await button("双手打拍").getAttribute("aria-pressed"), "true");
  await button("现场指挥").click();
  await text("古巴舞曲").waitFor();
  await button("开始指挥").waitFor();
  await button("手势作曲").click();
  await button("开始关卡").waitFor();
  await button("设置").click();
  const tab = name => page.getByRole("tab", { name, exact: true });
  const panel = page.getByRole("tabpanel");
  assert.equal(await tab("外观").getAttribute("aria-selected"), "true");
  assert.equal(await panel.getByText("音画延迟校准").count(), 0);
  await tab("指挥").click();
  await panel.getByText("音画延迟校准").waitFor();
  assert.equal(await panel.getByText("主题").count(), 0);
  await tab("指挥").press("ArrowDown");
  assert.equal(await tab("插件").getAttribute("aria-selected"), "true");
  assert.ok(await tab("插件").evaluate(el => el === document.activeElement));
  await button("上一页").click();
  await button("现场指挥").click();
  await page.setViewportSize({ width: 390, height: 844 });
  await button("延迟校准").click();
  assert.equal(await tab("音画延迟校准").getAttribute("aria-selected"), "true");
  await button("开始校准").waitFor();
  await page.setViewportSize({ width: 1512, height: 860 });
  await tab("指挥").waitFor();
  assert.equal(await tab("指挥").getAttribute("aria-selected"), "true");
  await page.route("**/?cuearc-check=*", async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()).replace(/index-[\w-]+\.js/, "index-newbuild.js") });
  });
  await page.goto(url + "?page=teach", { waitUntil: "domcontentloaded" });
  await button("基础教学").waitFor();
  await button("刷新页面").waitFor();
  await button("稍后").click();
  assert.equal(await button("刷新页面").count(), 0);
  assert.deepEqual(errors, []);
  console.log("PASS", version, url, "teaching, guide, training, exam, 48s / 4 tracks, meter change, MIDI, WAV, reload, stage, game, settings");
} catch (error) {
  console.error(errors, (await page.locator("body").innerText()).slice(-1300));
  throw error;
} finally {
  await browser.close();
}
