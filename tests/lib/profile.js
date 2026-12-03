// 試験の所要時間の計測（任意）。環境変数 TEST_PROFILE=1 のときだけ、Playwright の操作の種類ごとの合計時間と回数を集める。
// 試験の手順・待ち方は変えない（呼び出しを包んで時間を測るだけ）。
'use strict';
const ON = process.env.TEST_PROFILE === '1';
const stats = new Map();
const add = (k, ms) => { const s = stats.get(k) || { n: 0, ms: 0 }; s.n += 1; s.ms += ms; stats.set(k, s); };
const SITES = process.env.TEST_PROFILE_SITES === '1';
// 呼び出し元（試験ファイルの行）。play.js の中の最初の2行を使う（共通の補助関数と、それを呼んだ行）
const siteOf = (stack) => (stack.split('\n').filter((l) => /tests\/(game|kit)\//.test(l) && !/lib\/profile/.test(l)).slice(0, 2).map((l) => (l.match(/(\w+\.js:\d+)/) || [])[1]).join(' < '));
const METHODS = ['waitForTimeout', 'reload', 'goto', 'click', 'evaluate', 'waitForFunction', 'screenshot', 'tap', 'dblclick'];

function wrapPage(page) {
  for (const m of METHODS) {
    const orig = page[m] && page[m].bind(page);
    if (!orig) continue;
    page[m] = async (...a) => {
      const t = Date.now(); let timedOut = false;
      const site = SITES ? siteOf(new Error().stack) : '';
      try { return await orig(...a); } catch (e) { timedOut = /Timeout/.test(e && e.message); throw e; } finally {
        const ms = Date.now() - t; add('page.' + m, ms);
        if (SITES && (m === 'waitForFunction' || m === 'waitForTimeout' || m === 'reload' || m === 'click')) add('site ' + m + ' ' + site + (timedOut ? ' [timeout]' : ''), ms);
      }
    };
  }
  const kb = page.keyboard; const press = kb.press.bind(kb);
  kb.press = async (...a) => { const t = Date.now(); try { return await press(...a); } finally { add('keyboard.press', Date.now() - t); } };
  return page;
}
function instrument(browser) {
  if (!ON) return browser;
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (...a) => {
    const t = Date.now(); const ctx = await newContext(...a); add('browser.newContext', Date.now() - t);
    const newPage = ctx.newPage.bind(ctx);
    ctx.newPage = async (...b) => { const t2 = Date.now(); const p = await newPage(...b); add('context.newPage', Date.now() - t2); return wrapPage(p); };
    return ctx;
  };
  return browser;
}
function report(label) {
  if (!ON) return;
  const rows = [...stats.entries()].sort((a, b) => b[1].ms - a[1].ms).filter(([k], i) => !k.startsWith('site ') || i < 80);
  console.log('\n[計測] ' + label + '：Playwright 操作の合計（重なりを含む）');
  for (const [k, s] of rows) console.log('[計測]   ' + k.padEnd(22) + String(Math.round(s.ms / 1000)).padStart(6) + ' 秒  ' + String(s.n).padStart(7) + ' 回');
}
module.exports = { ON, add, instrument, report };
