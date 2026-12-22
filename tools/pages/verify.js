// GitHub Pages の配信物（build.js の出力）を検査する。問題があれば一覧を出して終了コード 1。
// 使い方：node tools/pages/verify.js <配信物のディレクトリ>
// 確かめること：
//  1. ファイルの一覧が manifest.js と完全に一致する（必要なファイルの欠落も、一覧にないファイルの混入もない）
//  2. 一覧にも配信物にも、開発・試験・制作用のファイルがない（tests/・docs/・package.json・ロックファイル・ZIP・CSV・ログなど）
//  3. 各ファイルがリポジトリの同じファイルとバイト単位で同じ（固定キットを含め、コピーの途中で変わっていない）
//  4. 配信物の中の参照（index.html の src・href、CSS の url()、JS の素材パス）がすべて配信物の中で解決し、
//     index.html 以外のファイルはどれかから参照されている（使わないファイルを配信しない）
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { FILES } = require('./manifest');

const ROOT = path.join(__dirname, '..', '..');

// 配信してよい拡張子。ほかの種類（.md・.json・.csv・.zip・.png の原本など）は配信しない
const ALLOWED_EXT = new Set(['.html', '.js', '.css', '.webp']);
// 配信してはいけない場所・名前（拡張子の制限とは別に、名前でも検出する）
const FORBIDDEN = [
  [/^tests\//, '試験'], [/^docs\//, '資料'], [/^tools\//, '開発用の道具'], [/^\.github\//, 'CI 設定'], [/^\.git\//, 'Git'],
  [/(^|\/)node_modules\//, '依存パッケージ'], [/^kit\/(engine|samples)\//, 'キットの開発用の複製・サンプル'], [/^kit\/README\.md$/, 'キットの説明'],
  [/(^|\/)package(-lock)?\.json$/, '開発・試験用の package.json・ロックファイル'], [/(^|\/)(CLAUDE|README)\.md$/, '作業指示・説明'],
  [/\.(md|zip|csv|log|bak|tmp|map)$/i, '資料・納品物・ログ'], [/(^|\/)\./, '隠しファイル'],
];

function walk(dir, base = '') {
  const out = [];
  for (const e of fs.readdirSync(path.join(dir, base), { withFileTypes: true })) {
    const rel = base ? base + '/' + e.name : e.name;
    if (e.isDirectory()) out.push(...walk(dir, rel));
    else out.push(rel);
  }
  return out;
}

const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

// 配信物の中の参照を集める。戻り値は [参照元, 参照先（配信物の直下からの相対パス）]
function references(dir, files) {
  const refs = [];
  const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  for (const m of html.matchAll(/\b(?:src|href)\s*=\s*"([^"]*)"/g)) {
    const v = m[1];
    if (v.startsWith('data:')) continue;
    refs.push(['index.html', v]);
  }
  for (const f of files) {
    const text = f.endsWith('.css') || f.endsWith('.js') ? fs.readFileSync(path.join(dir, f), 'utf8') : '';
    if (f.endsWith('.css')) for (const m of text.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)) { if (!m[1].startsWith('data:')) refs.push([f, m[1]]); }
    if (f.endsWith('.js') || f.endsWith('.css')) for (const m of text.matchAll(/\bassets\/[A-Za-z0-9_./-]+\.[A-Za-z0-9]+/g)) refs.push([f, m[0]]);
  }
  return refs;
}

function verify(dir, root = ROOT) {
  const problems = [];
  const add = (msg) => problems.push(msg);
  const list = FILES.slice().sort();
  const dup = list.filter((f, i) => list[i - 1] === f);
  if (dup.length) add('一覧に重複がある：' + dup.join(', '));
  for (const f of list) {
    if (!ALLOWED_EXT.has(path.extname(f))) add('一覧に配信しない種類のファイルがある：' + f);
    for (const [re, what] of FORBIDDEN) if (re.test(f)) add('一覧に開発用のファイルがある（' + what + '）：' + f);
  }
  if (!fs.existsSync(dir)) { add('配信物のディレクトリがない：' + dir); return problems; }
  const actual = walk(dir).sort();
  const listed = new Set(list);
  const present = new Set(actual);
  for (const f of list) if (!present.has(f)) add('必要なファイルが配信物にない：' + f);
  for (const f of actual) {
    if (!listed.has(f)) add('一覧にないファイルが配信物にある：' + f);
    for (const [re, what] of FORBIDDEN) if (re.test(f)) add('配信物に開発用のファイルがある（' + what + '）：' + f);
    if (!ALLOWED_EXT.has(path.extname(f))) add('配信物に配信しない種類のファイルがある：' + f);
  }
  for (const f of actual) {
    if (!listed.has(f)) continue;
    const src = path.join(root, f);
    if (!fs.existsSync(src)) add('配信物のファイルがリポジトリにない：' + f);
    else if (sha(src) !== sha(path.join(dir, f))) add('配信物のファイルがリポジトリと違う：' + f);
  }
  if (!present.has('index.html')) return problems;
  const used = new Set(['index.html']);
  for (const [from, ref] of references(dir, actual)) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(ref) || ref.startsWith('//')) { add('外部への参照がある：' + from + ' → ' + ref); continue; }
    if (ref.startsWith('/')) { add('公開先（/adv02/）の外を指す絶対パスの参照がある：' + from + ' → ' + ref); continue; }
    const target = path.posix.normalize(ref.replace(/^\.\//, '').split(/[?#]/)[0]);
    if (target.startsWith('..')) { add('配信物の外を指す参照がある：' + from + ' → ' + ref); continue; }
    if (!present.has(target)) add('参照先が配信物にない：' + from + ' → ' + ref);
    used.add(target);
  }
  for (const f of actual) if (!used.has(f)) add('どこからも参照されないファイルを配信している：' + f);
  return problems;
}

module.exports = { verify, references, walk, ALLOWED_EXT, FORBIDDEN };

if (require.main === module) {
  const dir = process.argv[2];
  if (!dir) { console.error('使い方：node tools/pages/verify.js <配信物のディレクトリ>'); process.exit(2); }
  const problems = verify(path.resolve(dir));
  const n = fs.existsSync(dir) ? walk(path.resolve(dir)).length : 0;
  if (problems.length) {
    console.error('配信物の検査：' + problems.length + '件の問題（' + n + 'ファイル）');
    for (const p of problems) console.error('  - ' + p);
    process.exit(1);
  }
  console.log('配信物の検査：合格（' + n + 'ファイル。一覧と一致、開発用ファイルなし、参照はすべて解決）');
}
