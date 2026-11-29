/* 더코 라이브 300문제 — 홈·신규 명장면 390×844 스크린샷 (깨끗한 로드 1~2회) */
import { chromium } from '/workspace/reelpin-verify-v2.13/node_modules/playwright/index.mjs';

const BASE = process.env.BASE || 'https://deoco.vercel.app';
const OUT = process.env.OUT || 'verify-shots/live/v300';
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const NEW = /assets\/scenes\/(crime|comedy|romance|action|drama)-(07|08|09|10)\.jpg$/;

const browser = await chromium.launch({ args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: IPHONE_UA });
const page = await ctx.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });

await page.goto(BASE + '/index.html', { waitUntil: 'networkidle' });
await page.waitForTimeout(900);
console.log('total:', await page.locator('#total-line').innerText());
await page.screenshot({ path: `${OUT}/final-home-300.png` });

let shot = null;
for (let attempt = 0; attempt < 10 && !shot; attempt++) {
  await page.goto(BASE + '/index.html', { waitUntil: 'networkidle' });
  await page.waitForSelector('#mode-list .mode');
  await page.locator('#mode-list .mode', { hasText: '명장면' }).first().click();
  await page.waitForTimeout(200);
  await page.locator('#genre-list .genre').nth(1).click();
  await page.waitForSelector('#screen-quiz.active');
  await page.waitForTimeout(600);
  const info = await page.evaluate(() => {
    const img = document.querySelector('#q-media img');
    return { src: img && img.getAttribute('src'), ok: !!img && img.complete && img.naturalWidth >= 800 };
  });
  if (info.ok && NEW.test(info.src || '')) shot = info.src;
  console.log('try', attempt + 1, info.src);
}
if (shot) {
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/final-scene-new.png` });
  console.log('new scene:', shot);
}
console.log('errors:', errs.length ? errs : []);
await browser.close();
process.exit(shot && !errs.length ? 0 : 1);
