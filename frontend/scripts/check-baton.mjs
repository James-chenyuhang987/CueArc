// Run against the built UI. All fake hardware is isolated to this test browser.
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";

const url = process.argv[2] || "http://127.0.0.1:3000/";
const full = process.argv.includes('--full');
const screenshots = process.env.CUEARC_TEST_SHOTS;
const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--mute-audio"] });
const page = await browser.newPage({viewport:{width:1440,height:840}});
const main = page.getByRole("main");
const button = (name, area = page) => area.getByRole("button", {name,exact:typeof name === "string"});
const text = (value, area = main) => area.getByText(value, {exact:typeof value === "string"}).first();
const tab = name => page.getByRole("tab", {name,exact:true});
const panel = page.getByRole("tabpanel");
const errors = [];
page.setDefaultTimeout(9000);
page.on("pageerror", error => errors.push(error.message));
page.on("response", res => {
  if (res.status() >= 400 && !res.url().includes("/api/")) errors.push(res.status()+" "+res.url());
});
async function snap(label) {
  if (!screenshots) return;
  await mkdir(screenshots,{recursive:true});
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({path:screenshots+"/"+label+".png",animations:"disabled"});
}
await page.addInitScript(() => {
  // Three 200 Hz samples in a single 0x30 report at a time, as delivered by WebHID.
  const hid = new EventTarget(), pad = new EventTarget();
  const device = window.testDevice = {
    hid, out: [], camera: 0, profile: "right", data: true, motion: () => [0,0],
    sweep(axis) {
      const start = performance.now();
      this.motion = t => t-start < 135 ? (axis === "down" ? [110,0] : [0,95]) : [0,0];
    },
    pattern(period, countIn, meter, count, delay = 100, extra = false) {
      const start = performance.now() + countIn*period + delay;
      this.motion = t => {
        const n = Math.round((t-start)/period);
        if (n<0 || n>=count) return [0,0];
        const offset = t-start - n*period;
        // Include a deliberate extra rebound between beats 2 and 3 of the fast challenge.
        const afterSecond = t-start-period;
        if (extra && afterSecond > 135 && afterSecond < 340) return [afterSecond < 248 ? 148 : -145,0];
        const side = ({2:[-1,1],3:[-1,1,-1],4:[0,-1,1,-1]})[meter][n%meter];
        if (offset > -122 && offset <= 0) return [152,side*65];
        if (offset > 0 && offset < 110) return [-142,0];
        return [0,0];
      };
    },
    cubana({meters,bars}) {
      const start = performance.now()+2040;
      this.motion = t => {
        const ms = t-start, bar = Math.floor((ms+180)/2000)+1;
        if (bar < 1 || bar > bars) return [0,0];
        const signature = Object.keys(meters).filter(b => Number(b)<=bar).at(-1);
        const two = meters[signature]==="6/8";
        const period = 2000/(two ? 2 : 3);
        const n = Math.round((ms-(bar-1)*2000)/period);
        const offset = ms - (bar-1)*2000 - n*period;
        const magnitude = bar===5 || bar===6 ? 70+((bar-5)*2+n)*48 : 145;
        const yaw = two ? (n===1 ? -85 : 85) : [0,85,-85][n];
        if (offset > -122 && offset <= 0) return [magnitude,yaw];
        if (offset > 0 && offset < 110) return [-magnitude,0];
        return [0,0];
      };
    },
    lost() {
      const e = new Event("disconnect");
      Object.assign(e,{device:pad});
      hid.dispatchEvent(e);
    },
  };
  Object.assign(pad,{
    productName:"Joy-Con (R)",vendorId:0x057e,productId:0x2007,collections:[],opened:false,
    open: async () => { pad.opened = true; },
    close: async () => { pad.opened = false; },
    sendReport: async (id, data) => device.out.push([id,...data]),
  });
  hid.requestDevice = async () => {
    if (device.profile === "cancel") return [];
    pad.productId = device.profile === "left" ? 0x2006 : device.profile === "buttons" ? 0xffff : 0x2007;
    pad.productName = device.profile === "buttons" ? "Bluetooth controller" : "Joy-Con (R)";
    return [pad];
  };
  setInterval(() => {
    if (!pad.opened || !device.data) return;
    const e = new Event("inputreport"), data = new DataView(new ArrayBuffer(48));
    data.setUint8(1,0x61);
    for(let j=0;j<3;j++) {
      const [down,right] = device.motion(e.timeStamp - (2-j)*5);
      data.setInt16(16+j*12,4096,true);
      data.setInt16(18+j*12,Math.round(down/.07),true);
      data.setInt16(20+j*12,Math.round(right/.07),true);
    }
    pad.dispatchEvent(Object.assign(e,{reportId:0x30,data}));
  },15);
  Object.defineProperty(navigator,"hid",{value:hid,configurable:true});
  navigator.mediaDevices.getUserMedia = async () => {
    device.camera++;
    throw new DOMException("Camera access disabled by test","NotAllowedError");
  };
});

