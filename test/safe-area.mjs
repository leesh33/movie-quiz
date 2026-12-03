/* 더코 — 상단 Safe Area (안드로이드 상태바 겹침) 검사
 *
 *   BASE=http://127.0.0.1:8125 node test/safe-area.mjs
 *   BASE=https://deoco.vercel.app node test/safe-area.mjs      (라이브)
 *
 * 왜: 안드로이드 래퍼(엣지투엣지 WebView) 안에서는 env(safe-area-inset-top) 이 0 으로 나와
 *     헤더(🎬 아이콘·`더코`)가 상태바 밑으로 올라간다. index.html 이 앱 신호나 WebView UA(; wv))를
 *     보고 --app-safe-top(상태바 높이)을 넣고, styles.css 가 그 값을 --pad-top 에 더한다.
 *     iOS 앱·일반 브라우저는 예전과 똑같아야 한다(회귀 없음).
 *
 * 결과는 PASS/FAIL 줄로 출력하고, 하나라도 틀리면 exit 1.
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium } from '/workspace/.local/pw/node_modules/playwright/index.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = (process.env.BASE || 'http://127.0.0.1:8125').replace(/\/$/, '');
const OUT = process.env.OUT || path.join(ROOT, 'verify-shots', 'safe-area');

const UA_ANDROID_WV =
  'Mozilla/5.0 (Linux; Android 15; SM-S911N Build/AP3A.240905.015; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.39 Mobile Safari/537.36';
const UA_ANDROID_CHROME =
  'Mozilla/5.0 (Linux; Android 15; SM-S911N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.39 Mobile Safari/537.36';
const UA_IOS =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

let fails = 0;
const ok = (name, extra = '') => console.log('PASS ' + name + (extra ? ' · ' + extra : ''));
const bad = (name, msg) => { fails += 1; console.log('FAIL ' + name + ' -> ' + msg); };
const check = (name, fn) => {
  try { fn(); ok(name); } catch (e) { bad(name, e && e.message); }
};

/* ── 1. 파일 검사 (배포 전에도 잡힌다) ── */
const css = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

