/* 더코 로컬 e2e — 일반 라운드 + 서든데스 (가운데 해설 팝업 · 5초 자동 넘김) */
import { chromium } from '/workspace/reelpin-verify-v2.13/node_modules/playwright/index.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8123';
const OUT = process.env.OUT || 'verify-shots';
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

const report = [];
function log(...args) { console.log(...args); report.push(args.join(' ')); }

async function newPage(browser, nick) {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: IPHONE_UA
  });
// QA 실행은 공개 랭킹판에 쓰지 않는다 (theko_lb_submit 응답만 대체)
await ctx.route('**/rpc/theko_lb_submit', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ saved: true, rank: 1, best: { nickname: 'QA', score: 80 } }) }));
  const page = await ctx.newPage();
  page.on('console', m => { if (m.type() === 'error') page.__errs.push('console: ' + m.text()); });
  page.on('pageerror', e => page.__errs.push('pageerror: ' + e.message));
  page.__errs = [];
  await page.addInitScript((n) => {
    try {
      localStorage.setItem('theko.nick.v1', n);
      localStorage.setItem('theko.visitor.v1', 'qa' + Math.random().toString(36).slice(2, 12));
    } catch (e) {}
  }, nick || 'QA관객');
  return page;
}

/* 현재 문제의 정답 보기 위치 + 문제 ID */
async function currentQuestion(page) {
  return page.evaluate(() => {
    const type = document.getElementById('q-type').textContent || '';
    const isQuote = type.indexOf('명대사') >= 0;
    const mediaText = (document.getElementById('q-media').innerText || '').trim();
    const img = document.querySelector('#q-media img');
    const src = img ? img.getAttribute('src') : '';
    const opts = Array.from(document.querySelectorAll('#options .option')).map(b => b.querySelector('.opt-text').textContent.trim());
    const list = window.THEKO_DATA.questions;
    let q = null;
    if (isQuote) q = list.find(x => x.quote === mediaText);
    else q = list.find(x => src && x.image && src.endsWith(x.image));
    const right = q ? (q.type === 'quote' ? q.film : q.answer) : null;
    return { id: q ? q.id : null, isQuote, opts, right, index: right ? opts.indexOf(right) : -1 };
  });
}

/* 보기를 고르면 가운데 해설 팝업이 뜬다 */
async function answerCurrent(page, correct) {
  const q = await currentQuestion(page);
  const idx = correct ? (q.index >= 0 ? q.index : 0) : (q.index === 0 ? 1 : 0);
  await page.locator('#options .option').nth(idx).click();
  await page.waitForSelector('#reveal:not([hidden])');
  return q;
}

async function nextQuestion(page) {
  await page.locator('#rv-next').click();
  await page.locator('#reveal').waitFor({ state: 'hidden' });
  await page.waitForTimeout(120);
}

async function advanceIfOpen(page) {
  if (await page.locator('#reveal').isVisible()) await nextQuestion(page);
}

const browser = await chromium.launch({ args: ['--no-sandbox'] });

/* ───────── A. 일반 라운드 ───────── */
const page = await newPage(browser, 'QA관객');
await page.goto(BASE + '/index.html', { waitUntil: 'networkidle' });
await page.waitForTimeout(800);

await page.locator('#genre-list .genre').first().click();
await page.waitForSelector('#screen-quiz.active');
await page.waitForTimeout(500);
log('A1 quiz started, header:', await page.locator('#q-index').innerText(), '|', await page.locator('#q-genre').innerText());
await page.screenshot({ path: `${OUT}/local-02-quiz.png`, fullPage: false });

const soloIds = [];
for (let i = 0; i < 10; i++) {
  const q = await answerCurrent(page, i < 7);
  soloIds.push(q.id);

  if (i === 0) {
    /* 팝업 내용 · 가운데 정렬 · 카운트다운 */
    const box = await page.evaluate(() => {
      const r = document.querySelector('#reveal-card').getBoundingClientRect();
      return { cx: Math.round(r.x + r.width / 2), cy: Math.round(r.y + r.height / 2), w: Math.round(r.width) };
    });
    log('A2 popup box cx/cy/w:', box.cx, box.cy, box.w, '| viewport center 195/422');
    log('A2 head:', await page.locator('#rv-head').innerText(), '| film:', await page.locator('#rv-film').innerText(),
      '| meta:', await page.locator('#rv-meta').innerText(), '| btn:', await page.locator('#rv-next-label').innerText());
    const c0 = await page.locator('#rv-count').innerText();
    await page.waitForTimeout(1400);
    const c1 = await page.locator('#rv-count').innerText();
    log('A2 countdown:', c0, '->', c1, '| auto:', await page.locator('#rv-auto').innerText(),
      '| bar:', await page.evaluate(() => document.getElementById('rv-progress-fill').style.width));
    await page.screenshot({ path: `${OUT}/local-03-reveal-popup.png`, fullPage: false });

    /* 버튼으로 즉시 넘기기 */
    const t0 = Date.now();
    await nextQuestion(page);
    log('A3 button next in', Date.now() - t0, 'ms ->', await page.locator('#q-index').innerText());
    continue;
  }

  if (i === 1) {
    /* 아무것도 누르지 않고 5초 뒤 자동 넘김 */
    const before = await page.locator('#q-index').innerText();
    const t0 = Date.now();
    await page.locator('#reveal').waitFor({ state: 'hidden', timeout: 8000 });
    await page.waitForTimeout(160);
    log('A4 auto advance after', Date.now() - t0, 'ms:', before, '->', await page.locator('#q-index').innerText(),
      '| reveal hidden:', await page.locator('#reveal').isHidden());
    continue;
  }

  await nextQuestion(page);
}
await page.waitForSelector('#screen-result.active');
await page.waitForTimeout(1600);
log('A5 result:', await page.locator('#r-score').innerText(), await page.locator('#r-grade').innerText(), '|', await page.locator('#r-sub').innerText());
log('A6 rank:', await page.locator('#rank-pos').innerText(), await page.locator('#rank-note').innerText(), '| 닉:', await page.locator('#rank-name').innerText());
await page.screenshot({ path: `${OUT}/local-04-result.png`, fullPage: true });

