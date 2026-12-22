import assert from "node:assert/strict";

// 用真实目录、翻页和关卡入口检查整套课。摄像头测试只模拟拒绝授权。
export async function checkLessons(page) {
  const main = page.getByRole("main");
  const button = name => main.getByRole("button", { name, exact: typeof name === "string" });
  const group = name => main.getByRole("group", { name, exact: true });
  const actions = group("本课练习").getByRole("button");
  const guidance = main.getByRole("switch", { name: "动作指导" });
  const challengeMeters = [4, 2, 3];
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = async () => { throw new DOMException("Denied", "NotAllowedError"); };
  });
  try {
    for (const count of [15, 7]) {
      await button(/^进入第一课/).click();
      for (let i = 0; i < count; i++) {
        const finale = count === 15 && i === 14;
        const meter = count === 15 && challengeMeters[i];
        const start = finale ? "开始演出" : "开始跟练";
        await group("本课练习").waitFor();
        const title = await main.locator("h1").innerText();
        const expected = ["对镜练习", start];
        if (meter) expected.push("拍型挑战");
        assert.deepEqual(await actions.allTextContents(), expected, title);
        if (meter) {
          await button("拍型挑战").click();
          const selected = group("拍号").getByRole("button", { pressed: true });
          await selected.waitFor();
          assert.equal(await selected.innerText(), meter + "/4", title);
          await button("返回上一页").click();
          await group("本课练习").waitFor();
          assert.equal(await main.locator("h1").innerText(), title);
        }

        await button("分步教学").click();
        await group("观察部位").waitFor();
        assert.deepEqual(await actions.allTextContents(), ["对镜练习", finale ? start : "整课跟练"], title);
        await button("下一步").click();
        await button("整体感知").click();

        if (i === 0) {
          await button("对镜练习").click();
          await button("重新开启摄像头").waitFor();
          await button("手型对照").click();
          await button("重试").waitFor();
          await group("观察部位").waitFor();
          await button("动作练习").click();
          await button("重新开启摄像头").waitFor();
          await button("返回示范").click();
        }

        await button(start).click();
        assert.equal(await guidance.isChecked(), !finale, title);
        await guidance.click();
        assert.equal(await guidance.isChecked(), finale, title);
        await button("返回示范").click();
        assert.deepEqual(await actions.allTextContents(), expected, title);
        if (i < count - 1) await button(/^下一课，/).click();
      }
      await button(count === 15 ? /^进入进阶教学/ : "回到进阶教学").click();
    }
  } finally {
    await page.evaluate(() => { delete navigator.mediaDevices.getUserMedia; });
  }
  console.log("PASS 15 basic and 7 advanced lessons, mirror modes, guidance, challenge meters and return paths");
}
