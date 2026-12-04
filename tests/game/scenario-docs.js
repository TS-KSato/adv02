// シナリオ資料（docs/scenario/*.md）の本文欄を、作品データ（game.js）から作る・照合する。
//
// 本文の正本は game.js。シナリオ資料は、それを読むための写しで、場面ごとの欄を次の目印で囲む。
//   <!-- scene: 場面ID -->
//   （この間は自動で作る。手で書き換えない）
//   <!-- /scene: 場面ID -->
// 目印の外（章の説明・場面のまとまりの見出し・注記）は手で書く。どの場面をどの資料のどこに置くかも、目印の位置で決まる。
//
// 使い方：
//   node tests/game/scenario-docs.js          照合だけ（ずれがあれば一覧を出して終了コード1）
//   node tests/game/scenario-docs.js --write  目印の間を game.js から書き直す
// tests/game/data.js も同じ照合を行う（npm test に含まれる）。
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const DIR = path.join(ROOT, 'docs', 'scenario');
const OPEN = /^<!-- scene: ([a-z0-9-]+) -->$/;
const CLOSE = /^<!-- \/scene: ([a-z0-9-]+) -->$/;

function loadGame() {
  const window = {};
  new Function('window', fs.readFileSync(path.join(ROOT, 'game.js'), 'utf8'))(window);
  return window.KIT_GAME;
}

// 資料の一覧（README.md 以外の .md を名前順）と、各資料の目印
function scan() {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.md') && f !== 'README.md').sort();
  const placement = new Map(); // 場面ID → 資料名
  const problems = [];
  const docs = files.map((file) => {
    const text = fs.readFileSync(path.join(DIR, file), 'utf8');
    const lines = text.split('\n');
    let open = null;
    lines.forEach((l, i) => {
      const o = l.match(OPEN), c = l.match(CLOSE);
      if (o) {
        if (open) problems.push(file + ':' + (i + 1) + ' 目印が閉じる前に次の場面 ' + o[1]);
        open = o[1];
        if (placement.has(o[1])) problems.push('場面 ' + o[1] + ' が2か所にある（' + placement.get(o[1]) + '、' + file + '）');
        else placement.set(o[1], file);
      } else if (c) {
        if (c[1] !== open) problems.push(file + ':' + (i + 1) + ' 閉じる目印が合わない ' + c[1]);
        open = null;
      }
    });
    if (open) problems.push(file + ' 場面 ' + open + ' の目印が閉じていない');
    return { file, text };
  });
  return { docs, placement, problems };
}

