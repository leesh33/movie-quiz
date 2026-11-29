/* 더코 — 실시간 방 대결 2~4인 e2e (390×844)
 *  · 2/3명에서 바로 시작 가능한지
 *  · 4명 전원 입장 → 10문제 완주 → 1~4위 순위표
 *  · 5번째 입장 차단
 *  · 대결 중 이탈해도 남은 인원이 끝까지 진행
 *  · 공개 랭킹(theko_leaderboard)에는 아무것도 쓰지 않도록 submit RPC 차단
 */
import { chromium } from '/workspace/reelpin-verify-v2.13/node_modules/playwright/index.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8124';
const OUT = process.env.OUT || 'verify-shots/room4';
const MODE = process.env.MODE || 'local';   // local | live
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

const log = (...a) => console.log(...a);
const results = [];
function check(name, ok, extra) {
  results.push({ name, ok: !!ok, extra });
  log((ok ? 'PASS' : 'FAIL') + ' ' + name + (extra ? ' — ' + extra : ''));
}

async function shot(page, name, fullPage = true) {
  try {
    await page.screenshot({ path: `${OUT}/${name}.png`, fullPage, timeout: 9000, animations: 'disabled' });
    return true;
  } catch (e) {
    log('screenshot skip', name, e.message.split('\n')[0]);
    return false;
  }
}

let CTX = null;
async function newPage(browser, nick) {
  if (!CTX) {
    CTX = await browser.newContext({
      viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, userAgent: IPHONE_UA
    });
    await CTX.route('**/rpc/theko_lb_submit', r => r.abort());
    await CTX.addInitScript(() => {
      try { if (!localStorage.getItem('theko.visitor.v1')) localStorage.setItem('theko.visitor.v1', 'qa' + Math.random().toString(36).slice(2, 12)); } catch (e) {}
    });
  }
  const page = await CTX.newPage();
  page.__nick = nick;
  page.__errs = [];
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|ERR_FAILED/.test(m.text())) page.__errs.push('console: ' + m.text()); });
  page.on('pageerror', e => page.__errs.push('pageerror: ' + e.message));
  page.on('crash', () => page.__errs.push('CRASH'));
  await page.addInitScript((n) => { try { localStorage.setItem('theko.nick.v1', n); } catch (e) {} }, nick);
  return page;
}

async function joinByCode(page, code, nick) {
  await page.goto(BASE + '/index.html?room=' + code, { waitUntil: 'networkidle' });
  await page.waitForSelector('#screen-room-entry.active');
  await page.locator('#room-nick').fill(nick);
  await page.locator('#room-join').click();
  await page.waitForSelector('#screen-room.active', { timeout: 15000 });
}

async function createRoom(page, nick) {
  await page.goto(BASE + '/index.html', { waitUntil: 'networkidle' });
  await page.locator('#go-room').click();
  await page.waitForSelector('#screen-room-entry.active');
  await page.locator('#room-nick').fill(nick);
  await page.locator('#room-create').click();
  await page.waitForSelector('#screen-room.active', { timeout: 15000 });
  return (await page.locator('#lobby-code').innerText()).trim();
}

async function lobbyCount(page) { return (await page.locator('#lobby-count').innerText()).trim(); }
async function startEnabled(page) { return !(await page.locator('#room-start').isDisabled()); }

async function currentQuestion(page) {
  return page.evaluate(() => {
    const type = document.getElementById('q-type').textContent || '';
    const isQuote = type.indexOf('명대사') >= 0;
    const mediaText = (document.getElementById('q-media').innerText || '').trim();
    const img = document.querySelector('#q-media img');
    const src = img ? img.getAttribute('src') : '';
    const opts = Array.from(document.querySelectorAll('#options .option')).map(b => b.querySelector('.opt-text').textContent.trim());
    const list = window.THEKO_DATA.questions;
    const q = isQuote ? list.find(x => x.quote === mediaText) : list.find(x => src && x.image && src.endsWith(x.image));
    const right = q ? (q.type === 'quote' ? q.film : q.answer) : null;
    return { id: q ? q.id : null, index: right ? opts.indexOf(right) : -1, index_text: document.getElementById('q-index').textContent.trim() };
  });
}

