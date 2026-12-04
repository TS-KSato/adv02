// 操作の状態表示と誤操作の防止（docs/04-system.md）。固定キットは変えず、作品側でキットの表示の更新を包む。
// ・選択待ち：本文枠の案内を「選択肢を選んでください」にし（送りの三角は外す）、本文枠の操作名も合わせる。
//   AUTO・既読SKIP はキットが選択肢の表示で止める。止めた見た目に合わせ、選択待ちの間は押せない状態にする（セーブ・タイトル・音は押せる）。
//   選択肢を出した入力のあとに、前のボタンへフォーカスが残らないようにする（タップ後に作動中のように見える強調を残さない）。
//   キーボードで選択肢を出したときは、最初の選択肢へフォーカスを移す（どちらも推奨には見せない。フォーカスの枠だけ）。
// ・キーボード：キットは作品画面の Enter・Space を本文の送りに使い、既定の動作を止める。そのため、フォーカスした選択肢や
//   操作ボタンを Enter・Space で押せなかった。本文枠以外のボタンにフォーカスがあるときは、キットの送りへ渡さず、
//   ボタン本来の操作にする（選択肢の確定はキットの判定〈表示より後に始まった入力だけ〉をそのまま使う）。
(function () {
  'use strict';
  var kit = window.KIT;
  if (!kit || !kit.ui || typeof kit.showChoices !== 'function' || typeof kit.goLine !== 'function') return;
  var ui = kit.ui;
  var NEXT_TEXT = ui.next.textContent; // 「タップで進む ▾」
  var NEXT_LABEL = ui.dialogue.getAttribute('aria-label'); // 「文章を進める」
  var WAIT_TEXT = '選択肢を選んでください';
  var lastInput = 'pointer';
  var state = window.GAME_UI = { waiting: false };

  function setWaiting(on) {
    state.waiting = on;
    ui.play.classList.toggle('game-choice-wait', on);
    ui.next.textContent = on ? WAIT_TEXT : NEXT_TEXT;
    ui.dialogue.setAttribute('aria-label', on ? WAIT_TEXT + '（本文枠を押しても進みません）' : NEXT_LABEL);
    if (on) ui.dialogue.setAttribute('aria-disabled', 'true'); else ui.dialogue.removeAttribute('aria-disabled');
    ui.autoBtn.disabled = on;
    ui.skipBtn.disabled = on;
    if (on) {
      var active = document.activeElement;
      var first = ui.choices.querySelector('.kit-choice');
      if (lastInput === 'key' && first) first.focus();
      else if (active && active !== document.body && ui.play.contains(active) && typeof active.blur === 'function') active.blur();
    }
  }

  var originalShowChoices = kit.showChoices;
  kit.showChoices = function () {
    var out = originalShowChoices.apply(this, arguments);
    setWaiting(true);
    return out;
  };
  // 選択（choose → goLine）・行の移動・タイトルへの移動・読込では、選択待ちの表示を戻す
  var originalGoLine = kit.goLine;
  kit.goLine = function () { if (state.waiting) setWaiting(false); return originalGoLine.apply(this, arguments); };
  var originalShowTitle = kit.showTitle;
  kit.showTitle = function () { if (state.waiting) setWaiting(false); return originalShowTitle.apply(this, arguments); };

  // AUTO と既読SKIP の切り替え（docs/04-system.md）。キットの toggleAuto は AUTO を入れるとき skip_on を下ろすが、既読SKIP の送りタイマー
  // （160ms ごとの setInterval）を止めない。そのタイマーは skip_on を見ないので、AUTO を切ったあとも既読の行を送り続けた。
  // さらに既読SKIP を入れ直すと、新しいタイマーの ID で古い ID が上書きされ、2本が同時に動いて速くなり、止めても古い1本が残った。
  // ここでは、AUTO を入れるとき・既読SKIP を入れるときに、残っている既読SKIP のタイマーを必ず止める（送りタイマーは同時に1本だけ）。
  function clearSkipTimer() { clearInterval(kit.s.skipTimer); kit.s.skipTimer = null; }
  var originalToggleAuto = kit.toggleAuto;
  kit.toggleAuto = function () {
    if (this.s.screen === 'play' && !this.s.auto_on) clearSkipTimer(); // AUTO を入れる：既読SKIP の送りを止めてから
    return originalToggleAuto.apply(this, arguments);
  };
  var originalToggleSkip = kit.toggleSkip;
  kit.toggleSkip = function () {
    if (this.s.screen === 'play' && !this.s.skip_on) clearSkipTimer(); // 既読SKIP を入れる：残っている古いタイマーを止めてから1本だけ作る
    return originalToggleSkip.apply(this, arguments);
  };

  // キーボード：本文枠以外のボタン（選択肢・操作ボタン）は、ボタン本来の操作にする。window の捕捉段階で、キットの document の処理より先に受ける
  window.addEventListener('keydown', function (e) {
    lastInput = 'key';
    if (e.repeat || (e.code !== 'Space' && e.code !== 'Enter')) return;
    var t = e.target;
    var button = t && t.closest ? t.closest('button') : null;
    if (!button || button === ui.dialogue || !kit.host.contains(button) || ui.modal.contains(button)) return;
    kit.s.keyedAt = performance.now(); // 選択肢の確定の判定（表示より後に始まった入力か）に使う
    e.stopPropagation(); // キットの送りへ渡さない（既定の動作は止めないので、ボタンが押される）
  }, true);
  window.addEventListener('pointerdown', function () { lastInput = 'pointer'; }, true);
})();
