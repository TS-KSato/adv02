// GitHub Pages の配信物を作る。manifest.js に明示したファイルだけを、空の配信用ディレクトリへコピーする。
// 使い方：node tools/pages/build.js <出力先>（例：_site）。出力先は、ないか空でなければならない（古い配信物の混入を防ぐ）
// 作ったあとは verify.js で検査する。
'use strict';
const fs = require('fs');
const path = require('path');
const { FILES } = require('./manifest');

const ROOT = path.join(__dirname, '..', '..');

function build(outDir, root = ROOT) {
  const out = path.resolve(outDir);
  if (out === path.resolve(root) || path.resolve(root).startsWith(out + path.sep)) throw new Error('出力先にリポジトリ（またはその親）は使えない：' + out);
  if (fs.existsSync(out) && fs.readdirSync(out).length > 0) throw new Error('出力先が空ではない：' + out);
  const missing = FILES.filter((f) => !fs.existsSync(path.join(root, f)) || !fs.statSync(path.join(root, f)).isFile());
  if (missing.length) throw new Error('一覧にあるファイルがリポジトリにない：' + missing.join(', '));
  fs.mkdirSync(out, { recursive: true });
  for (const f of FILES) {
    const dest = path.join(out, f);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(root, f), dest);
  }
  return FILES.length;
}

module.exports = { build };

if (require.main === module) {
  const outDir = process.argv[2];
  if (!outDir) { console.error('使い方：node tools/pages/build.js <出力先>'); process.exit(2); }
  try {
    const n = build(outDir);
    console.log('配信物を作成：' + path.resolve(outDir) + '（' + n + 'ファイル）');
  } catch (e) {
    console.error('配信物を作れない：' + e.message);
    process.exit(1);
  }
}
