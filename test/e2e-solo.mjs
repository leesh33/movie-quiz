/* 더코 로컬 e2e — 일반 라운드 + 서든데스 */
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

async function answerCurrent(page, correct) {
  const q = await currentQuestion(page);
  const idx = correct ? (q.index >= 0 ? q.index : 0) : (q.index === 0 ? 1 : 0);
  await page.locator('#options .option').nth(idx).click();
  await page.waitForSelector('#next-btn:not([hidden])');
  return q;
}

async function nextQuestion(page) {
  await page.locator('#next-btn').click();
}

async function playRound(page, correctCount, onStep) {
  const seen = [];
  for (let i = 0; i < 10; i++) {
    const q = await answerCurrent(page, i < correctCount);
    seen.push(q.id);
    if (onStep) await onStep(page, i);
    await nextQuestion(page);
    await page.waitForTimeout(120);
  }
  return seen;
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
    log('A2 q1 id/right:', q.id, q.right);
    await page.screenshot({ path: `${OUT}/local-03-feedback.png`, fullPage: false });
  }
  await nextQuestion(page);
  await page.waitForTimeout(120);
}
await page.waitForSelector('#screen-result.active');
await page.waitForTimeout(1600);
log('A3 result:', await page.locator('#r-score').innerText(), await page.locator('#r-grade').innerText(), '|', await page.locator('#r-sub').innerText());
log('A4 rank:', await page.locator('#rank-pos').innerText(), await page.locator('#rank-note').innerText(), '| 닉:', await page.locator('#rank-name').innerText());
await page.screenshot({ path: `${OUT}/local-04-result.png`, fullPage: true });

/* 도전장 링크 만들기 */
await page.locator('#make-challenge').click();
await page.waitForSelector('#challenge-link:not([hidden])', { timeout: 15000 });
const chUrl = await page.locator('#challenge-url').inputValue();
log('A5 challenge link:', chUrl);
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
  await nextQuestion(page);
  await page.waitForTimeout(120);
}
await answerCurrent(page, true);
log('B3 after 4 correct, lives:', await page.locator('#lives').innerText(), '| combo:', await page.locator('#combo').innerText());
await nextQuestion(page);
await page.waitForTimeout(150);

/* 시간 초과로 목숨 1개 잃는지 (15초 대기) */
const beforeLives = await page.locator('#lives').innerText();
await page.waitForSelector('#next-btn:not([hidden])', { timeout: 20000 });
log('B4 timeout -> lives:', beforeLives, '->', await page.locator('#lives').innerText(), '| feedback:', (await page.locator('#feedback .fb-head').innerText()));
await page.screenshot({ path: `${OUT}/local-07-sudden-timeout.png`, fullPage: false });
await nextQuestion(page);
await page.waitForTimeout(150);

/* 남은 목숨 소진 */
for (let i = 0; i < 2; i++) {
  const alive = await page.locator('#screen-quiz').isVisible();
  if (!alive) break;
  await answerCurrent(page, false);
  await nextQuestion(page);
  await page.waitForTimeout(200);
}
await page.waitForSelector('#screen-result.active', { timeout: 10000 });
await page.waitForTimeout(1200);
log('B5 sudden result:', await page.locator('#r-score').innerText(), await page.locator('#r-score-unit').innerText(), '|', await page.locator('#r-grade').innerText(), '|', await page.locator('#r-sub').innerText());
log('B6 sudden rank:', await page.locator('#rank-title').innerText(), await page.locator('#rank-pos').innerText());
await page.screenshot({ path: `${OUT}/local-08-sudden-result.png`, fullPage: true });

log('errors:', JSON.stringify(page.__errs), '| jsErrors:', JSON.stringify(await page.evaluate(() => window.__thekoErrors)));
log('doc width:', await page.evaluate(() => document.documentElement.scrollWidth));

console.log('\nCHALLENGE_URL=' + chUrl);
await browser.close();
