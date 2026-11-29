// 홈 화면 무스크롤 측정 — 여러 뷰포트에서 scrollHeight vs clientHeight 및 주요 요소 위치 확인
import { chromium } from '/workspace/.local/pw/node_modules/playwright/index.mjs';

const URL = process.argv[2] || 'http://127.0.0.1:4195/';
const VIEWPORTS = [
  { name: '390x844', width: 390, height: 844 },
  { name: '390x700', width: 390, height: 700 },
  { name: '375x667', width: 375, height: 667 },
  { name: '360x640', width: 360, height: 640 },
  { name: '390x664', width: 390, height: 664 },
  { name: '320x568', width: 320, height: 568 }
];

const browser = await chromium.launch();
const results = [];
for (const vp of VIEWPORTS) {
  const ctx = await browser.newContext({
    viewport: { width: vp.width, height: vp.height },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.waitForTimeout(600);
  const m = await page.evaluate(() => {
    const doc = document.documentElement;
    const home = document.getElementById('screen-home');
    const r = sel => {
      const n = document.querySelector(sel);
      if (!n) return null;
      const b = n.getBoundingClientRect();
      return { top: Math.round(b.top), bottom: Math.round(b.bottom), h: Math.round(b.height) };
    };
    const items = {};
    for (const sel of ['.home-head', '.play-row', '#go-room', '#go-rank', '.block:nth-of-type(2) .block-title', '#mode-list', '#mode-desc', '#pool-count', '#genre-list', '.home-foot', '#total-line', '#reset-stats']) {
      items[sel] = r(sel);
    }
    const genres = [...document.querySelectorAll('#genre-list .genre')].map(g => {
      const b = g.getBoundingClientRect();
      return { name: (g.querySelector('.g-name') || {}).textContent, top: Math.round(b.top), h: Math.round(b.height) };
    });
    const modes = [...document.querySelectorAll('#mode-list .mode')].map(g => {
      const b = g.getBoundingClientRect();
      return { name: (g.querySelector('.mode-name') || {}).textContent, top: Math.round(b.top), h: Math.round(b.height) };
    });
    return {
      scrollHeight: doc.scrollHeight,
      clientHeight: doc.clientHeight,
      innerHeight: window.innerHeight,
      bodyScrollHeight: document.body.scrollHeight,
      homeH: Math.round(home.getBoundingClientRect().height),
      lastGenreBottom: genres.length ? Math.max(...genres.map(g => g.top + g.h)) : null,
      footBottom: items['.home-foot'] ? items['.home-foot'].bottom : null,
      items, genres, modes
    };
  });
  m.name = vp.name;
  m.errors = errors;
  results.push(m);
  await ctx.close();
}
await browser.close();
console.log(JSON.stringify(results, null, 1));
