/* 더코 — App Store 스토어 스크린샷 (iPhone 6.7" · 1290×2796)
 *
 *   node test/store-shots.mjs [baseUrl] [outDir]
 *
 * · 실제 라이브 앱을 430×932(3배) 로 띄워 화면을 그대로 찍는다. 합성·편집 없음.
 * · 실시간 대결은 진짜 방을 만들어 4명이 입장한 상태를 찍는다(방은 끝나면 사라진다).
 * · 공개 랭킹에는 쓰지 않는다(theko_lb_submit 차단).
 */
import { chromium } from '/workspace/.local/pw/node_modules/playwright/index.mjs';
import { mkdirSync } from 'node:fs';

const BASE = process.argv[2] || 'https://deoco.vercel.app';
const OUT = process.argv[3] || 'store-assets/iphone-6.7';
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const VIEW = { width: 430, height: 932 };

mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({
  env: { ...process.env, TMPDIR: '/workspace/.chrometmp' },
  args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--disable-accelerated-2d-canvas', '--disable-extensions'],
});

async function newCtx() {
  const ctx = await browser.newContext({
    viewport: VIEW, deviceScaleFactor: 3, isMobile: true, hasTouch: true, userAgent: IPHONE_UA,
    locale: 'ko-KR', timezoneId: 'Asia/Seoul',
  });
  await ctx.route('**/rpc/theko_lb_submit', (r) => r.abort());
  return ctx;
}

async function shot(page, name) {
  await page.waitForTimeout(450);
  await page.screenshot({ path: `${OUT}/${name}.png`, animations: 'disabled' });
  console.log('찍음', name);
}

/* ── 1. 홈 ── */
const ctxHome = await newCtx();
const home = await ctxHome.newPage();
await home.goto(BASE + '/index.html', { waitUntil: 'networkidle' });
await home.evaluate(() => { try { localStorage.clear(); } catch (e) {} });
await home.reload({ waitUntil: 'networkidle' });
await home.waitForTimeout(900);
await shot(home, '01-home');

/* ── 2. 명대사 문제 ── */
await home.locator('#mode-list button').nth(0).click();
await home.waitForTimeout(250);
await home.locator('#genre-list button').nth(0).click();     // 전체 랜덤 시작
await home.waitForSelector('#screen-quiz.active');
await home.waitForTimeout(700);
await shot(home, '02-quote');

/* ── 3. 명장면 문제 ── */
await home.goto(BASE + '/index.html', { waitUntil: 'networkidle' });
await home.locator('#mode-list button').nth(1).click();
await home.waitForTimeout(250);
await home.locator('#genre-list button').nth(0).click();
await home.waitForSelector('#screen-quiz.active');
await home.waitForFunction(() => {
  const img = document.querySelector('#q-media img');
  return !!img && img.complete && img.naturalWidth > 0;
}, null, { timeout: 15000 });
await shot(home, '03-scene');

/* ── 4. 결과 (10문제 완주 · 8점) ── */
async function currentQuestion(page) {
  return page.evaluate(() => {
    const type = document.getElementById('q-type').textContent || '';
    const isQuote = type.indexOf('명대사') >= 0;
    const mediaText = (document.getElementById('q-media').innerText || '').trim();
    const img = document.querySelector('#q-media img');
    const src = img ? img.getAttribute('src') : '';
    const opts = Array.from(document.querySelectorAll('#options .option')).map((b) => b.querySelector('.opt-text').textContent.trim());
    const list = window.THEKO_DATA.questions;
    const q = isQuote ? list.find((x) => x.quote === mediaText) : list.find((x) => src && x.image && src.endsWith(x.image));
    const right = q ? (q.type === 'quote' ? q.film : q.answer) : null;
    return { index: right ? opts.indexOf(right) : -1 };
  });
}

await home.goto(BASE + '/index.html', { waitUntil: 'networkidle' });
await home.locator('#mode-list button').nth(0).click();
await home.waitForTimeout(200);
await home.locator('#genre-list button').nth(0).click();
await home.waitForSelector('#screen-quiz.active');
for (let i = 1; i <= 10; i += 1) {
  await home.waitForFunction((want) => (document.getElementById('q-index').textContent || '').trim().indexOf(want + ' / ') === 0, i, { timeout: 15000 });
  const q = await currentQuestion(home);
  const wantCorrect = i <= 8;                       // 8문제 정답 → 80점
  const idx = q.index >= 0 ? q.index : 0;
  const pick = wantCorrect ? idx : (idx === 0 ? 1 : 0);
  await home.locator('#options .option').nth(pick).click();
  // 해설 팝업이 떠 있으면 닫고 다음 문제로
  await home.waitForSelector('#reveal:not([hidden])', { timeout: 12000 }).catch(() => {});
  if (await home.locator('#reveal:not([hidden])').count()) {
    await home.evaluate(() => { document.getElementById('rv-next').click(); });
  }
  await home.waitForTimeout(350);
}
await home.waitForSelector('#screen-result.active', { timeout: 20000 });
await home.waitForTimeout(1100);
await shot(home, '04-result');

/* ── 5. 서든데스 ── */
await home.goto(BASE + '/index.html', { waitUntil: 'networkidle' });
await home.locator('#mode-list button').nth(3).click();
await home.waitForTimeout(250);
await home.locator('#genre-list button').nth(0).click();
await home.waitForSelector('#screen-quiz.active');
await home.waitForTimeout(900);
await shot(home, '07-sudden');

/* ── 5. 전체 랭킹 ── */
await home.goto(BASE + '/index.html', { waitUntil: 'networkidle' });
await home.locator('#go-rank').click();
await home.waitForSelector('#screen-rank.active');
await home.waitForTimeout(1500);
await shot(home, '06-rank');

/* ── 5. 실시간 4인 대결 ── */
const ctxRoom = await newCtx();
const A = await ctxRoom.newPage();
await A.goto(BASE + '/index.html', { waitUntil: 'networkidle' });
await A.locator('#go-room').click();
await A.waitForSelector('#screen-room-entry.active');
await A.locator('#room-nick').fill('영화광집사');
await A.locator('#room-create').click();
await A.waitForSelector('#screen-room.active', { timeout: 20000 });
const code = (await A.locator('#lobby-code').innerText()).trim();

for (const nick of ['팝콘러버', '시네필김', '무비덕후']) {
  const p = await ctxRoom.newPage();
  await p.goto(`${BASE}/index.html?room=${code}`, { waitUntil: 'networkidle' });
  await p.waitForSelector('#screen-room-entry.active');
  await p.locator('#room-nick').fill(nick);
  await p.locator('#room-join').click();
  await p.waitForSelector('#screen-room.active', { timeout: 20000 });
}
await A.waitForFunction(() => document.getElementById('lobby-count').textContent.indexOf('4 / 4') >= 0, null, { timeout: 20000 });
await A.waitForTimeout(800);
await A.locator('#room-start').click();
await A.waitForSelector('#screen-quiz.active', { timeout: 20000 });
await A.waitForFunction(() => (document.getElementById('q-index').textContent || '').trim().indexOf('1 / ') === 0, null, { timeout: 20000 });
await A.waitForTimeout(700);
await shot(A, '05-room4');

await browser.close();
console.log('저장:', OUT);
