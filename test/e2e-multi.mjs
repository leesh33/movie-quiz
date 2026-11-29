/* 더코 로컬 e2e — 비동기 도전장 + 실시간 방 대결 (두 컨텍스트 동시) */
import { chromium } from '/workspace/reelpin-verify-v2.13/node_modules/playwright/index.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8123';
const OUT = process.env.OUT || 'verify-shots';
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

function log(...args) { console.log(...args); }

async function newPage(browser, nick) {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: IPHONE_UA
  });
  const page = await ctx.newPage();
  page.__errs = [];
  page.on('console', m => { if (m.type() === 'error') page.__errs.push('console: ' + m.text()); });
  page.on('pageerror', e => page.__errs.push('pageerror: ' + e.message));
  await ctx.route('**/rpc/theko_lb_submit', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ saved: true, rank: 1, best: { nickname: 'QA', score: 80 } }) }));
  await page.addInitScript((n) => {
    try {
      localStorage.setItem('theko.nick.v1', n);
      if (!localStorage.getItem('theko.visitor.v1')) {
        localStorage.setItem('theko.visitor.v1', 'qa' + Math.random().toString(36).slice(2, 12));
      }
    } catch (e) {}
  }, nick || 'QA관객');
  return page;
}

async function newAnonPage(browser) {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: IPHONE_UA
  });
  const page = await ctx.newPage();
  page.__errs = [];
  page.on('console', m => { if (m.type() === 'error') page.__errs.push('console: ' + m.text()); });
  page.on('pageerror', e => page.__errs.push('pageerror: ' + e.message));
  await ctx.route('**/rpc/theko_lb_submit', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ saved: true, rank: 1, best: { nickname: 'QA', score: 80 } }) }));
  await page.addInitScript(() => {
    try {
      localStorage.removeItem('theko.nick.v1');
      if (!localStorage.getItem('theko.visitor.v1')) {
        localStorage.setItem('theko.visitor.v1', 'qa' + Math.random().toString(36).slice(2, 12));
      }
    } catch (e) {}
  });
  return page;
}

async function currentQuestion(page) {
  return page.evaluate(() => {
    const type = document.getElementById('q-type').textContent || '';
    const isQuote = type.indexOf('명대사') >= 0;
    const mediaText = (document.getElementById('q-media').innerText || '').trim();
    const img = document.querySelector('#q-media img');
    const src = img ? img.getAttribute('src') : '';
    const opts = Array.from(document.querySelectorAll('#options .option')).map(b => b.querySelector('.opt-text').textContent.trim());
    const list = window.THEKO_DATA.questions;
    let q = isQuote ? list.find(x => x.quote === mediaText) : list.find(x => src && x.image && src.endsWith(x.image));
    const right = q ? (q.type === 'quote' ? q.film : q.answer) : null;
    return { id: q ? q.id : null, opts, right, index: right ? opts.indexOf(right) : -1 };
  });
}

async function answerCurrent(page, correct) {
  const q = await currentQuestion(page);
  const idx = correct ? (q.index >= 0 ? q.index : 0) : (q.index === 0 ? 1 : 0);
  await page.locator('#options .option').nth(idx).click();
  await page.waitForSelector('#reveal:not([hidden])');
  return q;
}

async function advance(page) {
  await page.locator('#rv-next').click();
  await page.locator('#reveal').waitFor({ state: 'hidden' });
}

async function playRound(page, correctCount, total = 10, onPopup) {
  const ids = [];
  for (let i = 0; i < total; i++) {
    const q = await answerCurrent(page, i < correctCount);
    ids.push(q.id);
    if (onPopup) await onPopup(page, i);
    await advance(page);
    await page.waitForTimeout(110);
  }
  return ids;
}

const browser = await chromium.launch({ args: ['--no-sandbox'] });

/* ───────── C. 비동기 도전장 ───────── */
const A = await newPage(browser, 'QA호스트');
await A.goto(BASE + '/index.html', { waitUntil: 'networkidle' });
await A.waitForTimeout(600);
await A.locator('#genre-list .genre').first().click();
const idsA = await playRound(A, 7);
await A.waitForSelector('#screen-result.active');
await A.waitForTimeout(1200);
await A.locator('#make-challenge').click();
await A.waitForSelector('#challenge-link:not([hidden])', { timeout: 15000 });
const chUrl = await A.locator('#challenge-url').inputValue();
log('C1 도전장 링크:', chUrl);
log('C2 호스트 점수:', await A.locator('#r-score').innerText(), '| 문제수:', idsA.length);
await A.screenshot({ path: `${OUT}/local-10-challenge-link.png`, fullPage: false });

