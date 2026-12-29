const { chromium } = require('../../frontend/node_modules/playwright-core');

async function main() {
  const [, , port, url, mode] = process.argv;
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 30_000 });
  try {
    const context = browser.contexts()[0];
    const page = context.pages().find(p => p.url().startsWith(url)) || context.pages()[0];
    await page.waitForURL(url, { timeout: 30_000 });
    await page.locator('#root button').first().waitFor({ timeout: 30_000 });
    if (!(await page.evaluate(() => window.isSecureContext && !!navigator.mediaDevices?.getUserMedia))) {
      throw new Error('Camera API is unavailable in the desktop window');
    }
    if (!(await page.locator('body').innerText()).includes(require('../../frontend/package.json').version)) {
      throw new Error('The packaged app is not serving the current frontend version');
    }
    if (mode === '--close') {
      await page.close();
    } else {
      const button = name => page.getByRole('button', { name, exact: typeof name === 'string' });
      if ((await page.evaluate(() => window.cuearcUpdates.state())).automatic !== false) {
        throw new Error('Desktop update preference was ignored');
      }
      await button('设置').click();
      // Compact windows put updates on a separate tab.
      await page.getByRole('tab', { name: /^(设备与更新|版本更新)$/ }).click();
      await page.getByRole('switch', { name: '自动更新' }).waitFor();
      await page.getByRole('navigation').getByRole('button', { name: '模型下载', exact: true }).click();
      await button('用标准模式创作 →').click();
      if ((await button(/^标准模式/).getAttribute('aria-pressed')) !== 'true') {
        throw new Error('Fresh projects must default to standard mode');
      }
      await page.getByLabel('项目名称').fill('练习曲');
      await button(/^中乐曲/).click();
      await button(/^本地 AI 模式/).click();
      await button('前往模型下载').click();
      await button('用标准模式创作 →').click();
      if (await page.getByLabel('项目名称').inputValue() !== '练习曲' ||
          await page.getByLabel('乐曲总时长（秒）').inputValue() !== '48') {
        throw new Error('Opening model downloads lost the new project draft');
      }
    }
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
