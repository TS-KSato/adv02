// GitHub Pages の配信物の試験（ブラウザ不要）。tools/pages/ の一覧から配信物を作り、検査が合格すること、
// 検査が欠落・混入・改変を実際に見つけること、作品の素材がすべて一覧に載っていることを確かめる。
// 画面で動くことは play.js が、この配信物を /adv02/ の下で配信して確かめる。
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { check, section, summary } = require('../lib/check');
const { build } = require('../../tools/pages/build');
const { verify, walk } = require('../../tools/pages/verify');
const { FILES, KIT, ASSETS } = require('../../tools/pages/manifest');

const ROOT = path.join(__dirname, '..', '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'adv02-site-'));
const SITE = path.join(tmp, 'site');

try {
  section('配信物の作成と検査');
  build(SITE);
  const problems = verify(SITE);
  check('一覧から作った配信物が検査に合格する', problems.length === 0, problems.slice(0, 10).join(' | '));
  const files = walk(SITE);
  check('配信物のファイル数が一覧と同じ（' + FILES.length + '）', files.length === FILES.length, files.length);
  for (const p of ['tests/lib/serve.js', 'package.json', 'package-lock.json', 'docs/04-system.md', 'CLAUDE.md', 'README.md', 'assets/portraits/portraits-list.csv', 'kit/README.md', '.nojekyll', '.github/workflows/tests.yml']) {
    check('配信物に ' + p + ' がない', !fs.existsSync(path.join(SITE, p)));
  }
  check('配信物に tests/・docs/・tools/・kit/engine/・kit/samples/ がない', ['tests', 'docs', 'tools', 'kit/engine', 'kit/samples'].every((d) => !fs.existsSync(path.join(SITE, d))));
  check('固定版のキットは index.html が読む4ファイルだけを配信する', KIT.length === 4 && KIT.every((f) => fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').includes('./' + f)));
  let empty = false;
  try { build(SITE); } catch (e) { empty = /空ではない/.test(e.message); }
  check('空でない出力先には作らない（古い配信物を混ぜない）', empty);

  section('素材と一覧');
  const repoAssets = walk(path.join(ROOT, 'assets')).map((f) => 'assets/' + f).filter((f) => f !== 'assets/portraits/portraits-list.csv').sort();
  const listed = ASSETS.slice().sort();
  const notListed = repoAssets.filter((f) => !listed.includes(f));
  const notInRepo = listed.filter((f) => !repoAssets.includes(f));
  check('assets/ の画像がすべて配信の一覧にある（足した素材の載せ忘れがない）', notListed.length === 0, notListed.join(', '));
  check('配信の一覧の素材がすべて assets/ にある', notInRepo.length === 0, notInRepo.join(', '));

  section('検査が問題を見つける');
  const mutate = (name, fn, expect) => {
    const dir = path.join(tmp, name);
    fs.cpSync(SITE, dir, { recursive: true });
    fn(dir);
    const found = verify(dir);
    check(name + '：検査が見つける', found.some((p) => expect.test(p)), found.join(' | ') || '問題なしと判定された');
  };
  const put = (dir, rel, body) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), body); };
  mutate('必要なファイルの欠落（kit.js）', (d) => fs.rmSync(path.join(d, 'kit/releases/0.1.0/kit.js')), /必要なファイルが配信物にない：kit\/releases\/0\.1\.0\/kit\.js/);
  mutate('素材の欠落（タイトル画像）', (d) => fs.rmSync(path.join(d, 'assets/title/title-screen.webp')), /必要なファイルが配信物にない：assets\/title\/title-screen\.webp/);
  mutate('試験の混入（tests/lib/serve.js）', (d) => fs.cpSync(path.join(ROOT, 'tests/lib/serve.js'), path.join(d, 'tests/lib/serve.js'), { recursive: true }), /開発用のファイルがある（試験）：tests\/lib\/serve\.js/);
  mutate('package.json の混入', (d) => fs.copyFileSync(path.join(ROOT, 'package.json'), path.join(d, 'package.json')), /package\.json/);
  mutate('資料の混入（docs/04-system.md）', (d) => put(d, 'docs/04-system.md', '# x'), /開発用のファイルがある（資料）：docs\/04-system\.md/);
  mutate('ZIP の混入', (d) => put(d, 'assets/cg/delivery.zip', 'x'), /delivery\.zip/);
  mutate('固定キットの改変', (d) => fs.appendFileSync(path.join(d, 'kit/releases/0.1.0/save.js'), '\n'), /リポジトリと違う：kit\/releases\/0\.1\.0\/save\.js/);
  mutate('参照先のない読込', (d) => put(d, 'index.html', fs.readFileSync(path.join(d, 'index.html'), 'utf8').replace('</body>', '<script src="./game-missing.js"></script></body>')), /参照先が配信物にない：index\.html → \.\/game-missing\.js/);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

process.exitCode = summary() ? 1 : 0;