const B = await newPage(browser, 'QA도전자');
await B.goto(chUrl, { waitUntil: 'networkidle' });
await B.waitForSelector('#screen-ch-intro.active');
log('C3 도전장 안내:', (await B.locator('#ch-name').innerText()), '|', (await B.locator('#ch-score').innerText()), '|', (await B.locator('#ch-time').innerText()));
await B.screenshot({ path: `${OUT}/local-11-challenge-intro.png`, fullPage: true });

await B.locator('#ch-accept').click();
await B.waitForSelector('#screen-quiz.active');
await B.waitForTimeout(300);
log('C4 vs bar:', (await B.locator('#vs-bar').innerText()).replace(/\n/g, ' '));
const idsB = await playRound(B, 8, 10, async (p, i) => {
  if (i === 0) log('C4b 도전자 비교 뱃지:', await p.locator('#rv-extra').innerText());
});
await B.waitForSelector('#screen-ch-result.active');
await B.waitForTimeout(600);
log('C5 같은 문제/같은 순서:', JSON.stringify(idsA) === JSON.stringify(idsB));
log('C6 판정:', await B.locator('#chv-verdict').innerText(), '|', await B.locator('#chv-sub').innerText());
log('C7 카드:', await B.locator('#chv-me-meta').innerText(), 'vs', await B.locator('#chv-them-meta').innerText());
await B.screenshot({ path: `${OUT}/local-12-challenge-result.png`, fullPage: true });

await B.locator('#chv-make').click();
await B.waitForSelector('#chv-link:not([hidden])', { timeout: 15000 });
log('C8 내 도전장 만들기:', await B.locator('#chv-url').inputValue());

/* ───────── D. 실시간 방 대결 (2~4인 개편분은 test/e2e-room4.mjs 가 검증) ───────── */
if (process.env.SKIP_ROOM !== '1') {
await A.goto(BASE + '/index.html', { waitUntil: 'networkidle' });
await A.locator('#go-room').click();
await A.waitForSelector('#screen-room-entry.active');
log('D0 호스트 닉네임 기본값:', JSON.stringify(await A.locator('#room-nick').inputValue()));
await A.locator('#room-nick').fill('QA호스트');
await A.locator('#room-create').click();
await A.waitForSelector('#screen-room.active');
const code = (await A.locator('#lobby-code').innerText()).trim();
log('D1 방 코드:', code);

await B.goto(BASE + '/index.html?room=' + code, { waitUntil: 'networkidle' });
await B.waitForSelector('#screen-room-entry.active');
log('D2 초대 링크 안내:', (await B.locator('#room-entry-note').innerText()).slice(0, 40));
log('D2b 초대 링크 닉네임 기본값:', JSON.stringify(await B.locator('#room-nick').inputValue()), '| 입장 전 로비 진입:', await B.locator('#screen-room').isVisible());
await B.screenshot({ path: `${OUT}/local-13-room-entry.png`, fullPage: true });
await B.locator('#room-nick').fill('QA도전2');
await B.locator('#room-join').click();
await B.waitForSelector('#screen-room.active');
log('D2c 저장된 닉네임:', await B.evaluate(() => localStorage.getItem('theko.nick.v1')));

await A.waitForTimeout(3500);
log('D3 로비 인원(A):', await A.locator('#lobby-players .lobby-player:not(.empty)').count(),
    '| 시작버튼 활성:', !(await A.locator('#room-start').isDisabled()),
    '| 게스트 이름:', (await A.locator('#lobby-players').innerText()).replace(/\n/g, ' '));
log('D3 로비 인원(B):', await B.locator('#lobby-players .lobby-player:not(.empty)').count(),
    '| 상태:', await B.locator('#lobby-status').innerText());
await A.screenshot({ path: `${OUT}/local-14-room-lobby.png`, fullPage: true });

await A.locator('#room-start').click();
await A.waitForSelector('#screen-quiz.active');
await B.waitForSelector('#screen-quiz.active', { timeout: 10000 });
await B.waitForTimeout(400);
const firstA = await currentQuestion(A);
const firstB = await currentQuestion(B);
log('D4 동시 출제(첫 문제 동일):', firstA.id === firstB.id, firstA.id, firstB.id);
await A.screenshot({ path: `${OUT}/local-15-room-quiz.png`, fullPage: false });

for (let i = 0; i < 10; i++) {
  await answerCurrent(A, i < 8);
  await answerCurrent(B, i < 6);
  const aQuiz = await A.locator('#screen-quiz.active').count();
  const bQuiz = await B.locator('#screen-quiz.active').count();
  console.log('  step', i, 'aQuiz', aQuiz, 'bQuiz', bQuiz, 'A idx', await A.locator('#q-index').innerText(), 'B idx', await B.locator('#q-index').innerText(),
    '| A popup', await A.locator('#rv-head').innerText(), '| B popup', await B.locator('#rv-head').innerText());
  if (!aQuiz || !bQuiz) break;
  await advance(A);
  await advance(B);
  await A.waitForTimeout(160);
}

await A.waitForSelector('#screen-room-result.active', { timeout: 10000 });
await A.waitForTimeout(1200);
await B.waitForSelector('#screen-room-result.active', { timeout: 10000 });
await B.waitForTimeout(1200);
log('D5 A 결과:', await A.locator('#rm-verdict').innerText(), '|', await A.locator('#rm-sub').innerText(), '|', await A.locator('#rm-me-meta').innerText(), 'vs', await A.locator('#rm-them-meta').innerText());
log('D6 B 결과:', await B.locator('#rm-verdict').innerText(), '|', await B.locator('#rm-me-meta').innerText(), 'vs', await B.locator('#rm-them-meta').innerText());
await A.screenshot({ path: `${OUT}/local-16-room-result.png`, fullPage: true });
await B.screenshot({ path: `${OUT}/local-17-room-result-guest.png`, fullPage: true });

}

