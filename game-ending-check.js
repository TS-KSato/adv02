// 終了画面の確認用の入口（docs/04-system.md「2.12 終了画面の確認用の入口」）。固定キットは変えず、作品側で起動の前後に手を入れる。
// 使い方：index.html?ending=e1 〜 e5（下の CHECKS の5種類だけ）。各結末の最後の数行の手前から始まり、送りで終了画面・タイトルへ進む。
// ・通常の保存から分ける：キットの起動より前に、このページの localStorage を、ページを閉じると消えるメモリ上の保存に差し替える。
//   キットと作品側の層（既読の引き継ぎなど）は、その保存だけを読み書きする。ブラウザに残っている通常の保存
//   （自動セーブ・手動セーブ・既読・CG の解放・設定）は読まず、消さず、書き換えない。タイトルへ戻ったあとも同じ。
//   差し替えられないブラウザでは確認用の入口を使わず、通常の入口で開く（通常の保存を確認用の操作で書き換えない）。
// ・開始位置の状態：その位置まで通常プレイしたときと同じフラグで、保存からの再開と同じ処理（キットの loadPosition）で始める。
//   背景・立ち絵・一枚絵は行の位置から決まる（通常プレイと同じ）。
// ・許可していない指定（ending=e6 など）では、確認用の入口を使わず通常の入口で開き、アドレスから指定を外して通知する。
// ・ending の指定がない URL（通常の入口）では、何もしない。
(function () {
  'use strict';
  var WON = { ryuseiPrep: true, konanPrep: true, aotakePrep: true, teireiPrep: true };
  function flagsUpTo(n) { // 4試合のうち最初の n 試合に勝った状態（各試合は事前の準備を選んだ経路）。1年目の夏の自主練は守備を選んだ経路
    var f = { hiranoFieldWork: true }, keys = ['ryuseiPrep', 'konanPrep', 'aotakePrep', 'teireiPrep'];
    for (var i = 0; i < n; i++) f[keys[i]] = WON[keys[i]];
    return f;
  }
  var CHECKS = {
    e1: { at: 'c29k-001', flags: flagsUpTo(0), label: 'E1「龍成の夏」' },
    e2: { at: 'c31k-005', flags: flagsUpTo(1), label: 'E2「帰りのバス」' },
    e3: { at: 'c32m-003', flags: flagsUpTo(2), label: 'E3「明日のない球場」' },
    e4: { at: 'c33l-005', flags: flagsUpTo(3), label: 'E4「優勝したのは、彼だった」' },
    e5: { at: 'c36-019', flags: flagsUpTo(4), label: 'E5「本当の約束」' },
  };
  var NOTE = '終了画面の確認用の入口です。ここでの進行・既読・CGの解放は保存せず、このページを閉じると消えます。';

  var check = window.GAME_ENDING_CHECK = { mode: 'normal', key: null, checks: CHECKS, problem: '' };
  var params;
  try { params = new URLSearchParams(window.location.search); } catch (e) { return; }
  if (!params.has('ending')) return; // 通常の入口
  var key = String(params.get('ending') || '').toLowerCase();
  var target = Object.prototype.hasOwnProperty.call(CHECKS, key) ? CHECKS[key] : null;

  function dropParam() {
    try {
      params.delete('ending');
      var q = params.toString();
      window.history.replaceState(null, '', window.location.pathname + (q ? '?' + q : '') + window.location.hash);
    } catch (e) { /* アドレスを変えられなくても、通常の入口として動く */ }
  }
  function notifyLater(text) {
    document.addEventListener('DOMContentLoaded', function () { if (window.KIT) window.KIT.notify(text); });
  }

  if (!target) {
    check.mode = 'invalid';
    check.problem = '確認先の指定が正しくありません';
    dropParam();
    notifyLater('確認先の指定が正しくないため、通常の入口で開きました。');
    return;
  }

  // メモリ上の保存（Storage と同じ使い方）
  var data = Object.create(null);
  var memory = {
    getItem: function (k) { k = String(k); return Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null; },
    setItem: function (k, v) { data[String(k)] = String(v); },
    removeItem: function (k) { delete data[String(k)]; },
    clear: function () { Object.keys(data).forEach(function (k) { delete data[k]; }); },
    key: function (i) { var ks = Object.keys(data); return i >= 0 && i < ks.length ? ks[i] : null; },
  };
  Object.defineProperty(memory, 'length', { get: function () { return Object.keys(data).length; } });
  var swapped = false;
  try {
    Object.defineProperty(window, 'localStorage', { configurable: true, enumerable: true, get: function () { return memory; } });
    // eslint-disable-next-line no-undef
    swapped = window.localStorage === memory && localStorage === memory;
  } catch (e) { swapped = false; }
  if (!swapped) {
    check.mode = 'unavailable';
    check.problem = 'このブラウザでは保存を分けられません';
    dropParam();
    notifyLater('このブラウザでは確認用の入口を使えないため、通常の入口で開きました。');
    return;
  }

  check.mode = 'check';
  check.key = key;
  check.storage = memory;
  // 作品側の層（game-*.js）がすべて読み込まれてから、開始位置へ移る
  document.addEventListener('DOMContentLoaded', function () {
    var kit = window.KIT, game = window.KIT_GAME;
    if (!kit || !game) return;
    kit.s.saveNote = NOTE; // タイトルへ戻ったときに出す案内（キットの saveNote の欄）
    kit.loadPosition({ at: target.at, flags: target.flags, dataVersion: game.dataVersion }, false);
    kit.notify('確認用：' + target.label + 'の終盤から始めます（保存しません）。');
  });
})();
