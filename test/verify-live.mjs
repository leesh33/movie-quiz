/* 더코 — 라이브 300문제 반영 확인 + 390x844 스크린샷 */
import { chromium } from '/workspace/reelpin-verify-v2.13/node_modules/playwright/index.mjs';

const BASE = process.env.BASE || 'https://deoco.vercel.app';
const OUT = process.env.OUT || 'verify-shots/live';
const IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

const browser = await chromium.launch({ args: ['--no-sandbox'] });
const ctx = await browser.newContext({
  viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: IPHONE_UA
});
const page = await ctx.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });

await page.goto(BASE + '/index.html', { waitUntil: 'networkidle' });
await page.waitForTimeout(900);

const stat = await page.evaluate(() => ({
  n: window.THEKO_DATA.questions.length,
  quotes: window.THEKO_DATA.questions.filter((q) => q.type === 'quote').length,
  scenes: window.THEKO_DATA.questions.filter((q) => q.type === 'scene').length,
  total: document.getElementById('total-line').textContent,
  sub: document.querySelector('.brand-text p').textContent,
  doc: document.documentElement.scrollWidth
}));
console.log('live questions:', stat.n, '· 명대사', stat.quotes, '· 명장면', stat.scenes);
console.log('total-line:', stat.total, '| subtitle:', stat.sub, '| docWidth:', stat.doc);
await page.screenshot({ path: `${OUT}/live-20-home-300.png` });

// 하단 합계 줄이 보이게 스크롤
await page.evaluate(() => document.getElementById('total-line').scrollIntoView({ block: 'end' }));
await page.waitForTimeout(500);
await page.screenshot({ path: `${OUT}/live-21-total-300.png` });

// 장면 문제 하나 띄워 이미지 로드 확인
await page.goto(BASE + '/index.html', { waitUntil: 'networkidle' });
await page.waitForTimeout(400);
const modes = await page.locator('#mode-list .mode').allInnerTexts();
await page.locator('#mode-list .mode').nth(modes.findIndex((t) => t.includes('명장면'))).click();
await page.waitForTimeout(250);
await page.locator('#genre-list .genre').nth(1).click(); // 범죄·느와르
await page.waitForSelector('#screen-quiz.active');
await page.waitForTimeout(700);
const scene = await page.evaluate(() => {
  const img = document.querySelector('#q-media img');
  return { src: img && img.getAttribute('src'), ok: !!img && img.complete && img.naturalWidth > 0, w: img ? img.naturalWidth : 0 };
});
console.log('live scene:', scene.src, scene.ok ? 'OK' : 'FAIL', scene.w + 'px');
await page.screenshot({ path: `${OUT}/live-22-scene-300.png` });

console.log('errors:', errs.length ? errs : []);
await browser.close();
process.exit(stat.n === 300 && scene.ok && !errs.length ? 0 : 1);