/* ───────── E. 랭킹 화면 ───────── */
await A.goto(BASE + '/index.html', { waitUntil: 'networkidle' });
await A.locator('#go-rank').click();
await A.waitForSelector('#screen-rank.active');
await A.waitForTimeout(1500);
log('E1 랭킹 행 수:', await A.locator('#rank-list .rank-row').count());
log('E2 내 기록:', await A.locator('#rank-self').isVisible());
await A.screenshot({ path: `${OUT}/local-18-ranking.png`, fullPage: true });
await A.locator('#rank-tab-sudden').click();
await A.waitForTimeout(1400);
log('E3 서든데스 랭킹 행 수:', await A.locator('#rank-list .rank-row').count());
await A.screenshot({ path: `${OUT}/local-19-ranking-sudden.png`, fullPage: true });

/* ───────── F. 결과 카드 PNG (Paperlogy 캔버스) ───────── */
await A.goto(BASE + '/index.html', { waitUntil: 'networkidle' });
await A.waitForTimeout(600);
await A.locator('#mode-list .mode').first().click();
await A.locator('#genre-list .genre').nth(1).click();
await A.waitForSelector('#screen-quiz.active');
for (let i = 0; i < 10; i++) {
  await answerCurrent(A, i < 8);
  await advance(A);
  await A.waitForTimeout(110);
}
await A.waitForSelector('#screen-result.active');
await A.waitForTimeout(800);
const [dl] = await Promise.all([A.waitForEvent('download'), A.locator('#share').click()]);
await dl.saveAs(`${OUT}/local-20-share-card.png`);
log('F1 카드 파일:', dl.suggestedFilename());

/* ───────── G. 저장된 닉네임이 없는 새 기기 — 방 만들기 전 닉네임 확인 ───────── */
const G = await newAnonPage(browser);
await G.goto(BASE + '/index.html', { waitUntil: 'networkidle' });
await G.locator('#go-room').click();
await G.waitForSelector('#screen-room-entry.active');
log('G1 저장 닉네임 없음 → 입력란:', JSON.stringify(await G.locator('#room-nick').inputValue()),
  '| placeholder:', await G.locator('#room-nick').getAttribute('placeholder'));
await G.locator('#room-create').click();
await G.waitForTimeout(300);
log('G2 빈 닉네임 차단:', await G.locator('#room-nick-error').isVisible(), '|',
  await G.locator('#room-nick-error').innerText().catch(() => ''), '| 입장화면 유지:', await G.locator('#screen-room-entry').isVisible());
await G.screenshot({ path: `${OUT}/local-23-room-nick-required.png`, fullPage: false, timeout: 15000 }).catch(() => {});
await G.locator('#room-nick').fill('새관객');
await G.waitForTimeout(120);
log('G3 입력 후 오류 해제:', await G.locator('#room-nick-error').isHidden());
await G.locator('#room-create').click();
await G.waitForSelector('#screen-room.active', { timeout: 10000 });
await G.waitForTimeout(1500);
log('G4 로비 내 이름:', (await G.locator('#lobby-players').innerText()).replace(/\n/g, ' '),
  '| 코드:', (await G.locator('#lobby-code').innerText()).trim());
log('G5 저장된 닉네임:', await G.evaluate(() => localStorage.getItem('theko.nick.v1')));
await G.locator('#room-leave').click();
log('G errors:', JSON.stringify(G.__errs));

log('A errors:', JSON.stringify(A.__errs), '| jsErrors:', JSON.stringify(await A.evaluate(() => window.__thekoErrors)));
log('B errors:', JSON.stringify(B.__errs), '| jsErrors:', JSON.stringify(await B.evaluate(() => window.__thekoErrors)));
await browser.close();
