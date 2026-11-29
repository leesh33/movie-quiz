// 홈 상태별 스크린샷: 모드 전환(서든데스·명장면·혼합) + 장르 진입/복귀
import { chromium } from '/workspace/.local/pw/node_modules/playwright/index.mjs';
import { mkdirSync } from 'node:fs';

const URL = process.argv[2] || 'http://127.0.0.1:4195/';
const OUT = 'verify-shots/home-compact';
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
const ctx = await browser.newContext({
  viewport: { width: 390, height: 700 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
});
const page = await ctx.newPage();
const errs = [];
page.on('pageerror', e => errs.push(String(e)));
page.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
await page.goto(URL, { waitUntil: 'networkidle' });
await page.waitForTimeout(500);

// 서든데스 선택
await page.locator('#mode-list .mode').nth(3).click();
await page.waitForTimeout(300);
await page.screenshot({ path: `${OUT}/state-sudden-390x700.png` });
console.log('sudden mode:', (await page.locator('#mode-desc').innerText()), '| pool:', await page.locator('#pool-count').innerText(), '| CTA sub:', await page.locator('.genre-all .g-sub').innerText());

// 명장면 선택
await page.locator('#mode-list .mode').nth(1).click();
await page.waitForTimeout(300);
await page.screenshot({ path: `${OUT}/state-scene-390x700.png` });
console.log('scene mode:', (await page.locator('#mode-desc').innerText()), '| pool:', await page.locator('#pool-count').innerText());

// 범죄 장르 진입 (퀴즈 화면)
await page.locator('#genre-list .genre').nth(1).click();
await page.waitForTimeout(800);
await page.screenshot({ path: `${OUT}/state-quiz-390x700.png` });
console.log('quiz visible:', await page.locator('#screen-quiz').isVisible(), '| q:', await page.locator('#q-index').innerText());

// 홈 복귀 (그만하기 → 확인 팝업이 있으면 처리)
const quit = page.locator('#quit');
await quit.click();
await page.waitForTimeout(500);
const modalVisible = await page.locator('#quit-confirm, .confirm, #confirm-quit').first().isVisible().catch(() => false);
if (modalVisible) {
  console.log('quit modal shown');
  const yes = page.locator('#quit-yes, #confirm-ok').first();
  if (await yes.isVisible().catch(() => false)) await yes.click();
}
await page.waitForTimeout(500);
await page.screenshot({ path: `${OUT}/state-back-home-390x700.png` });
console.log('home visible:', await page.locator('#screen-home').isVisible());
console.log('errors:', errs);
await browser.close();
