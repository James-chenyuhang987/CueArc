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
    if (mode === '--close') await page.close();
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