async function pick(page, correct) {
  const q = await currentQuestion(page);
  const idx = correct ? (q.index >= 0 ? q.index : 0) : (q.index === 0 ? 1 : 0);
  await page.locator('#options .option').nth(idx).click();
  return q;
}

async function waitQuestion(page, n) {
  await page.waitForFunction((want) => {
    const node = document.getElementById('q-index');
    if (!node) return false;
    return (node.textContent || '').trim().indexOf(want + ' / ') === 0;
  }, n, { timeout: 15000 });
}

async function boardScores(page) {
  return page.evaluate(() => Array.from(document.querySelectorAll('#vs-players .vs-player')).map(c => ({
    name: c.querySelector('.vp-name').textContent.trim(),
    score: c.querySelector('.vp-score').textContent.trim(),
    state: c.querySelector('.vp-state').textContent.trim()
  })));
}

const browser = await chromium.launch({
  env: { ...process.env, TMPDIR: '/workspace/.chrometmp' },
  args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--disable-accelerated-2d-canvas', '--disable-extensions']
});
const A = await newPage(browser, 'QA호스트');
const B = await newPage(browser, 'QA영화광');
const C = await newPage(browser, 'QA팝콘');
const D = await newPage(browser, 'QA시네필');

/* ───────── 1. 2명만 모여도 시작 버튼이 열리는지 ───────── */
const warm = await createRoom(A, 'QA호스트');
await joinByCode(B, warm, 'QA영화광');
await A.waitForFunction(() => document.getElementById('lobby-count').textContent.indexOf('2 / 4') >= 0, null, { timeout: 15000 });
await A.waitForTimeout(600);
check('2명에서 대결 시작 버튼 활성', await startEnabled(A), (await lobbyCount(A)) + ' | ' + (await A.locator('#lobby-status').innerText()));
await shot(A, 'lobby-2-startable', true);

/* ───────── 1-1. 제한시간 5초 — 아무도 답하지 않으면 5초 뒤 해설 팝업, 5초 자동 넘김 ───────── */
await A.locator('#room-start').click();
await Promise.all([A, B].map(p => p.waitForSelector('#screen-quiz.active', { timeout: 15000 })));
await Promise.all([A, B].map(p => waitQuestion(p, 1)));
await A.waitForTimeout(300);
const timerA = (await A.locator('#vs-timer').innerText()).trim();
const timerB = (await B.locator('#vs-timer').innerText()).trim();
check('방 대결 제한시간이 5초로 표시', /^⏱\s*5$/.test(timerA) && /^⏱\s*5$/.test(timerB), 'A="' + timerA + '" B="' + timerB + '"');
await shot(A, 'room-5s-timer', false);
const tQ = Date.now();
await Promise.all([A, B].map(p => p.waitForSelector('#reveal:not([hidden])', { timeout: 12000 })));
const tReveal = Date.now();
const revealAfter = tReveal - tQ;
const headA = (await A.locator('#rv-head').innerText()).trim();
check('미제출 상태로 5초 경과 → 시간 초과 해설 팝업', /시간 초과/.test(headA) && revealAfter >= 3800 && revealAfter <= 8000, headA + ' · 약 ' + (Math.round(revealAfter / 100) / 10) + '초 뒤');
const chipsA = (await A.locator('#rv-extra').innerText().catch(() => '')).replace(/\n/g, ' ');
check('미제출 참가자가 해설에 ❌로 표시', /❌/.test(chipsA), chipsA);
check('해설 팝업 자동 넘김 카운트다운 표시', /초 후 자동 넘김/.test(await A.locator('#rv-auto').innerText()));
await shot(A, 'room-5s-timeout', false);
await Promise.all([A, B].map(p => waitQuestion(p, 2)));
const tNext = Date.now();
const autoAfter = tNext - tReveal;
check('해설 팝업이 약 5초 뒤 자동으로 다음 문제로', autoAfter >= 4200 && autoAfter <= 8000, '약 ' + (Math.round(autoAfter / 100) / 10) + '초');
await shot(A, 'room-5s-next', false);

