/* 더코 — 문제 은행 전수 검사 (의존성 없음)
 * 실행: node test/verify-data.mjs
 * 검사 항목: 총 문제 수, 장르/유형 분포, 중복 ID, 중복 영화, 보기 4개·정답 포함,
 *            필수 메타(영화·연도·감독·출연·해설·대사/이미지) 누락, 한자 혼입, 장면 이미지 파일 존재,
 *            모든 모드·장르에서 10문제(100점 만점) 성립 여부
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const dataPath = path.join(root, 'data/questions.js');

globalThis.window = {};
new Function('window', fs.readFileSync(dataPath, 'utf8'))(globalThis.window);
const DATA = globalThis.window.THEKO_DATA;
const list = DATA.questions;

const errors = [];
const warnings = [];
const ids = new Set();
const films = new Map();
const GENRES = ['crime', 'comedy', 'romance', 'action', 'drama'];
const stats = {};
const HANJA = /[\u4e00-\u9fff\u3400-\u4dbf]/;

list.forEach((q, i) => {
  const tag = `#${i + 1} ${q.id || '(id 없음)'}`;
  if (!q.id) errors.push(`${tag}: id 누락`);
  else if (ids.has(q.id)) errors.push(`${tag}: id 중복`);
  ids.add(q.id);

  if (!GENRES.includes(q.genre)) errors.push(`${tag}: 알 수 없는 장르 ${q.genre}`);
  if (!['quote', 'scene'].includes(q.type)) errors.push(`${tag}: 알 수 없는 유형 ${q.type}`);

  ['film', 'director', 'cast', 'explanation'].forEach((k) => {
    if (!q[k] || !String(q[k]).trim()) errors.push(`${tag}: ${k} 비어 있음`);
  });
  if (!Number.isInteger(q.year) || q.year < 1900 || q.year > 2030) errors.push(`${tag}: 개봉연도 이상(${q.year})`);

  if (!Array.isArray(q.options) || q.options.length !== 4) errors.push(`${tag}: 보기가 4개가 아님`);
  else {
    if (new Set(q.options).size !== 4) errors.push(`${tag}: 보기 중복`);
    if (q.options.some((o) => !o || !String(o).trim())) errors.push(`${tag}: 빈 보기`);
    const correct = q.type === 'quote' ? q.film : q.answer;
    if (q.options.indexOf(correct) < 0) errors.push(`${tag}: 정답이 보기에 없음`);
    if (q.options.indexOf(correct) > 3) errors.push(`${tag}: 정답 인덱스 범위 초과`);
  }

  if (q.type === 'quote') {
    if (!q.quote || !q.quote.trim()) errors.push(`${tag}: 대사 비어 있음`);
    if (q.quote.length > 160) warnings.push(`${tag}: 대사 ${q.quote.length}자 (길다)`);
  } else {
    if (!q.answer || !q.answer.trim()) errors.push(`${tag}: 정답 대사 비어 있음`);
    if (!q.image) errors.push(`${tag}: 이미지 경로 없음`);
    else if (!fs.existsSync(path.join(root, q.image))) errors.push(`${tag}: 이미지 파일 없음 ${q.image}`);
    else if (fs.statSync(path.join(root, q.image)).size < 5000) errors.push(`${tag}: 이미지 용량 이상 ${q.image}`);
  }

  if (HANJA.test(JSON.stringify(q))) warnings.push(`${tag}: 한자 포함`);
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(JSON.stringify(q))) errors.push(`${tag}: 제어문자 포함`);

  stats[q.genre] = stats[q.genre] || { quote: 0, scene: 0 };
  stats[q.genre][q.type]++;
  films.set(q.film, (films.get(q.film) || 0) + 1);
});

if (list.length !== 300) errors.push(`총 문제 수 ${list.length} (300이어야 함)`);
GENRES.forEach((g) => {
  const s = stats[g];
  if (!s) errors.push(`${g}: 문제 없음`);
  else {
    if (s.quote + s.scene !== 60) errors.push(`${g}: ${s.quote + s.scene}문제 (60이어야 함)`);
    if (s.quote !== 50) errors.push(`${g}: 명대사 ${s.quote} (50이어야 함)`);
    if (s.scene !== 10) errors.push(`${g}: 명장면 ${s.scene} (10이어야 함)`);
  }
});

// 모든 모드 × 장르에서 라운드가 10문제(=100점 만점)인지 확인 (app.js roundSize와 같은 규칙)
const ROUND = 10;
['all', ...GENRES].forEach((g) => {
  ['quote', 'scene', 'mix'].forEach((mode) => {
    const inGenre = list.filter((q) => (g === 'all' || q.genre === g) && (mode === 'mix' || q.type === mode));
    const size = Math.min(ROUND, inGenre.length);
    if (size !== ROUND) errors.push(`${g}/${mode}: ${size}문제 (10문제여야 함)`);
  });
});

const quotes = list.filter((q) => q.type === 'quote');
const dupLines = new Map();
list.forEach((q) => {
  const key = (q.type === 'quote' ? q.quote : q.answer).trim();
  dupLines.set(key, (dupLines.get(key) || 0) + 1);
});
[...dupLines].filter(([, n]) => n > 1).forEach(([line, n]) => errors.push(`대사 중복 ${n}회: ${line.slice(0, 30)}`));

const longFilms = [...films].filter(([, n]) => n > 3);

console.log('총 문제', list.length, '· 장르', JSON.stringify(stats));
console.log('영화', films.size, '편 · 명대사', quotes.length, '· 명장면', list.length - quotes.length);
if (longFilms.length) console.log('한 영화에 4문제 이상:', longFilms.map(([f, n]) => `${f}(${n})`).join(', '));
warnings.forEach((w) => console.log(' WARN', w));
errors.forEach((e) => console.log(' ERROR', e));
console.log(errors.length ? `\n실패: 오류 ${errors.length}건` : '\n통과: 오류 0건');
process.exit(errors.length ? 1 : 0);
