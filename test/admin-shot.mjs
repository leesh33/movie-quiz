// 어드민 화면이 홈 CSS 개편 뒤에도 정상 렌더되는지 (레이아웃·오류 확인)
import { chromium } from '/workspace/.local/pw/node_modules/playwright/index.mjs';

const URL = process.argv[2] || 'https://deoco.vercel.app/admin.html';
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
const errs = [];
page.on('pageerror', e => errs.push(String(e)));
page.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
await page.goto(URL, { waitUntil: 'networkidle' });
await page.waitForTimeout(800);
await page.screenshot({ path: '/workspace/movie-quiz-web/verify-shots/live/home-20261129/live-admin.png' });
const info = await page.evaluate(() => ({
  gate: !!document.querySelector('#adminGate'),
  gateVisible: document.querySelector('#adminGate') ? getComputedStyle(document.querySelector('#adminGate')).display !== 'none' : null,
  scrollW: document.documentElement.scrollWidth,
  w: innerWidth
}));
console.log(JSON.stringify({ info, errs }));
await browser.close();
