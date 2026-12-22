// 試験用の静的サーバー。リポジトリの直下（または指定したフォルダ）を配信する（外部パッケージを使わない）。
// prefix を渡すと、そのパスの下に置く（例：/adv02 なら /adv02/ で配信し、ルート直下は 404）。
// 公開先（GitHub Pages の /adv02/）と同じ形で試せるようにするため。待ち受けは 127.0.0.1 だけ。
// ・配信ルートの内外は、解決したパスの相対関係（path.relative）で判定する。文字列の先頭一致では判定しない
//   （/x/site と /x/site2 のような、名前の先頭が同じ隣のフォルダを内側と誤らない）
// ・不正な URL（壊れた % エンコード・NUL 文字など）や読み込みの失敗では、プロセスを落とさずエラー応答を返す
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.join(__dirname, '..', '..');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg',
};

// target が root の内側（root 自身を含む）なら true。path.relative で判定する
function inside(root, target) {
  const rel = path.relative(root, target);
  return rel === '' || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel));
}

function reply(res, status, body) {
  if (res.headersSent) { res.destroy(); return; }
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(body === undefined ? '' : body);
}

// 要求のパスを、配信ルートの中のファイルのパスにする。配信しないものは { status } を返す
function resolveRequest(root, mount, rawUrl) {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(rawUrl, 'http://localhost').pathname);
  } catch (e) {
    return { status: 400 }; // 壊れた % エンコードなど
  }
  if (pathname.includes('\0')) return { status: 400 };
  if (mount) {
    if (pathname !== mount && !pathname.startsWith(mount + '/')) return { status: 404 };
    pathname = pathname.slice(mount.length) || '/';
  }
  // 「..」を丸めずにそのまま解決し、外へ出るものは拒否する（%2F などで作った「/../」も外として扱う）
  const p = path.resolve(root, '.' + (pathname.startsWith('/') ? pathname : '/' + pathname));
  if (!inside(root, p)) return { status: 403 };
  return { file: p };
}

// prefix は「/adv02」のように、末尾の / を付けない形で渡す（空なら公開直下）。
function serve(root, port, prefix) {
  const base = path.resolve(root);
  const mount = (prefix || '').replace(/\/+$/, '');
  const server = http.createServer((req, res) => {
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') return reply(res, 405, 'method not allowed');
      const r = resolveRequest(base, mount, req.url);
      if (!r.file) return reply(res, r.status, r.status === 404 ? 'not found' : 'bad request');
      let p = r.file;
      let st = fs.statSync(p, { throwIfNoEntry: false });
      if (st && st.isDirectory()) { p = path.join(p, 'index.html'); st = fs.statSync(p, { throwIfNoEntry: false }); }
      if (!st || !st.isFile()) return reply(res, 404, 'not found');
      // シンボリックリンクで配信ルートの外へ出ない
      if (!inside(fs.realpathSync(base), fs.realpathSync(p))) return reply(res, 403);
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream' });
      if (req.method === 'HEAD') return res.end();
      const stream = fs.createReadStream(p);
      stream.on('error', () => res.destroy());
      stream.pipe(res);
    } catch (e) {
      reply(res, 500, 'internal error');
    }
  });
  server.on('clientError', (err, socket) => { if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'); else socket.destroy(); });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}

module.exports = { serve, inside, resolveRequest };

if (require.main === module) {
  const port = Number(process.argv[2] || 8080);
  const prefix = process.argv[3] || '';
  // 第3引数で配信するフォルダを指定できる（例：Pages の配信物 _site）。省略時はリポジトリの直下
  const root = process.argv[4] ? path.resolve(process.argv[4]) : ROOT_DIR;
  serve(root, port, prefix).then(() => console.log('http://127.0.0.1:' + port + (prefix ? prefix + '/' : '/')));
}
