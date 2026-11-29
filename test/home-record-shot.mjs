// 최고 기록이 있는 상태 + 360px 폭에서 장르 타일이 깨지지 않는지 확인
import { chromium } from '/workspace/.local/pw/node_modules/playwright/index.mjs';

const URL = process.argv[2] || 'https://deoco.vercel.app/';
const browser = await chromium.launch();
for (const vp of [{ w: 390, h: 700 }, { w: 360, h: 640 }]) {
  const ctx = await browser.newContext({
    viewport: { width: vp.w, height: vp.h }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
  });
  await ctx.addInitScript(() => {
    const stats = {};
    // statKey(genre, mode) 형식 확인용: 앱이 읽는 키 구조를 그대로 흉내
    const rec = (best, acc, streak) => ({ plays: 3, best, bestAcc: acc, bestStreak: streak, maxCombo: streak });
    stats['all:quote'] = rec(100, 100, 10);
    stats['crime:quote'] = rec(100, 97, 9);
    stats['comedy:quote'] = rec(90, 90, 8);
    stats['romance:quote'] = rec(85, 88, 7);
    stats['action:quote'] = rec(80, 84, 6);
    stats['drama:quote'] = rec(70, 79, 5);
    localStorage.setItem('theko.stats.v1', JSON.stringify(stats));
  });
  const page = await ctx.newPage();
  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.waitForTimeout(700);
  await page.screenshot({ path: `/workspace/movie-quiz-web/verify-shots/live/home-20261129/live-record-${vp.w}x${vp.h}.png` });
  const info = await page.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    scrollH: document.documentElement.scrollHeight,
    clientH: document.documentElement.clientHeight,
    tiles: [...document.querySelectorAll('#genre-list .genre')].map(g => ({
      name: g.querySelector('.g-name').textContent,
      text: g.innerText.replace(/\n/g, ' / '),
      overflow: g.scrollWidth > g.clientWidth + 1
    })),
    cta: document.querySelector('.genre-all').innerText.replace(/\n/g, ' / ')
  }));
  console.log(vp.w + 'x' + vp.h, JSON.stringify(info, null, 1));
  await ctx.close();
}
await browser.close();
