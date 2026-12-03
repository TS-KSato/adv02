// 画面試験を並行して動かすための補助（取り込んだ上流の tests/lib/check.js は変えない）。
// ・captured(fn)：fn の中で出た console.log（check・section の出力）を、その項目の分だけためて返す。表示の順をそろえるため
// ・onFail(fn)：その項目で「  FAIL 」の行が出たときに呼ぶ（失敗した時点の画面を残すのに使う）。合否の判定は check.js のまま
'use strict';
const { AsyncLocalStorage } = require('async_hooks');

const als = new AsyncLocalStorage();
let failHook = null;
const log = console.log.bind(console);
console.log = (...a) => {
  const st = als.getStore();
  if (!st) return log(...a);
  const line = a.map(String).join(' ');
  st.lines.push(line);
  if (failHook && line.startsWith('  FAIL ')) { try { failHook(st, line.slice(7)); } catch (e) { /* 写真は補助。判定には影響しない */ } }
};

const current = () => als.getStore() || null;
const onFail = (fn) => { failHook = fn; };
async function captured(fn) {
  const st = { lines: [], pages: [], pending: [] };
  let error = null;
  try { await als.run(st, fn); } catch (e) { error = e; }
  await Promise.all(st.pending);
  return error ? { lines: st.lines, error } : { lines: st.lines };
}

module.exports = { captured, current, onFail };