await A.locator('#quit').click();
await A.waitForTimeout(600);
await B.goto(BASE + '/index.html', { waitUntil: 'networkidle' });

/* ───────── 2. 4명 입장 · 정원 초과 차단 ───────── */
const code = await createRoom(A, 'QA호스트');
log('방 코드:', code);
await joinByCode(B, code, 'QA영화광');
await joinByCode(C, code, 'QA팝콘');
await A.waitForFunction(() => document.getElementById('lobby-count').textContent.indexOf('3 / 4') >= 0, null, { timeout: 15000 });
await A.waitForTimeout(500);
check('3명에서 대결 시작 버튼 활성 (정원 미달 시작)', await startEnabled(A), await lobbyCount(A));
await shot(A, 'lobby-3-startable', true);

await joinByCode(D, code, 'QA시네필');
await A.waitForFunction(() => document.getElementById('lobby-count').textContent.indexOf('4 / 4') >= 0, null, { timeout: 15000 });
await A.waitForTimeout(700);
const lobbyText = (await A.locator('#lobby-players').innerText()).replace(/\n/g, ' | ');
check('로비 4자리 표시(방장·참가자·연결)', (await A.locator('#lobby-players .lobby-player').count()) === 4 && lobbyText.indexOf('방장') >= 0, lobbyText);
await shot(A, 'lobby-4players', true);

const E = await newPage(browser, 'QA다섯번째');
await E.goto(BASE + '/index.html?room=' + code, { waitUntil: 'networkidle' });
await E.waitForSelector('#screen-room-entry.active');
await E.locator('#room-nick').fill('QA다섯번째');
await E.locator('#room-join').click();
await E.waitForTimeout(2500);
const blockedNote = await E.locator('#room-entry-note').innerText().catch(() => '');
check('5번째 입장 차단 + 정원 초과 안내', (await E.locator('#screen-room-entry.active').count()) === 1 && /정원이 다 찼/.test(blockedNote), blockedNote.slice(0, 60));
await shot(E, 'lobby-5th-blocked', true);
const eErrs = JSON.stringify(E.__errs);
await E.close();
await A.waitForTimeout(800);
check('차단 뒤에도 방은 4명 유지', (await lobbyCount(A)) === '4 / 4명', await lobbyCount(A));

/* ───────── 3. 4명 대결 완주 ───────── */
const players = [
  { page: A, nick: 'QA호스트', correct: 8 },
  { page: B, nick: 'QA영화광', correct: 6 },
  { page: C, nick: 'QA팝콘', correct: 4 },
  { page: D, nick: 'QA시네필', correct: 2 }
];
const pages = players.map(p => p.page);

await A.locator('#room-start').click();
await Promise.all(pages.map(p => p.waitForSelector('#screen-quiz.active', { timeout: 15000 })));
await Promise.all(pages.map(p => waitQuestion(p, 1)));
const firstIds = await Promise.all(pages.map(p => currentQuestion(p)));
check('4명 동시 출제 — 같은 문제', firstIds.every(q => q.id === firstIds[0].id), firstIds.map(q => q.id).join(','));
const heads = await Promise.all(pages.map(p => p.locator('#vs-bar').innerText()));
check('진행 HUD 4명 표시', heads.every(t => /4명 · 1\/10문제/.test(t)), heads[0].replace(/\n/g, ' '));
await A.waitForTimeout(500);
await shot(A, 'quiz-4players', false);

