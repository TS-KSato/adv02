// 終了画面（docs/04-system.md「2.11 終了画面」、docs/03-assets-and-staging.md）。固定キットは変えず、作品側でキットの送りを包む。
// 各結末の場面の最後の行（締めの行）が終了画面。画像（背景の指定）と本文は game.js の行と cues が持ち、ここでは操作だけを扱う。
// 本編の最後の文章 → 送り → 終了画面（終了用の画像＋本文枠に締め文）→ 送り → タイトル（キットの endGame）。
// ・終了画面に着いたら、AUTO・既読SKIP を止める。終了画面にいる間は AUTO・既読SKIP を入れられない（押せない表示にする）。
//   「次の選択肢まで」は作品の最後の行で押せない（game-nextchoice.js）。どれも、自動ではタイトルへ戻らない。
// ・タイトルへ戻るのは、プレイヤーの送り（本文枠のタップ・クリック、Space・Enter）だけ。
//   文字の表示中の送りは、キットのとおり全文を出すだけ（次へは進まない）。
// ・二重の処理を防ぐ：終了画面を出した時点から 500ms の間に始まった送りでは、タイトルへ戻らない
//   （終了画面へ進むためのタップ・クリックに続く連打・ダブルクリックで、終了画面が一瞬で消えないようにする）。
//   文字の表示中に送りで全文を出したときは、その入力の始まりから 500ms の間に始まった送りでも戻らない。
//   キーの押しっぱなしの繰り返し（repeat）は、キットが送りに使わない。押し始めが終了画面より前の入力でも戻らない。
(function () {
  'use strict';
  // 締めの行 → 結末（game.js の各結末の場面の最後の行）
  var ENDINGS = {
    'c29k-005': { ending: 'E1', scene: 'ryusei-summer' },
    'c31k-009': { ending: 'E2', scene: 'konan-return-bus' },
    'c32m-007': { ending: 'E3', scene: 'aotake-no-tomorrow' },
    'c33l-010': { ending: 'E4', scene: 'teirei-champion-shinjo' },
    'c36-022': { ending: 'E5', scene: 'real-promise' },
  };
  var GUARD_MS = 500;
  window.GAME_ENDING_LINES = ENDINGS; // 試験（tests/game/data.js・play.js）から読む

  var kit = window.KIT;
  if (!kit || !kit.ui || typeof kit.next !== 'function' || typeof kit.showLine !== 'function') return;
  var ui = kit.ui;
  var state = window.GAME_ENDING = { lineId: null, readyAt: 0, blocked: 0, isEnding: isEnding };

  function isEnding(id) { return Object.prototype.hasOwnProperty.call(ENDINGS, id); }
  function inputStart() { return Math.max(kit.s.pressedAt || 0, kit.s.keyedAt || 0); }

  // AUTO・既読SKIP を止める（文字の表示のタイマーは止めない）
  function stopAutoAndSkip() {
    clearTimeout(kit.s.autoTimer);
    clearInterval(kit.s.skipTimer);
    kit.s.skipTimer = null;
    kit.s.auto_on = false;
    kit.s.skip_on = false;
    kit.refreshButtons();
  }

  function setEnding(id) {
    var on = !!id;
    state.lineId = id || null;
    ui.play.classList.toggle('game-ending', on);
    ui.autoBtn.disabled = on;
    ui.skipBtn.disabled = on;
  }

  var originalShowLine = kit.showLine;
  kit.showLine = function (e) {
    var id = e && e.line ? e.line.id : null;
    if (isEnding(id)) {
      setEnding(id);
      state.readyAt = performance.now() + GUARD_MS;
      stopAutoAndSkip();
    } else if (state.lineId) {
      setEnding(null);
    }
    return originalShowLine.apply(this, arguments);
  };

  var originalShowTitle = kit.showTitle;
  kit.showTitle = function () { if (state.lineId) setEnding(null); return originalShowTitle.apply(this, arguments); };

  var originalNext = kit.next;
  kit.next = function () {
    if (state.lineId && this.s.screen === 'play' && this.s.lineId === state.lineId) {
      if (this.s.typing) {
        // 全文を出すだけ。その入力に続く連打では戻らない
        state.readyAt = Math.max(state.readyAt, inputStart() + GUARD_MS);
        return originalNext.apply(this, arguments);
      }
      if (this.s.auto_on || this.s.skip_on || inputStart() < state.readyAt) {
        state.blocked += 1;
        return;
      }
    }
    return originalNext.apply(this, arguments);
  };

  // 終了画面では AUTO・既読SKIP を入れない
  ['toggleAuto', 'toggleSkip'].forEach(function (name) {
    var original = kit[name];
    kit[name] = function () {
      if (state.lineId && this.s.screen === 'play') { stopAutoAndSkip(); return; }
      return original.apply(this, arguments);
    };
  });
})();