async function changeVisibility(hidden) {
  await page.evaluate(hidden => {
    if (hidden) Object.defineProperty(document,"hidden",{configurable:true,value:true});
    else delete document.hidden;
    document.dispatchEvent(new Event("visibilitychange"));
  },hidden);
}

async function connect(label = "连接蓝牙手柄") {
  await page.evaluate(() => { window.testDevice.profile = "right"; window.testDevice.motion = () => [0,0]; });
  await button(label).click();
  await text("已连接",panel).waitFor();
  await text(/约 75%/,panel).waitFor();
  await text(/用手腕向下点/).waitFor();
  await page.evaluate(() => window.testDevice.sweep("down"));
  await text(/回到起始姿势/).waitFor();
  await text(/向右扫一次/).waitFor();
  await page.evaluate(() => window.testDevice.sweep("right"));
  await text(/校准完成/).waitFor();
}

try {
  await page.goto(url,{waitUntil:"domcontentloaded"});
  await button("设置").click();
  await tab("指挥").click();
  const modes = panel.getByRole("group",{name:"指挥方式"});
  assert.equal(await modes.getByRole("button").count(),2);
  assert.equal(await button(/^左右手模式/,modes).getAttribute("aria-pressed"),"true");
  await page.evaluate(() => Object.defineProperty(navigator,"hid",{value:undefined,configurable:true}));
  await button(/^右手指挥棒模式/,modes).click();
  await text(/当前浏览器无法读取手柄体感/).waitFor();
  assert.ok(await button("连接蓝牙手柄").isDisabled());
  await button(/^左右手模式/,modes).click();
  await page.evaluate(() => Object.defineProperty(navigator,"hid",{value:window.testDevice.hid,configurable:true}));
  await button(/^右手指挥棒模式/,modes).click();
  await snap("settings");
  for (const [profile,hint] of [["cancel",/未选择设备/],["left",/选到的是左手柄/],["buttons",/未收到六轴数据/]]) {
    await page.evaluate(profile => {window.testDevice.profile=profile;},profile);
    await button("连接蓝牙手柄").click();
    await text(hint).waitFor();
  }
  assert.equal(await page.evaluate(() => window.testDevice.out.length),0);
  await button("断开连接").click();
  await connect();
  await button("测试震动").click();
  await button("已发送").waitFor();
  await page.waitForFunction(() => window.testDevice.out.filter(p => p[0] === 16).length >= 2);
  await page.evaluate(() => window.testDevice.pattern(420,1,4,4));
  await text("4 次",panel).waitFor();
  await snap("calibrated");
  await text("手柄信号诊断").click();
  await text("057E:2007").waitFor();
  await page.evaluate(() => {
    Object.defineProperty(navigator,"clipboard",{value:{
      writeText: async text => { window.testDevice.copy = text; },
    },configurable:true});
  });
  await button("复制诊断信息").click();
  const copy = await page.evaluate(() => window.testDevice.copy);
  assert.match(copy,/057E:2007[\s\S]*0x30 · 48 B/);
  assert.doesNotMatch(copy,/serial|Joy-Con/i);
  await text(/0x30 · 48 B/).waitFor();
  await text("手柄信号诊断").click();
  await button("开始校准").click();
  await button("结束测量").waitFor();
  const pad = text("听到节拍声就落棒回弹",panel);
  await pad.scrollIntoViewIfNeeded();
  // A click on a child of a disabled button can still fire pointerdown in Chromium.
  for (let i=0;i<3;i++) {
    await page.waitForTimeout(360);
    await pad.click();
  }
  await page.keyboard.press("Space");
  await text("0 / 10",panel).waitFor();
  await changeVisibility(true);
  await text(/已切到后台，测量停止/,panel).waitFor();
  await changeVisibility(false);
  assert.equal(await page.evaluate(() => localStorage.getItem("cuearc.batonLatencyMs")),null);
  await button("开始校准").click();
  await button("结束测量").waitFor();
  await page.evaluate(() => window.testDevice.pattern(60000/70,1,4,10,130));
  await button("保存校准值").waitFor({timeout:13000});
  await button("保存校准值").click();
  assert.equal(await page.evaluate(() => localStorage.getItem("cuearc.audioLatencyMs")),null);
  assert.notEqual(await page.evaluate(() => localStorage.getItem("cuearc.batonLatencyMs")),null);
  await button("清除",panel).click();
  assert.equal(await page.evaluate(() => localStorage.getItem("cuearc.batonLatencyMs")),null);
  await page.getByTitle("回到首页").click();
  await button("从第一课开始").click();
  await text("四拍 · 落棒与回弹",main).waitFor();
  const lessonSpeed = main.getByRole("slider",{name:/速度/});
  const seek = main.getByRole("slider",{name:"分解示范动作"});
  await lessonSpeed.fill("102");
  await seek.fill("3125");
  for (const name of [/^右手指挥棒 ·/, "音画延迟校准"]) {
    await button(name,main).click();
    await button(/返回练习/).click();
    assert.equal(await lessonSpeed.inputValue(),"102");
    assert.equal(await seek.inputValue(),"3125");
  }
  await button("原速").click();
  await button("下一拍").click();
  await text("向内收").waitFor();
  await button("播放示范").click();
  await button("暂停").click();
  await button("继续").click();
  await button("停止示范").click();
  assert.equal(await page.evaluate(() => localStorage.getItem("cuearc.baton.lessonScores.v1")),null);
  await snap("lesson");
  await button(/指挥关卡/,main).click();
  await button("2/4").click();
  const speed = page.getByRole("slider",{name:"关卡速度"});
  await speed.fill("120");
  await button("开始挑战").click();
  await button("暂停").waitFor();
  await page.evaluate(() => window.testDevice.pattern(500,2,2,8,100,true));
  await text(/命中 [1-8]　连击/).waitFor();
  await snap("game");
  await text("本轮成绩").waitFor();
  await snap("report");
  assert.match(await main.innerText(),/命中 [78] \/ 8/);
  assert.equal(await page.getByRole("img",{name:/[123] 星/}).count(),1);
  await text("逐拍复盘").click();
  assert.equal(await main.getByRole("group",{name:/选择要复盘/}).getByRole("button").count(),8);
  const extraBeat = button(/多挥 .* 次/,main).first();
  await extraBeat.click();
  await text(/多挥 .* 次.*ms/).waitFor();
  await snap("extra-report");
  await button(/^右手指挥棒 ·/).click();
  await button(/返回关卡/).click();
  assert.equal(await extraBeat.getAttribute("aria-pressed"),"true");
  await text("本轮成绩").waitFor();
  await main.getByRole("group",{name:/选择要复盘/}).waitFor();
  await button(/下一关/).click();
  await button("开始挑战").click();
  await button("暂停").waitFor();
  await page.evaluate(() => window.testDevice.data = false);
  await text(/体感中断.*本轮未计分/).waitFor();
  await page.evaluate(() => { window.testDevice.data=true; window.testDevice.motion = () => [0,0]; });
  await button(/右手指挥棒 · 已就绪/).waitFor();
  if (full) {
    await speed.fill("120");
    await button("开始挑战").click();
    await button("暂停").waitFor();
    await page.evaluate(() => window.testDevice.pattern(500,4,4,32));
    await text("本轮成绩").waitFor({timeout:24000});
    assert.match(await main.innerText(),/命中 3[012] \/ 32/);
    await snap("rehearsal");
    console.log("PASS: full rehearsal");
  }
  await button(/曲目挑战/,main).click();
  await button("播放示范").click();
  await button("暂停").click();
  await button("继续").click();
  await button("停止示范").click();
  if (full) {
    await button("开始挑战").click();
    await button("暂停").waitFor();
    await page.evaluate(() => window.testDevice.pattern(60000/119,2,2,64));
    await text("本轮成绩").waitFor({timeout:42000});
    assert.match(await main.innerText(),/命中 6[0-4] \/ 64/);
    await snap("concert");
    console.log("PASS: full concert");
  }
  await button("现场指挥").click();
  assert.doesNotMatch(await main.innerText(),/左手|左掌|摄像头|手机/);
  await button("开始指挥").click();
  await text("指挥中").waitFor({timeout:20000});
  await changeVisibility(true);
  await text(/切到后台，本轮未计分/).waitFor();
  await changeVisibility(false);
  assert.equal(await button("停止").count(),0);
  assert.equal(await text(/现场指挥总评|现场指挥片段/).count(),0);
  await button("开始指挥").click();
  await text("指挥中").waitFor({timeout:20000});
  await page.evaluate(() => window.testDevice.pattern(667,3,3,12,0));
  await page.waitForTimeout(3500);
  await snap("live");
  await page.evaluate(() => window.testDevice.lost());
  await text("体感中断").waitFor();
  await button("连接与校准").click();
  await text("已断开").waitFor();
  await connect("重新连接");
  await button(/返回现场/).click();
  if (full) {
    const {meters,bars} = JSON.parse(await readFile(new URL("../src/lib/cubana.json",import.meta.url),"utf8"));
    await button("开始指挥").click();
    await text("指挥中").waitFor({timeout:20000});
    await page.evaluate(score => window.testDevice.cubana(score),{meters,bars});
    await text("现场指挥总评").waitFor({timeout:63000});
    const result = await main.innerText();
    assert.match(result,/6[3-7]\/67/);
    assert.match(result,/4\/4 个大拍/);
    assert.doesNotMatch(result,/左掌|左手/);
    await snap("live-report");
    console.log("PASS: full live performance");
  }
  await button(/^指挥教学/).click();
  await button("考试").click();
  await button("开始考试").waitFor({timeout:90000});
  assert.doesNotMatch(await main.innerText(),/摄像头自检|左手（表情）/);
  await button("开始考试").click();
  await button("暂停").click();
  await button("继续").waitFor();
  const trace = main.getByRole("img",{name:"右手指挥棒相对转角轨迹"}).locator("polyline");
  const frozen = await trace.getAttribute("points");
  await page.evaluate(() => window.testDevice.sweep("down"));
  await page.waitForTimeout(280);
  assert.equal(await trace.getAttribute("points"),frozen);
  await button("继续").click();
  await button("结束本轮").click();
  await text(/已提前结束/).waitFor();
  if (full) {
    for (const title of [/圆舞曲（三拍/,/抒情段落/,/贝多芬《第七/,/进行曲（四拍/]) {
      await button(title,main.getByRole("group",{name:"考试选曲"})).click();
      await button("播放示范").waitFor({timeout:90000});
      await button("播放示范").click();
      await button("暂停").waitFor({timeout:30000});
      await button("停止示范").click();
    }
    await button("开始考试").click();
    await button("暂停").waitFor();
    await page.evaluate(() => window.testDevice.pattern(60000/88,4,4,80,120));
    await text("本轮成绩").waitFor({timeout:67000});
    assert.match(await main.innerText(),/命中 (?:7[6-9]|80) \/ 80/);
    await snap("exam-report");
    console.log("PASS: preview all four exams and play an entire march");
  }
  await button("课程").click();
  await snap("catalog");
  await button(/^进入第一课/).click();
  await main.getByRole("slider",{name:/速度/}).fill("120");
  await button("开始跟练").click();
  await button("暂停").waitFor();
  await page.evaluate(() => window.testDevice.pattern(500,4,4,32));
  await text("本轮成绩").waitFor({timeout:24000});
  const best = await page.evaluate(() => JSON.parse(localStorage.getItem("cuearc.baton.lessonScores.v1"))?.patterns);
  assert.ok(best>=75, "synthetic four-beat score "+best);
  assert.equal(await page.evaluate(() => localStorage.getItem("cuearc.lessonScores.v1")),null);
  const data = await page.evaluate(() => ({camera:window.testDevice.camera, out:window.testDevice.out}));
  assert.equal(data.camera,0);
  assert.ok(data.out.filter(p => p[0]===16 && p[7]!==1).length >= 32);
  await button("设置").click();
  await tab("指挥").click();
  await button(/^左右手模式/).click();
  assert.equal(await button("连接蓝牙手柄").count(),0);
  await button("开始校准").click();
  const tap = text("听到节拍声就点这里，或按空格键",panel);
  await tap.waitFor();
  await page.waitForTimeout(150);
  await tap.click();
  await text("1 / 10",panel).waitFor();
  await page.waitForTimeout(855);
  await page.keyboard.press("Space");
  await text("2 / 10",panel).waitFor();
  await changeVisibility(true);
  await text(/已切到后台，测量停止/,panel).waitFor();
  await changeVisibility(false);
  await button(/^指挥教学/).click();
  await text(/已练 0 \/ 15 课/).waitFor();
  await button(/^进入第一课/).click();
  await button("对镜练习").waitFor();
  await button(/^指挥体验/).click();
  await button("现场指挥").click();
  await text(/左手在第/).waitFor();
  // Permission may arrive after leaving the tab. Supply a canvas stream, never a real camera.
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = () => new Promise(resolve => {
      window.testDevice.grant = () => {
        const canvas = document.createElement("canvas");
        canvas.getContext("2d").fillRect(0,0,300,150);
        const stream = canvas.captureStream(20);
        window.testDevice.track = stream.getVideoTracks()[0];
        resolve(stream);
      };
    });
  });
  await button("开始指挥").click();
  await page.waitForFunction(() => !!window.testDevice.grant,null,{timeout:20000});
  await changeVisibility(true);
  await text(/切到后台，本轮未计分/).waitFor();
  await changeVisibility(false);
  await page.evaluate(() => window.testDevice.grant());
  await page.waitForFunction(() => window.testDevice.track.readyState === "ended");
  assert.ok(await button("开始指挥").isEnabled());
  assert.equal(await text(/现场指挥总评|现场指挥片段/).count(),0);
  assert.deepEqual(errors,[]);
  console.log("PASS: Bluetooth chooser, six-axis calibration, four hits, haptics, background stop, settings return, demo, pause, challenge, signal loss, concert, live, reconnect, exam, lesson score",best,"and camera regression");
} catch (error) {
  await snap("error");
  console.error(errors,(await main.innerText()).slice(0,1000));
  throw error;
} finally {
  await browser.close();
}
