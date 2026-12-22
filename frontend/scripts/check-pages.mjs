// On a fresh browser profile, exercise the actual /CueArc/ build with no server API.
import { chromium } from "playwright-core";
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
  await page.getByRole("main").getByRole("button", { name: "进阶教学", exact: true }).click();
  await text("从六个音里听出两拍").waitFor();
  await button("考试").click();
  await text("下载 MIDI 乐谱").waitFor();
  await button("训练").click();
  await text("模型训练").waitFor();
  await button("打开助手").click();
  await button("四拍怎么打？").click();
  await text(/第二拍向内/).waitFor();
  await button("收起助手").click();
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
  await button("生成全部声部").click();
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
  await text("八小节圆舞曲").waitFor();
  await button("手势作曲").click();
  await button("开始关卡").waitFor();
  await button("设置").click();
  await text("音画延迟校准").waitFor();
  await page.route("**/?cuearc-check=*", async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()).replace(/index-[\w-]+\.js/, "index-newbuild.js") });
  });
  await page.goto(url + "?page=teach", { waitUntil: "domcontentloaded" });
  await button("基础教学").waitFor();
  await button("刷新页面").waitFor();
  assert.deepEqual(errors, []);
  console.log("PASS", version, url, "teaching, guide, training, exam, 48s / 4 tracks, meter change, MIDI, WAV, reload, stage, game, settings");
} catch (error) {
  console.error(errors, (await page.locator("body").innerText()).slice(-1300));
  throw error;
} finally {
  await browser.close();
}
