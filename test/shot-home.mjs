// 홈 스크린샷 — 지정 URL/뷰포트
import { chromium } from '/workspace/.local/pw/node_modules/playwright/index.mjs';

const URL = process.argv[2] || 'http://127.0.0.1:4195/';
const PREFIX = process.argv[3] || 'home';
const OUT = 'verify-shots/home-compact';
const VIEWPORTS = [
  { name: '390x844', width: 390, height: 844 },
  { name: '390x700', width: 390, height: 700 },
  { name: '375x667', width: 375, height: 667 },
  { name: '375x600', width: 375, height: 600 }
];
import { mkdirSync } from 'node:fs';
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
for (const vp of VIEWPORTS) {
  const ctx = await browser.newContext({
    viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
  });
  const page = await ctx.newPage();
  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${OUT}/${PREFIX}-${vp.name}.png` });
  await ctx.close();
}
await browser.close();
console.log('saved to', OUT);