let syncedOk = true;
let scoreOk = true;
for (let i = 0; i < 10; i++) {
  await Promise.all(pages.map(p => waitQuestion(p, i + 1)));
  const qs = await Promise.all(pages.map(p => currentQuestion(p)));
  if (!qs.every(q => q.id === qs[0].id)) syncedOk = false;

  for (const pl of players) await pick(pl.page, i < pl.correct);

  await Promise.all(pages.map(p => p.waitForSelector('#reveal:not([hidden])', { timeout: 9000 })));
  const boards = await Promise.all(pages.map(p => boardScores(p)));
  const firstBoard = JSON.stringify(boards[0]);
  if (!boards.every(b => JSON.stringify(b) === firstBoard)) {
    scoreOk = false;
    log('  점수판 불일치 Q' + (i + 1), JSON.stringify(boards));
  }
  if (i === 0) {
    log('1문제 점수판(A):', JSON.stringify(boards[0]));
    await shot(A, 'quiz-reveal-sync', false);
    const chips = await A.locator('#rv-extra').innerText().catch(() => '');
    check('해설 팝업에 4명 정답 현황', /QA영화광|QA팝콘|QA시네필/.test(chips), chips.replace(/\n/g, ' '));
    check('해설 팝업은 5초 자동 넘김(개별 넘김 버튼 없음)', (await A.locator('#rv-next-label').innerText()).indexOf('5초') >= 0);
  }
  await Promise.all(pages.map(p => p.locator('#reveal').waitFor({ state: 'hidden', timeout: 12000 })));
}
check('10문제 내내 4명이 같은 문제·같은 순서', syncedOk);
check('매 문제 점수·정답 현황이 4명 화면에서 동일', scoreOk);

await Promise.all(pages.map(p => p.waitForSelector('#screen-room-result.active', { timeout: 15000 })));
await A.waitForTimeout(1200);
const board = await A.locator('#rm-board .rm-row').allInnerTexts();
log('결과 순위표(A):', JSON.stringify(board));
check('1~4위 순위표 4행', board.length === 4, board.map(t => t.replace(/\n/g, ' ')).join(' / '));
check('1위는 8문제 정답한 QA호스트', /QA호스트/.test(board[0]) && /80/.test(board[0]), board[0].replace(/\n/g, ' '));
const guestBoard = await D.locator('#rm-board .rm-row').allInnerTexts();
const norm = (arr) => JSON.stringify(arr.map(t => t.replace(/\(나\)/g, '').replace(/\s+/g, '')));
check('게스트 화면도 같은 순위표', norm(guestBoard) === norm(board), guestBoard.map(t => t.replace(/\n/g, ' ')).join(' / '));
await shot(A, 'result-1to4', true);
await shot(D, 'result-1to4-guest', true);

