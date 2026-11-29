/* 더코 — 300문제 반영·명장면 이미지 검사 + 390x844 스크린샷 (간단 버전) */
import { chromium } from '/workspace/reelpin-verify-v2.13/node_modules/playwright/index.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8123';
const OUT = process.env.OUT || 'verify-shots';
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
await page.waitForTimeout(700);
console.log('total-line:', await page.locator('#total-line').innerText());
console.log('meta:', await page.getAttribute('meta[name="description"]', 'content'));
await page.screenshot({ path: `${OUT}/local-24-home-300.png` });

// 모든 명장면 이미지 HTTP 확인 + 장면 1개 렌더 확인 (장르별로 한 번씩)
const images = await page.evaluate(() => window.THEKO_DATA.questions.filter((q) => q.type === 'scene').map((q) => q.image));
const uniq = [...new Set(images)];
const broken = [];
for (const p of uniq) {
  const res = await page.request.get(`${BASE}/${p}`);
  if (!res.ok()) broken.push(`${p} -> ${res.status()}`);
}
console.log(`명장면 이미지 ${uniq.length}개 · 정상 ${uniq.length - broken.length}개`);

for (const genreName of ['전체 랜덤 시작', '범죄·느와르', '코미디·휴먼', '로맨스·멜로', '액션·스릴러', '드라마·사극']) {
  await page.goto(BASE + '/index.html', { waitUntil: 'networkidle' });
  await page.waitForTimeout(300);
  const modes = await page.locator('#mode-list .mode').allInnerTexts();
  const idx = modes.findIndex((t) => t.includes('명장면'));
  await page.locator('#mode-list .mode').nth(idx).click();
  await page.waitForTimeout(200);
  const genre = page.locator('#genre-list .genre', { hasText: genreName }).first();
  await genre.click();
  await page.waitForSelector('#screen-quiz.active');
  await page.waitForTimeout(500);
  const info = await page.evaluate(() => {
    const img = document.querySelector('#q-media img');
    return { src: img && img.getAttribute('src'), ok: !!img && img.complete && img.naturalWidth > 0, w: img ? img.naturalWidth : 0, ask: document.getElementById('q-ask').textContent };
  });
  console.log(genreName, '→', info.src, info.ok ? 'OK' : 'FAIL', info.w + 'px');
  if (genreName === '범죄·느와르') await page.screenshot({ path: `${OUT}/local-25-scene-300.png` });
}

console.log('errors:', errs.length ? errs : []);
await browser.close();
process.exit(broken.length || errs.length ? 1 : 0);