/* 도전장 링크 만들기 */
await page.locator('#make-challenge').click();
await page.waitForSelector('#challenge-link:not([hidden])', { timeout: 15000 });
const chUrl = await page.locator('#challenge-url').inputValue();
log('A7 challenge link:', chUrl);
await page.screenshot({ path: `${OUT}/local-05-challenge-link.png`, fullPage: true });

/* ───────── B. 서든데스 ───────── */
await page.locator('#home').click();
await page.waitForSelector('#screen-home.active');
await page.locator('#mode-list .mode').nth(3).click();
await page.waitForTimeout(300);
log('B1 sudden mode desc:', await page.locator('#mode-desc').innerText(), '| pool:', await page.locator('#pool-count').innerText());
await page.locator('#genre-list .genre').first().click();
await page.waitForSelector('#screen-quiz.active');
await page.waitForTimeout(400);
log('B2 sudden hud visible:', await page.locator('#sudden-bar').isVisible(), '| lives:', await page.locator('#lives').innerText(), '| timer:', await page.locator('#timer-num').innerText());
await page.screenshot({ path: `${OUT}/local-06-sudden.png`, fullPage: false });

for (let i = 0; i < 3; i++) {
  await answerCurrent(page, true);
  await advanceIfOpen(page);
}
await answerCurrent(page, true);
log('B3 after 4 correct, lives:', await page.locator('#lives').innerText(), '| combo:', await page.locator('#combo').innerText(),
  '| popup chips:', (await page.locator('#rv-extra').isVisible()) ? await page.locator('#rv-extra').innerText() : '(없음)');
await advanceIfOpen(page);
await page.waitForTimeout(150);

/* 시간 초과로 목숨 1개 잃는지 (15초 대기) */
const beforeLives = await page.locator('#lives').innerText();
await page.waitForSelector('#reveal:not([hidden])', { timeout: 20000 });
log('B4 timeout -> lives:', beforeLives, '->', await page.locator('#lives').innerText(), '| popup:', await page.locator('#rv-head').innerText(),
  '| chips:', await page.locator('#rv-extra').innerText());
await page.screenshot({ path: `${OUT}/local-07-sudden-timeout.png`, fullPage: false });
await advanceIfOpen(page);

/* 남은 목숨 소진 */
for (let i = 0; i < 2; i++) {
  const alive = await page.locator('#screen-quiz').isVisible();
  if (!alive) break;
  await answerCurrent(page, false);
  const label = await page.locator('#rv-next-label').innerText();
  log('B5 wrong popup:', await page.locator('#rv-head').innerText(), '| btn:', label, '| lives:', await page.locator('#lives').innerText());
  await advanceIfOpen(page);
  await page.waitForTimeout(200);
}
await page.waitForSelector('#screen-result.active', { timeout: 10000 });
await page.waitForTimeout(1200);
log('B6 sudden result:', await page.locator('#r-score').innerText(), await page.locator('#r-score-unit').innerText(), '|', await page.locator('#r-grade').innerText(), '|', await page.locator('#r-sub').innerText());
log('B7 sudden rank:', await page.locator('#rank-title').innerText(), await page.locator('#rank-pos').innerText());
await page.screenshot({ path: `${OUT}/local-08-sudden-result.png`, fullPage: true });

/* ───────── C. 팝업 떠 있는 채로 뒤로가기(←) → 타이머 정리 ───────── */
await page.locator('#home').click();
await page.waitForSelector('#screen-home.active');
await page.locator('#genre-list .genre').first().click();
await page.waitForSelector('#screen-quiz.active');
await answerCurrent(page, true);
await page.locator('#quit').click();
await page.waitForSelector('#screen-home.active');
await page.waitForTimeout(6200);
log('C1 back with popup open -> home:', await page.locator('#screen-home').isVisible(),
  '| reveal hidden:', await page.locator('#reveal').isHidden(),
  '| quiz:', await page.locator('#screen-quiz').isVisible());

log('errors:', JSON.stringify(page.__errs), '| jsErrors:', JSON.stringify(await page.evaluate(() => window.__thekoErrors)));
log('doc width:', await page.evaluate(() => document.documentElement.scrollWidth));

console.log('\nCHALLENGE_URL=' + chUrl);
await browser.close();
