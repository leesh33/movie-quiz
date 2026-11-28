import { chromium } from '/workspace/reelpin-verify-v2.13/node_modules/playwright/index.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8123';
const OUT = process.env.OUT || 'verify-shots';

const browser = await chromium.launch({ args: ['--no-sandbox'] });
const ctx = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
});
const page = await ctx.newPage();
const errs = [];
page.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
page.on('pageerror', e => errs.push('pageerror: ' + e.message));

await page.goto(BASE + '/index.html', { waitUntil: 'networkidle' });
await page.waitForTimeout(1200);
await page.screenshot({ path: `${OUT}/local-01-home.png`, fullPage: true });

console.log('title:', await page.title());
console.log('modes:', await page.locator('#mode-list .mode').count());
console.log('genres:', await page.locator('#genre-list .genre').count());
console.log('errors:', JSON.stringify(errs));
console.log('jsErrors:', JSON.stringify(await page.evaluate(() => window.__thekoErrors)));
console.log('doc width:', await page.evaluate(() => document.documentElement.scrollWidth));

await browser.close();
