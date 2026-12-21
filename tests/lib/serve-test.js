// 試験用の静的サーバー（tests/lib/serve.js）の試験（ブラウザ不要）。
// 配信ルートの内外の判定（名前の先頭が同じ隣のフォルダ・「..」・エンコードした区切り）、不正な URL でもプロセスが落ちずに
// エラー応答を返すこと、待ち受けが 127.0.0.1 だけであることを確かめる。
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const { check, section, summary } = require('./check');
const { serve, inside } = require('./serve');

// 生の要求を送り、状態コードを返す（URL を正規化させないため、http.get ではなくソケットで送る）
function raw(port, target) {
  return new Promise((resolve) => {
    const sock = net.connect(port, '127.0.0.1', () => sock.write('GET ' + target + ' HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n'));
    let data = '';
    sock.on('data', (d) => { data += d; });
    sock.on('end', () => resolve(Number((data.match(/^HTTP\/1\.1 (\d{3})/) || [])[1] || 0)));
    sock.on('error', () => resolve(0));
  });
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'adv02-serve-'));
  const site = path.join(tmp, 'site');
  const sibling = path.join(tmp, 'site2');
  fs.mkdirSync(path.join(site, 'sub'), { recursive: true });
  fs.mkdirSync(sibling);
  fs.writeFileSync(path.join(site, 'index.html'), '<!doctype html>');
  fs.writeFileSync(path.join(site, 'sub', 'a.webp'), 'x');
  fs.writeFileSync(path.join(sibling, 'secret.txt'), 'secret');
  fs.writeFileSync(path.join(tmp, 'outside.txt'), 'outside');
  let linked = false;
  try { fs.symlinkSync(path.join(tmp, 'outside.txt'), path.join(site, 'link.txt')); linked = true; } catch (e) { /* シンボリックリンクを作れない環境 */ }

  section('配信ルートの内外の判定');
  check('ルート自身は内側', inside(site, site));
  check('ルートの下は内側', inside(site, path.join(site, 'sub', 'a.webp')));
  check('名前の先頭が同じ隣のフォルダ（site2）は外側', !inside(site, path.join(sibling, 'secret.txt')));
  check('親のフォルダは外側', !inside(site, tmp));
  check('「..」で始まる名前のファイル（..a）は内側', inside(site, path.join(site, '..a')));

  const server = await serve(site, 0, '/adv02');
  const port = server.address().port;
  try {
    section('応答');
    check('待ち受けは 127.0.0.1', server.address().address === '127.0.0.1', server.address().address);
    check('/adv02/ は index.html を返す（200）', await raw(port, '/adv02/') === 200);
    check('/adv02/sub/a.webp は 200', await raw(port, '/adv02/sub/a.webp') === 200);
    check('ルート直下は 404', await raw(port, '/index.html') === 404);
    check('/adv02x/ は 404（公開先の名前の先頭一致で通さない）', await raw(port, '/adv02x/index.html') === 404);
    check('ないファイルは 404', await raw(port, '/adv02/none.js') === 404);
    check('エンコードした「/../」で名前の先頭が同じ隣のフォルダ（site2）へ出る要求は 403', await raw(port, '/adv02/..%2Fsite2%2Fsecret.txt') === 403);
    check('エンコードした「/../」で外へ出る要求は 403', await raw(port, '/adv02/..%2Foutside.txt') === 403, await raw(port, '/adv02/..%2Foutside.txt'));
    check('エンコードした「\\..\\」で外へ出られない', await raw(port, '/adv02/..%5C..%5Coutside.txt') !== 200);
    if (linked) check('配信ルートの外を指すシンボリックリンクは 403', await raw(port, '/adv02/link.txt') === 403);
    check('壊れた % エンコードは 400', await raw(port, '/adv02/%E0%A4%A') === 400);
    check('NUL 文字を含む要求は 400', await raw(port, '/adv02/index.html%00.js') === 400);
    check('不正な要求行でも応答する（400）', await raw(port, '/adv02/ bad') === 400);
    check('不正な要求の後もサーバーは動いている（200）', await raw(port, '/adv02/') === 200);
  } finally {
    server.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  process.exitCode = summary() ? 1 : 0;
})().catch((e) => { console.error(e); process.exitCode = 1; });