/* ───────── 4. 3명으로 다시 시작 · 중간 이탈해도 끝까지 ───────── */
if (MODE === 'local') {
  await A.locator('#rm-again').click();
  await Promise.all(pages.map(p => p.waitForSelector('#screen-room.active', { timeout: 10000 })));
  await D.locator('#room-leave').click();
  await D.waitForTimeout(500);
  await A.waitForFunction(() => document.getElementById('lobby-count').textContent.indexOf('3 / 4') >= 0, null, { timeout: 15000 });
  await A.waitForTimeout(500);
  check('4명 미만(3명)에서 다시 시작 가능', await startEnabled(A), await lobbyCount(A));
  await shot(A, 'lobby-3-again', true);

  await A.locator('#room-start').click();
  await Promise.all([A, B, C].map(p => p.waitForSelector('#screen-quiz.active', { timeout: 15000 })));
  await Promise.all([A, B, C].map(p => waitQuestion(p, 1)));
  await pick(A, true); await pick(B, true);
  /* C 는 답하지 않고 방을 나간다 — 남은 2명이 계속 진행해야 한다 */
  await C.locator('#quit').click();
  await C.waitForTimeout(800);
  await A.waitForTimeout(400);
  const liveBoard = await boardScores(A);
  check('이탈자는 점수판에서 나감 표시', liveBoard.some(x => x.state === '🚪'), JSON.stringify(liveBoard));
  await Promise.all([A, B].map(p => p.waitForSelector('#reveal:not([hidden])', { timeout: 12000 })));
  await shot(A, 'quiz-after-leave', false);
  await Promise.all([A, B].map(p => p.locator('#reveal').waitFor({ state: 'hidden', timeout: 12000 })));

  for (let i = 1; i < 10; i++) {
    await Promise.all([A, B].map(p => waitQuestion(p, i + 1)));
    await pick(A, i < 5); await pick(B, i < 3);
    await Promise.all([A, B].map(p => p.waitForSelector('#reveal:not([hidden])', { timeout: 9000 })));
    await Promise.all([A, B].map(p => p.locator('#reveal').waitFor({ state: 'hidden', timeout: 12000 })));
  }
  await Promise.all([A, B].map(p => p.waitForSelector('#screen-room-result.active', { timeout: 15000 })));
  await A.waitForTimeout(1000);
  const board2 = await A.locator('#rm-board .rm-row').allInnerTexts();
  log('이탈 포함 결과:', JSON.stringify(board2));
  check('이탈 후에도 남은 인원이 10문제 완주', /QA호스트 \(나\)[\s\S]*5\/10/.test(board2.join(' ')) && /QA영화광[\s\S]*3\/10/.test(board2.join(' ')), board2.map(t => t.replace(/\n/g, ' ')).join(' / '));
  check('결과표에 나간 사람 표시', /나감/.test(board2.join(' ')), board2.map(t => t.replace(/\n/g, ' ')).join(' / '));
  await shot(A, 'result-with-leaver', true);

  /* ───────── 5. 남은 2명으로 한 판 더 (2인 완주) ───────── */
  await A.locator('#rm-again').click();
  await Promise.all([A, B].map(p => p.waitForSelector('#screen-room.active', { timeout: 10000 })));
  await A.waitForTimeout(600);
  check('2명에서도 대결 시작 버튼 활성', await startEnabled(A), await lobbyCount(A));
  await A.locator('#room-start').click();
  await Promise.all([A, B].map(p => p.waitForSelector('#screen-quiz.active', { timeout: 15000 })));
  for (let i = 0; i < 10; i++) {
    await Promise.all([A, B].map(p => waitQuestion(p, i + 1)));
    await pick(A, i < 6); await pick(B, i < 4);
    await Promise.all([A, B].map(p => p.waitForSelector('#reveal:not([hidden])', { timeout: 9000 })));
    await Promise.all([A, B].map(p => p.locator('#reveal').waitFor({ state: 'hidden', timeout: 12000 })));
  }
  await Promise.all([A, B].map(p => p.waitForSelector('#screen-room-result.active', { timeout: 15000 })));
  await A.waitForTimeout(800);
  const board3 = await A.locator('#rm-board .rm-row').allInnerTexts();
  log('2인 결과:', JSON.stringify(board3));
  check('2인 대결도 10문제 완주 · 순위표', board3.length === 2 && /6\/10/.test(board3.join(' ')), board3.map(t => t.replace(/\n/g, ' ')).join(' / '));
  await shot(A, 'result-2players', true);
}

const errors = [A, B, C, D].map((p, i) => players[i].nick + ':' + JSON.stringify(p.__errs));
log('JS 오류:', errors.join(' | '), '| 5번째 참가자:', eErrs);
check('콘솔·페이지 오류 없음', [A, B, C, D].every(p => p.__errs.length === 0));

const failed = results.filter(r => !r.ok);
log('결과:', (results.length - failed.length) + '/' + results.length + ' 통과');
await browser.close();
if (failed.length) { console.log('실패 항목:', failed.map(f => f.name).join(' / ')); process.exit(1); }
