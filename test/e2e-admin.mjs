import { chromium } from '/workspace/reelpin-verify-v2.13/node_modules/playwright/index.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8123';
const OUT = process.env.OUT || 'verify-shots';
const KEY = process.env.ADMIN_KEY || 'V8XFLFHD';

const browser = await chromium.launch({ args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
// QA 실행은 공개 랭킹판에 쓰지 않는다 (theko_lb_submit 응답만 대체)
await ctx.route('**/rpc/theko_lb_submit', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ saved: true, rank: 1, best: { nickname: 'QA', score: 80 } }) }));
const page = await ctx.newPage();
const errs = [];
page.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
page.on('pageerror', e => errs.push('pageerror: ' + e.message));

await page.goto(BASE + '/admin.html', { waitUntil: 'networkidle' });
await page.waitForTimeout(800);
console.log('A0 게이트:', await page.locator('#adminGate').isVisible(), '| 안내:', (await page.locator('.gate-lead').innerText()));

/* 틀린 키 */
await page.locator('#gateKey').fill('WRONGKEY');
await page.locator('.gate-form .gate-btn').click();
await page.waitForTimeout(1800);
console.log('A1 틀린 키 안내:', (await page.locator('.gate-lead').innerText()), '/', await page.locator('.gate-error').innerText().catch(() => ''));
await page.screenshot({ path: `${OUT}/local-21-admin-locked.png`, fullPage: true });

/* 맞는 키 */
await page.locator('#gateKey').fill(KEY);
await page.locator('.gate-form .gate-btn').click();
await page.waitForSelector('#adminStats:not([hidden])', { timeout: 15000 });
await page.waitForTimeout(900);
console.log('A2 오늘/전체:', await page.locator('#kpiToday').innerText(), '/', await page.locator('#kpiTotal').innerText());
console.log('A3 부제:', await page.locator('#adminSub').innerText());
console.log('A4 막대 수:', await page.locator('#visitChart .bar-col').count());
console.log('A5 랭킹 블록:', await page.locator('#boardList .board-row').count(), '|', await page.locator('#boardChallenges').innerText());
await page.screenshot({ path: `${OUT}/local-22-admin.png`, fullPage: true });

await page.locator('.range-btn[data-days="30"]').click();
await page.waitForTimeout(1200);
console.log('A6 30일 막대 수:', await page.locator('#visitChart .bar-col').count());
console.log('errors:', JSON.stringify(errs));
await browser.close();
