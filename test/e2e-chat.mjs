/* 더코 — 대기실 실시간 채팅 e2e (390×844)
 *  · 로비 채팅 영역이 방 코드·참가자 4자리·대결 시작 버튼과 함께 한 화면에 들어오는지
 *  · Enter 전송 / 전송 버튼 / 빈 메시지·공백 차단 / 120자 제한 / XSS 이스케이프
 *  · 본인·상대 메시지 구분(닉네임 표시) · 새 메시지 자동 스크롤
 *  · 방을 나갔다 새 방을 열면 채팅 기록 초기화
 *  · 공유 시트 문구(방 코드 포함)
 *  · 공개 랭킹(theko_leaderboard)에는 아무것도 쓰지 않도록 submit RPC 차단
 */
import { chromium } from '/workspace/reelpin-verify-v2.13/node_modules/playwright/index.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8124';
const OUT = process.env.OUT || 'verify-shots/chat';
const MODE = process.env.MODE || 'local';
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
  } catch (e) {
    log('screenshot skip', name, e.message.split('\n')[0]);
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
      /* 공유 시트는 헤드리스에 없으므로 넘긴 값을 잡아 둔다 */
      try {
        Object.defineProperty(navigator, 'share', {
          configurable: true,
          value: (data) => { window.__shared = data; return Promise.resolve(); }
        });
      } catch (e) {}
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

async function createRoom(page, nick) {
  await page.goto(BASE + '/index.html', { waitUntil: 'networkidle' });
  await page.locator('#go-room').click();
  await page.waitForSelector('#screen-room-entry.active');
  await page.locator('#room-nick').fill(nick);
  await page.locator('#room-create').click();
  await page.waitForSelector('#screen-room.active', { timeout: 15000 });
  return (await page.locator('#lobby-code').innerText()).trim();
}

async function joinByCode(page, code, nick) {
  await page.goto(BASE + '/index.html?room=' + code, { waitUntil: 'networkidle' });
  await page.waitForSelector('#screen-room-entry.active');
  await page.locator('#room-nick').fill(nick);
  await page.locator('#room-join').click();
  await page.waitForSelector('#screen-room.active', { timeout: 15000 });
}

async function chatOnline(page) {
  await page.waitForFunction(() => {
    const input = document.getElementById('lc-input');
    return !!input && !input.disabled;
  }, null, { timeout: 15000 });
}

async function chatMsgs(page) {
  return page.evaluate(() => Array.from(document.querySelectorAll('#lc-list .lc-msg')).map(li => ({
    mine: li.classList.contains('mine'),
    nick: li.querySelector('.lc-nick').textContent.trim(),
    text: li.querySelector('.lc-text').textContent
  })));
}

async function sendChat(page, text, via = 'enter') {
  await page.locator('#lc-input').fill(text);
  if (via === 'enter') await page.locator('#lc-input').press('Enter');
  else await page.locator('#lc-send').click();
}

async function waitChat(page, text) {
  await page.waitForFunction((want) => Array.from(document.querySelectorAll('#lc-list .lc-text'))
    .some(n => n.textContent === want), text, { timeout: 12000 });
}

const browser = await chromium.launch({
  env: { ...process.env, TMPDIR: '/workspace/.chrometmp' },
  args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--disable-accelerated-2d-canvas', '--disable-extensions']
});
const A = await newPage(browser, 'QA호스트');
const B = await newPage(browser, 'QA영화광');

/* ───────── 1. 로비에 채팅 영역이 한 화면에 ───────── */
const code = await createRoom(A, 'QA호스트');
log('방 코드:', code);
await joinByCode(B, code, 'QA영화광');
await Promise.all([A, B].map(p => chatOnline(p)));
await A.waitForFunction(() => document.getElementById('lobby-count').textContent.indexOf('2 / 4') >= 0, null, { timeout: 15000 });
await A.waitForTimeout(400);

const visible = await A.evaluate(() => {
  const box = (id) => {
    const n = document.getElementById(id);
    if (!n) return null;
    const r = n.getBoundingClientRect();
    return { top: Math.round(r.top), bottom: Math.round(r.bottom), w: Math.round(r.width) };
  };
  return {
    code: box('lobby-code'), players: box('lobby-players'), chat: box('lc-list'),
    form: box('lc-form'), start: box('room-start'),
    viewport: { w: window.innerWidth, h: window.innerHeight },
    scrollW: document.documentElement.scrollWidth,
    docH: document.documentElement.scrollHeight
  };
});
log('레이아웃:', JSON.stringify(visible));
check('채팅 영역이 로비(방 코드·참가자·대결 시작)와 함께 표시',
  visible.chat && visible.form && visible.start && visible.code && visible.players,
  `chat ${visible.chat && visible.chat.top}~${visible.chat && visible.chat.bottom}`);
check('대결 시작 버튼이 390×844 화면 안에 들어옴(스크롤 없이)',
  visible.start && visible.start.bottom <= visible.viewport.h,
  `start bottom ${visible.start && visible.start.bottom} / ${visible.viewport.h}`);
check('가로 오버플로 없음(390px)', visible.scrollW <= visible.viewport.w, 'scrollWidth ' + visible.scrollW);
check('빈 상태 안내 표시', (await A.locator('#lc-empty').isVisible()) && /아직 대화가 없어요/.test(await A.locator('#lc-empty').innerText()));
await shot(A, 'lobby-chat-empty', true);

/* ───────── 2. Enter 전송 → 상대 화면에 닉네임과 함께 ───────── */
const hello = '안녕하세요! 영화 퀴즈 좋아해요 🍿';
await sendChat(A, hello, 'enter');
await Promise.all([waitChat(A, hello), waitChat(B, hello)]);
const mineA = (await chatMsgs(A)).slice(-1)[0];
const recvB = (await chatMsgs(B)).slice(-1)[0];
check('Enter로 보낸 내 메시지는 본인 것으로(닉네임 + (나)) 표시',
  mineA.mine === true && mineA.nick === 'QA호스트 (나)' && mineA.text === hello, JSON.stringify(mineA));
check('상대 화면에는 보낸 사람 닉네임과 함께 도착',
  recvB.mine === false && recvB.nick === 'QA호스트' && recvB.text === hello, JSON.stringify(recvB));
check('보낸 뒤 입력창 비워짐', (await A.locator('#lc-input').inputValue()) === '');

/* ───────── 3. 전송 버튼으로 답장 → 호스트 화면 ───────── */
const reply = '저도요! 5초 안에 맞히기 빡세네요 😅';
await sendChat(B, reply, 'button');
await Promise.all([waitChat(A, reply), waitChat(B, reply)]);
const recvA = (await chatMsgs(A)).slice(-1)[0];
const mineB = (await chatMsgs(B)).slice(-1)[0];
check('전송 버튼으로 보낸 답장이 상대에 도착', recvA.text === reply && recvA.mine === false && recvA.nick === 'QA영화광', JSON.stringify(recvA));
check('내 답장은 본인 것으로 표시', mineB.mine === true && mineB.nick === 'QA영화광 (나)', JSON.stringify(mineB));
await shot(A, 'lobby-chat-2people', true);

/* ───────── 4. 빈 메시지·공백 방어 ───────── */
const before = (await chatMsgs(A)).length;
await A.locator('#lc-input').fill('');
await A.locator('#lc-input').press('Enter');
await A.locator('#lc-send').isDisabled().then(d => check('빈 입력에서는 전송 버튼 비활성', d === true));
await A.locator('#lc-input').fill('    ');
await A.locator('#lc-input').press('Enter');
await A.waitForTimeout(500);
check('빈 메시지·공백만은 전송되지 않음', (await chatMsgs(A)).length === before, before + ' → ' + (await chatMsgs(A)).length);

/* ───────── 5. 120자 제한 · 글자 수 안내 ───────── */
await A.locator('#lc-input').fill('가'.repeat(100));
const hint = (await A.locator('#lc-hint').innerText()).trim();
check('80자부터 글자 수 안내(100/120)', hint === '100/120', hint);
const long = '나'.repeat(200);            /* maxlength 우회해도 코드에서 잘라야 한다 */
await sendChat(A, long, 'enter');
await waitChat(B, '나'.repeat(120));
const longMsg = (await chatMsgs(B)).slice(-1)[0];
check('너무 긴 메시지는 120자로 잘려 전송', longMsg.text.length === 120, longMsg.text.length + '자');
check('maxlength 로 입력창 자체도 120자 제한', (await A.locator('#lc-input').getAttribute('maxlength')) === '120');

/* ───────── 6. XSS 이스케이프 ───────── */
const xss = '<img src=x onerror="window.__xss=1"><b>굵게</b>';
await sendChat(A, xss, 'enter');
await waitChat(B, xss);
const xssState = await B.evaluate(() => {
  const nodes = Array.from(document.querySelectorAll('#lc-list .lc-text'));
  const target = nodes.filter(n => n.textContent.indexOf('<img') >= 0).slice(-1)[0];
  return {
    text: target ? target.textContent : '',
    imgs: document.querySelectorAll('#lc-list img').length,
    bolds: document.querySelectorAll('#lc-list b').length,
    flag: !!window.__xss
  };
});
check('XSS 문자열이 글자 그대로 표시(태그 실행 없음)',
  xssState.text === xss && xssState.imgs === 0 && xssState.bolds === 0 && xssState.flag === false,
  JSON.stringify(xssState));
await shot(B, 'lobby-chat-xss', false);

/* ───────── 7. 새 메시지 자동 스크롤 ───────── */
for (let i = 1; i <= 10; i++) {
  await sendChat(B, '스크롤 확인 ' + i, 'enter');
}
await waitChat(A, '스크롤 확인 10');
await A.waitForTimeout(400);
const scroll = await A.evaluate(() => {
  const l = document.getElementById('lc-list');
  return { top: l.scrollTop, h: l.clientHeight, sh: l.scrollHeight };
});
check('새 메시지를 받으면 맨 아래로 자동 스크롤',
  scroll.sh > scroll.h && scroll.top + scroll.h >= scroll.sh - 4, JSON.stringify(scroll));
await shot(A, 'lobby-chat-scroll', true);

/* ───────── 8. 공유 문구·복사(방 코드 포함) ───────── */
const EXPECT_INVITE = (c) => '🍿 [더코] 나랑 영화 명대사 대결할 사람? 최대 4명까지 들어올 수 있어! (방 코드 ' + c + ')';
await A.locator('#room-share').click();
await A.waitForTimeout(400);
const shared = await A.evaluate(() => window.__shared || null);
log('공유 데이터:', JSON.stringify(shared));
check('공유 시트 문구가 확정 문구(방 코드 포함)',
  shared && shared.text === EXPECT_INVITE(code) &&
  shared.url && shared.url.indexOf('?room=' + code) >= 0,
  shared ? shared.text : 'no share');

await A.evaluate(() => {
  window.__copied = '';
  try { navigator.clipboard.writeText = (t) => { window.__copied = t; return Promise.resolve(); }; } catch (e) {}
});
await A.locator('#room-copy').click();
await A.waitForTimeout(400);
const copied = await A.evaluate(() => window.__copied || '');
log('복사된 값:', JSON.stringify(copied));
check('초대 링크 복사도 같은 문구 + 링크를 담음',
  copied === EXPECT_INVITE(code) + '\n' + (shared ? shared.url : ''), copied || 'no copy');

/* ───────── 9. 대결 시작 → 다시 로비로 오면 채팅 유지(같은 방) ───────── */
check('채팅을 해도 대결 시작 버튼은 그대로 활성', !(await A.locator('#room-start').isDisabled()));
if (MODE === 'local') {
  await A.locator('#room-start').click();
  await Promise.all([A, B].map(p => p.waitForSelector('#screen-quiz.active', { timeout: 15000 })));
  await A.locator('#quit').click();          /* 방 대결을 중간에 나가 홈으로 */
  await A.waitForTimeout(800);
  await B.locator('#quit').click();
  await B.waitForTimeout(500);
}

/* ───────── 10. 방을 나간 뒤 새 방을 열면 채팅 초기화 ───────── */
await A.goto(BASE + '/index.html', { waitUntil: 'networkidle' });
const code2 = await createRoom(A, 'QA호스트');
await chatOnline(A);
await A.waitForTimeout(400);
check('새 방을 열면 채팅 기록이 비어 있음',
  (await chatMsgs(A)).length === 0 && !!(await A.locator('#lc-empty').isVisible()),
  'codes ' + code + ' → ' + code2 + ' / ' + (await chatMsgs(A)).length + '개');
await shot(A, 'lobby-chat-new-room', true);

/* ───────── 11. 같은 코드로 나갔다 다시 들어와도 이전 대화는 없음 ───────── */
await joinByCode(B, code2, 'QA영화광');
await Promise.all([A, B].map(p => chatOnline(p)));
await sendChat(B, '다시 들어왔어요', 'enter');
await waitChat(A, '다시 들어왔어요');
await B.locator('#room-leave').click();
await B.waitForTimeout(600);
await joinByCode(B, code2, 'QA영화광');
await chatOnline(B);
await B.waitForTimeout(500);
check('방을 나갔다 다시 들어오면 내 채팅 기록은 초기화',
  (await chatMsgs(B)).length === 0 && !!(await B.locator('#lc-empty').isVisible()), (await chatMsgs(B)).length + '개');
await sendChat(B, '재입장 인사', 'enter');
await waitChat(A, '재입장 인사');
check('재입장한 사람의 새 메시지는 정상 수신', (await chatMsgs(A)).slice(-1)[0].text === '재입장 인사');
await shot(A, 'lobby-chat-rejoin', true);

const errors = [A, B].map((p, i) => p.__nick + ':' + JSON.stringify(p.__errs));
log('JS 오류:', errors.join(' | '));
check('콘솔·페이지 오류 없음', [A, B].every(p => p.__errs.length === 0));

const failed = results.filter(r => !r.ok);
log('결과:', (results.length - failed.length) + '/' + results.length + ' 통과');
await browser.close();
if (failed.length) { console.log('실패 항목:', failed.map(f => f.name).join(' / ')); process.exit(1); }