const esc = (t) => t.replace(/([\\`*_<>\[\]|])/g, '\\$1');
const flagNames = (src) => [...new Set([...String(src).matchAll(/f\.([A-Za-z]+)/g)].map((m) => m[1]))];

// next が関数のとき：「(f) => 条件 ? 'a' : 条件 ? 'b' : 'c'」の形を読み、全フラグの組み合わせで元の関数と一致するか確かめる
function readBranch(fn) {
  let src = String(fn).replace(/\s+/g, ' ').trim().replace(/^\(?f\)? => /, '').trim();
  const strip = (s) => { s = s.trim(); while (s.startsWith('(') && s.endsWith(')') && depthOk(s.slice(1, -1))) s = s.slice(1, -1).trim(); return s; };
  function depthOk(s) { let d = 0; for (const ch of s) { if (ch === '(') d++; if (ch === ')') d--; if (d < 0) return false; } return d === 0; }
  function parse(s) {
    s = strip(s);
    const leaf = s.match(/^'([a-z0-9-]+)'$/);
    if (leaf) return { to: leaf[1] };
    let d = 0;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (ch === '(') d++; else if (ch === ')') d--;
      else if (ch === '?' && d === 0) {
        const cond = strip(s.slice(0, i));
        const rest = s.slice(i + 1);
        let d2 = 0, q = 0;
        for (let j = 0; j < rest.length; j++) {
          const c2 = rest[j];
          if (c2 === '(') d2++; else if (c2 === ')') d2--;
          else if (c2 === '?' && d2 === 0) q++;
          else if (c2 === ':' && d2 === 0) { if (q === 0) return { cond, yes: parse(rest.slice(0, j)), no: parse(rest.slice(j + 1)) }; q--; }
        }
        return null;
      }
    }
    return null;
  }
  const tree = parse(src);
  const names = flagNames(fn);
  const evalTree = (t, f) => t.to ? t.to : (new Function('f', 'return (' + t.cond + ');')(f) ? evalTree(t.yes, f) : evalTree(t.no, f));
  let ok = !!tree;
  for (let m = 0; ok && m < (1 << names.length); m++) {
    const f = Object.fromEntries(names.map((n, i) => [n, !!(m & (1 << i))]));
    try { if (evalTree(tree, f) !== fn(f)) ok = false; } catch (e) { ok = false; }
  }
  if (!ok) throw new Error('分岐の条件を読めない：' + src);
  const out = [];
  const walk = (t, pre) => {
    if (t.to) { out.push({ when: pre, to: t.to }); return; }
    walk(t.yes, pre.concat([{ cond: t.cond, holds: true }]));
    walk(t.no, pre.concat([{ cond: t.cond, holds: false }]));
  };
  walk(tree, []);
  return out;
}

// 条件の書き方：フラグ1つなら「立っている／立っていない」、式なら「成り立つ／成り立たない」（|| は「または」）
const condText = (c) => /^f\.[A-Za-z]+$/.test(c.cond)
  ? '`' + c.cond.slice(2) + '` が' + (c.holds ? '立っている' : '立っていない')
  : '`' + c.cond.replace(/f\./g, '') + '` が' + (c.holds ? '成り立つ' : '成り立たない');

// 場面ごとの行き先（選択肢・次の場面・条件つきの次の場面）
function exits(sc) {
  const out = [];
  (sc.choices || []).forEach((c) => out.push({ to: c.to, kind: 'choice', choice: c }));
  if (typeof sc.next === 'string') out.push({ to: sc.next, kind: 'next' });
  else if (typeof sc.next === 'function') readBranch(sc.next).forEach((b) => out.push({ to: b.to, kind: 'cond', when: b.when }));
  return out;
}

function render(G, placement) {
  const keys = Object.keys(G.scenes);
  const incoming = new Map(keys.map((k) => [k, []]));
  keys.forEach((k) => exits(G.scenes[k]).forEach((e) => { if (incoming.has(e.to)) incoming.get(e.to).push({ from: k, ...e }); }));
  const blocks = new Map();
  for (const k of keys) {
    const sc = G.scenes[k];
    const here = placement.get(k);
    const link = (to) => {
      const f = placement.get(to);
      return '[`' + to + '`](' + (f && f !== here ? f : '') + '#' + to + ')';
    };
    const out = [];
    out.push('<a id="' + k + '"></a>');
    out.push('');
    out.push('### ' + esc(sc.title) + '（`' + k + '`）');
    out.push('');
    const inc = incoming.get(k);
    if (k === G.start.scene) out.push('物語の始まり。');
    else if (inc.length > 1 || inc.some((e) => placement.get(e.from) !== here)) {
      const via = inc.map((e) => link(e.from) + (e.kind === 'choice' ? 'の選択肢「' + esc(e.choice.text) + '」から' : e.kind === 'cond' ? 'から（' + e.when.map(condText).join('、') + 'とき）' : 'から'));
      out.push((inc.length > 1 ? '合流：' : 'ここへ来る：') + via.join('、') + '。');
    }
    if (out[out.length - 1] !== '') out.push('');
    for (const l of sc.lines) {
      const body = esc(l.text).split('\n').join('\\\n');
      out.push('`' + l.id + '`　' + (l.speaker ? G.speakers[l.speaker] + '｜' : '') + body);
      out.push('');
    }
    const ex = exits(sc);
    if (sc.choices) {
      out.push('**選択肢**');
      out.push('');
      sc.choices.forEach((c, i) => {
        const set = c.set ? '。フラグ ' + Object.entries(c.set).map(([n, v]) => '`' + n + '`' + (v === true ? ' を立てる' : ' を ' + JSON.stringify(v) + ' にする')).join('、') : '';
        out.push((i + 1) + '. 「' + esc(c.text) + '」→ ' + link(c.to) + set);
      });
      out.push('');
    }
    if (typeof sc.next === 'string') { out.push('次へ：' + link(sc.next)); out.push(''); }
    else if (typeof sc.next === 'function') {
      out.push('**条件で次へ**');
      out.push('');
      ex.filter((e) => e.kind === 'cond').forEach((e) => out.push('- ' + e.when.map(condText).join('、') + ' → ' + link(e.to)));
      out.push('');
    }
    if (!ex.length) { out.push('**結末**：この場面の最後の行で物語が終わる。'); out.push(''); }
    while (out[out.length - 1] === '') out.pop();
    blocks.set(k, out.join('\n'));
  }
  return blocks;
}

// 資料の各目印の間を、作ったものに置き換えた全文を返す
function rebuild(text, blocks) {
  const lines = text.split('\n');
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const o = lines[i].match(OPEN);
    out.push(lines[i]);
    if (!o) continue;
    let j = i + 1;
    while (j < lines.length && !CLOSE.test(lines[j])) j++;
    out.push(blocks.has(o[1]) ? blocks.get(o[1]) : '（作品データにない場面）', '');
    i = j - 1;
  }
  return out.join('\n');
}

function compare(G) {
  G = G || loadGame();
  const { docs, placement, problems } = scan();
  const missing = Object.keys(G.scenes).filter((k) => !placement.has(k));
  if (missing.length) problems.push('資料にない場面：' + missing.join(', '));
  const extra = [...placement.keys()].filter((k) => !G.scenes[k]);
  if (extra.length) problems.push('作品データにない場面：' + extra.join(', '));
  const blocks = render(G, placement);
  const stale = [];
  const rebuilt = docs.map((d) => {
    const next = rebuild(d.text, blocks);
    if (next !== d.text) stale.push(d.file);
    return { ...d, next };
  });
  return { problems, stale, rebuilt, placement };
}

module.exports = { compare, render, readBranch, exits, loadGame, DIR };

if (require.main === module) {
  const write = process.argv.includes('--write');
  const r = compare();
  if (write) {
    for (const d of r.rebuilt) if (d.next !== d.text) { fs.writeFileSync(path.join(DIR, d.file), d.next); console.log('更新：docs/scenario/' + d.file); }
  }
  r.problems.forEach((p) => console.log('問題：' + p));
  if (!write) r.stale.forEach((f) => console.log('本文が game.js と一致しない：docs/scenario/' + f + '（--write で書き直す）'));
  const bad = r.problems.length || (!write && r.stale.length);
  if (!bad) console.log(write ? '書き直しが終わりました' : 'シナリオ資料は game.js と一致しています');
  process.exitCode = bad ? 1 : 0;
}