check('CSS — --pad-top 이 앱이 준 상태바 높이를 더한다', () => {
  assert.match(css, /--pad-top:\s*max\(12px,\s*env\(safe-area-inset-top,\s*0px\),\s*calc\(var\(--app-safe-top,\s*0px\)\s*\+\s*12px\)\)/);
});
check('CSS — env(safe-area-inset-top) 는 --pad-top 정의 한 곳에서만 쓴다', () => {
  const decls = css.replace(/\/\*[\s\S]*?\*\//g, '');   // 주석 제외
  const hits = decls.match(/env\(safe-area-inset-top/g) || [];
  assert.equal(hits.length, 1, 'env() 직접 사용 ' + hits.length + '곳');
});
check('HTML — head 에서 안드로이드 앱일 때만 --app-safe-top 을 채운다', () => {
  assert.match(html, /setProperty\('--app-safe-top'/);
  assert.match(html, /bridge\.platform === 'android'/);         // 앱 다리 신호
  assert.ok(html.includes('wv\\)'), 'WebView UA(; wv)) 판별이 없다');
  assert.ok(html.indexOf("setProperty('--app-safe-top'") < html.indexOf('<link rel="stylesheet" href="styles.css"'),
    '스타일시트보다 먼저 실행돼야 첫 화면부터 여백이 잡힌다');
});

/* ── 2. 실제 화면 검사 ── */
fs.mkdirSync(OUT, { recursive: true });

const cases = [
  {
    name: 'android-app-1.0.0', note: '플레이 1.0.0 안드로이드 앱(다리에 insets 없음 → 32px)',
    ua: UA_ANDROID_WV, bridge: { shell: 'ios', platform: 'android', appVersion: '1.0.0' }, expectSafe: true, expectTop: 32,
  },
  {
    name: 'android-app-next', note: '다음 빌드(앱이 실제 상태바 높이 26dp 를 알려 줌)',
    ua: UA_ANDROID_WV, bridge: { shell: 'android', platform: 'android', appVersion: '1.0.1', insets: { top: 26 } }, expectSafe: true, expectTop: 26,
  },
  {
    name: 'android-chrome', note: '안드로이드 크롬(일반 웹) — 그대로',
    ua: UA_ANDROID_CHROME, bridge: null, expectSafe: false, expectTop: 0,
  },
  {
    name: 'ios-safari', note: 'iOS 사파리(iOS 앱 포함) — env() 그대로, 변화 없음',
    ua: UA_IOS, bridge: { shell: 'ios', platform: 'ios', appVersion: '1.0.0', insets: { top: 0 } }, expectSafe: false, expectTop: 0,
  },
];

const browser = await chromium.launch({ args: ['--no-sandbox'] });
const rows = [];

for (const c of cases) {
  const ctx = await browser.newContext({
    viewport: { width: 411, height: 914 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    locale: 'ko-KR', userAgent: c.ua,
  });
  if (c.bridge) await ctx.addInitScript((b) => { try { window.__DEOCO_NATIVE__ = b; } catch (e) {} }, c.bridge);
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });

  await page.goto(BASE + '/index.html', { waitUntil: 'networkidle' });
  await page.waitForTimeout(900);

  const m = await page.evaluate(() => {
    const box = (sel) => { const el = document.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); return { top: +r.top.toFixed(1), bottom: +r.bottom.toFixed(1) }; };
    const home = document.getElementById('screen-home');
    return {
      appSafeTop: getComputedStyle(document.documentElement).getPropertyValue('--app-safe-top').trim(),
      classList: document.documentElement.className,
      padTop: getComputedStyle(document.getElementById('app')).paddingTop,
      brandMark: box('.brand-mark'), brandTitle: box('.brand-text h1'),
      modeCards: document.querySelectorAll('#mode-list .mode').length,
      genreCards: document.querySelectorAll('#genre-list .genre').length,
      docW: document.documentElement.scrollWidth, winW: innerWidth,
      homeScroll: home ? home.scrollHeight - home.clientHeight : null,
      errors: (window.__thekoErrors || []).slice(0, 3),
    };
  });

  await page.screenshot({ path: `${OUT}/${c.name}-top.png`, clip: { x: 0, y: 0, width: 411, height: 240 } });
  await page.screenshot({ path: `${OUT}/${c.name}-full.png` });

  check(`${c.name} — 앱 신호 감지`, () => {
    assert.equal(m.classList.includes('android-webview'), c.expectSafe, 'android-webview 클래스');
    assert.equal(m.appSafeTop, c.expectSafe ? c.expectTop + 'px' : '', '--app-safe-top');
  });
  check(`${c.name} — 상단 여백`, () => {
    // 안드로이드 앱: 상태바(32/26px) 아래 + 12px 호흡 / 그 밖: 예전과 같은 12px
    const want = c.expectSafe ? c.expectTop + 12 : 12;
    assert.equal(m.padTop, want + 'px', '--pad-top');
    assert.ok(m.brandMark.top >= want, '아이콘 top ' + m.brandMark.top + ' < ' + want);
    assert.ok(m.brandMark.top > c.expectTop, '아이콘이 상태바 안에 걸린다: top ' + m.brandMark.top);
  });
  check(`${c.name} — 가로 넘침 없음`, () => assert.equal(m.docW, m.winW, m.docW + ' vs ' + m.winW));
  check(`${c.name} — 콘텐츠·스크립트 정상`, () => {
    assert.ok(m.modeCards >= 4, '모드 카드 ' + m.modeCards);
    assert.ok(m.genreCards >= 4, '장르 카드 ' + m.genreCards);
    assert.deepEqual(m.errors, [], '페이지 오류');
    assert.deepEqual(errs, [], '콘솔 오류');
  });

  rows.push({ case: c.name, note: c.note, ...m });
  console.log('  ' + c.name + ' ' + JSON.stringify({ padTop: m.padTop, brandTop: m.brandMark.top, titleTop: m.brandTitle.top, homeOverflow: m.homeScroll }));
  await ctx.close();
}

await browser.close();
fs.writeFileSync(path.join(OUT, 'measurements.json'), JSON.stringify(rows, null, 1));

if (fails) { console.log(`\nFAIL ${fails}건`); process.exit(1); }
console.log('\nALL_OK');
