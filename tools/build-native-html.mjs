#!/usr/bin/env node
/**
 * build-native-html.mjs — iOS 앱(Expo WebView 래퍼)에 넣을 **한 파일짜리 index.html** 을 만든다.
 *
 *   node tools/build-native-html.mjs ../deoco-app/src/generated/html.js
 *
 * 왜 한 파일인가
 *   · 앱은 이 HTML 을 `loadHTMLString:baseURL:` 로 띄운다. baseURL 을 라이브 주소로 주면
 *     페이지의 오리진이 https 가 되어 localStorage(닉네임·최고 기록)가 정상 동작한다.
 *   · 그래서 CSS·JS·명장면 그림을 전부 안에 넣어 **오프라인에서도 그대로 실행**되게 한다.
 *     (네트워크는 랭킹·도전장·실시간 대결에만 쓰이고, 없으면 혼자 풀기는 그대로 된다)
 *   · 명장면 그림은 화면에 보이는 크기(폭 560px)로 줄여 넣어 앱 번들이 가벼워지게 한다.
 *
 * 빌드 산출물은 `export default "<html...>"` 인 JS 모듈이다(Metro 가 그대로 번들에 넣는다).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = process.argv[2] || path.join(ROOT, '..', 'deoco-app', 'src', 'generated', 'html.js');

const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

if (!fs.existsSync(path.join(ROOT, 'index.html'))) {
  console.error('index.html 이 없습니다 — movie-quiz-web 폴더에서 실행하세요');
  process.exit(1);
}

/* ① 명장면 그림 — 폭 560px JPEG 로 줄여 data URI 로 (원본은 건드리지 않는다) */
const SCENE_DIR = path.join(ROOT, 'assets', 'scenes');
const TMP = path.join(ROOT, '.build', 'scenes-native');
fs.mkdirSync(TMP, { recursive: true });

function sceneDataUri(file) {
  const src = path.join(SCENE_DIR, file);
  const dst = path.join(TMP, file);
  if (!fs.existsSync(src)) throw new Error('명장면 그림이 없습니다: ' + file);
  if (!fs.existsSync(dst) || fs.statSync(dst).mtimeMs < fs.statSync(src).mtimeMs) {
    // 파이썬 PIL 로 축소 (ImageMagick 이 없는 환경에서도 된다)
    execFileSync('python3', ['-c', `
import sys
from PIL import Image
img = Image.open(sys.argv[1]).convert('RGB')
w, h = img.size
maxw = 560
if w > maxw:
    img = img.resize((maxw, round(h * maxw / w)), Image.LANCZOS)
img.save(sys.argv[2], 'JPEG', quality=74, optimize=True, progressive=True)
`, src, dst]);
  }
  return 'data:image/jpeg;base64,' + fs.readFileSync(dst).toString('base64');
}

/* ② CSS */
let css = read('styles.css');

/* ③ 스크립트 — data/questions.js · js/net.js · app.js 순서 그대로 */
const SCRIPTS = ['data/questions.js', 'js/net.js', 'app.js'];
const inlined = SCRIPTS.map((f) => ({ file: f, js: read(f) }));

/* ④ 명장면 그림 경로를 data URI 로 바꾼다 (questions.js 안의 "assets/scenes/x.jpg") */
let sceneCount = 0;
for (const s of inlined) {
  s.js = s.js.replace(/assets\/scenes\/([A-Za-z0-9._-]+\.jpg)/g, (_, file) => {
    sceneCount += 1;
    return sceneDataUri(file);
  });
}

/* ⑤ HTML 조립 */
let html = read('index.html');
html = html.replace(/\s*<link rel="icon"[^>]*>/g, '');
html = html.replace(/\s*<link rel="apple-touch-icon"[^>]*>/g, '');
html = html.replace(/<link rel="stylesheet" href="styles\.css" \/>/, () => `<style>\n${css}\n</style>`);

html = html.replace(/<script src="([^"]+)"><\/script>/g, (_, src) => {
  const hit = inlined.find((s) => s.file === src);
  if (!hit) throw new Error('인라인할 스크립트를 찾지 못했습니다: ' + src);
  const js = hit.js.replace(/<\/script/gi, '<\\/script');
  return `<script>/* ${src} */\n${js}\n</script>`;
});

if (/<script\s+src=/.test(html)) {
  console.error('인라인되지 않은 <script src> 가 남아 있습니다');
  process.exit(1);
}
if (/assets\/scenes\//.test(html)) {
  console.error('치환되지 않은 명장면 그림 경로가 남아 있습니다');
  process.exit(1);
}

/* ⑥ JS 모듈로 저장 */
fs.mkdirSync(path.dirname(out), { recursive: true });
const banner = `/* 자동 생성 — movie-quiz-web/tools/build-native-html.mjs 가 만든다. 직접 고치지 말 것. */
/* 원본: movie-quiz-web (index.html + styles.css + data/questions.js + js/net.js + app.js) · 명장면 그림 ${sceneCount}장 인라인 */
`;
fs.writeFileSync(out, banner + 'export default ' + JSON.stringify(html) + ';\n');

const kb = (n) => (n / 1024).toFixed(0) + 'KB';
console.log('생성:', out);
console.log('HTML', kb(Buffer.byteLength(html)), '· 스크립트', inlined.length, '개 · 명장면 그림', sceneCount, '장 인라인');
