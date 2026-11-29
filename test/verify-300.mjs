/* 더코 — 300문제 확장 검증: 모든 모드×장르 10문제(100점 만점) + 신규 명장면 렌더/스크린샷
 * 실행: BASE=http://127.0.0.1:8124 node test/verify-300.mjs
 */
import { chromium } from '/workspace/reelpin-verify-v2.13/node_modules/playwright/index.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8124';
const OUT = process.env.OUT || 'verify-shots/v300';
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

const checks = [];
const check = (name, ok, detail = '') => { checks.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`); };

await page.goto(BASE + '/index.html', { waitUntil: 'networkidle' });
await page.waitForTimeout(800);

const stat = await page.evaluate(() => ({
  n: window.THEKO_DATA.questions.length,
  quotes: window.THEKO_DATA.questions.filter((q) => q.type === 'quote').length,
  scenes: window.THEKO_DATA.questions.filter((q) => q.type === 'scene').length,
  total: document.getElementById('total-line').textContent.trim(),
  docW: document.documentElement.scrollWidth,
  docH: document.documentElement.scrollHeight,
  viewH: window.innerHeight
}));
check('총 300문제', stat.n === 300, `${stat.n}문제`);
check('명대사 250 · 명장면 50', stat.quotes === 250 && stat.scenes === 50, `${stat.quotes}/${stat.scenes}`);
check('홈 합계 문구에 300문제 표기', /300문제/.test(stat.total), stat.total);
check('390px 가로 넘침 없음', stat.docW <= 390, `${stat.docW}px`);
await page.screenshot({ path: `${OUT}/home-300.png` });

const modes = ['명대사', '명장면', '혼합'];
for (const modeLabel of modes) {
  const buttons = page.locator('#mode-list .mode');
  const labels = await buttons.allInnerTexts();
  const idx = labels.findIndex((t) => t.includes(modeLabel));
  await buttons.nth(idx).click();
  await page.waitForTimeout(200);
  const counts = await page.locator('#genre-list .genre .g-count').allInnerTexts();
  const pool = await page.locator('#pool-count').innerText();
  const ok = counts.length === 6 && counts.every((c) => c.trim() === '10문제');
  check(`${modeLabel} × 전체 장르 = 10문제`, ok, counts.map((c) => c.trim()).join(', ') + ' / ' + pool.trim());
}

// 장르별 명장면 진입 → 이미지 로드 + 신규 장면 확인
const genreNames = await page.locator('#genre-list .genre .g-name').allInnerTexts();
const newImages = [];
const seenNew = new Set();
for (let g = 1; g < genreNames.length; g++) {
  let found = null;
  let firstInfo = null;
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      await page.goto(BASE + '/index.html', { waitUntil: 'networkidle' });
      await page.waitForSelector('#mode-list .mode', { timeout: 15000 });
      await page.waitForTimeout(250);
      await page.locator('#mode-list .mode', { hasText: '명장면' }).first().click();
      await page.waitForTimeout(180);
      await page.locator('#genre-list .genre').nth(g).click({ timeout: 15000 });
      await page.waitForSelector('#screen-quiz.active', { timeout: 15000 });
      await page.waitForTimeout(500);
      const info = await page.evaluate(() => {
        const img = document.querySelector('#q-media img');
        return { src: img && img.getAttribute('src'), ok: !!img && img.complete && img.naturalWidth >= 800, w: img ? img.naturalWidth : 0 };
      });
      if (attempt === 0) firstInfo = info;
      if (info.ok && /-(07|08|09|10)\.jpg$/.test(info.src || '')) {
        found = info;
        break;
      }
    } catch (e) {
      if (attempt === 7) console.log('  retry failed:', e.message.split('\n')[0]);
      await page.waitForTimeout(800);
    }
  }
  check(`${genreNames[g]} 명장면 이미지 로드`, !!firstInfo && firstInfo.ok, `${firstInfo && firstInfo.src} (${firstInfo && firstInfo.w}px)`);
  if (found) {
    newImages.push({ genre: genreNames[g], src: found.src });
    seenNew.add(found.src);
    await page.screenshot({ path: `${OUT}/scene-new-${g}.png` });
  }
}
check('5개 장르 모두 신규 명장면 확인', new Set(newImages.map((x) => x.genre)).size === 5, newImages.map((x) => `${x.genre}:${x.src}`).join(' / '));

const imgs = await page.evaluate(() => [...new Set(window.THEKO_DATA.questions.filter((q) => q.type === 'scene').map((q) => q.image))]);
let broken = 0;
for (const p of imgs) {
  const res = await page.request.get(`${BASE}/${p}`);
  if (!res.ok()) broken++;
}
check(`명장면 이미지 ${imgs.length}장 HTTP 200`, broken === 0, `broken ${broken}`);

check('콘솔·페이지 오류 없음', errs.length === 0, errs.slice(0, 3).join(' | '));

console.log(`\n${checks.filter((c) => c.ok).length}/${checks.length} PASS`);
await browser.close();
process.exit(checks.every((c) => c.ok) ? 0 : 1);
