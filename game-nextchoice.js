// 「次の選択肢まで」（docs/04-system.md「2.6 次の選択肢まで」）。固定キットは変えず、作品側で操作ボタンを1つ足す（下の列の左、ページ表示の右）。
// 現在の経路（いまのフラグ）のまま、既読の行だけを進め、次のどれかで止まる：
//   ・最初の未読の行（通常の送りと同じ表示：文字の表示・一枚絵の導入〈game-reveal.js〉はそのまま）
//   ・次の選択肢（選択肢を出して止まる。自動では選ばない）
//   ・作品の最後の行（終わりの処理〈タイトルへ戻る〉はしない）
// 既読の判定は既読SKIP と同じ（キットの既読：行 ID と本文のハッシュ）。未読の行を既読にしない・飛ばさない。
// 進め方は、既読の行を1行ずつキットの goLine で移る（通常の送りと同じ順序で、背景・立ち絵・一枚絵、一枚絵の解放、
// 場面の分岐〈いまのフラグ〉、場面案内と回想の表示〈game-scene-label.js〉、本文枠を隠す演出の取り消し〈game-reveal.js〉が揃う）。
// 途中の行は同じ処理の中で続けて移るので、画面には止まった行だけが出る（途中の画像を描かない。暗転・点滅なし）。
// ブラウザへの保存は止まった位置で1回だけ行う（この作品は音を使わない。game-silent.js）。
// 押したときに AUTO・既読SKIP は止め、止まったあとに自動では進めない。
// 押せない状態：作品画面以外、選択待ち、表示した時点で未読だった行（読んでいる途中の行を含む）、次の行が未読（進める既読の行がない）、
// 作品の最後の行、一枚絵の導入の途中、縦向きの案内・モーダルの表示中。
(function () {
  'use strict';
  var kit = window.KIT, game = window.KIT_GAME, V = window.KitValidate;
  if (!kit || !game || !V || !kit.ui || typeof kit.goLine !== 'function' || typeof kit.next !== 'function') return;
  var ui = kit.ui;
  var LIMIT = 20000; // 念のための上限（全行数より十分大きい）

  var btn = kit.button('次の選択肢まで', function () { run(); });
  btn.classList.add('game-next-choice');
  btn.setAttribute('aria-label', '次の選択肢まで（既読の文章だけを進めます）');
  // 置き場所：操作ボタンの列（AUTO〜タイトル）とは離し、ページ表示の右に置く。既存の操作ボタンの位置・大きさ・本文枠は変えない（立ち絵に重なる範囲も広げない）
  ui.page.after(btn);
  ui.nextChoiceBtn = btn;

  var state = window.GAME_NEXT_CHOICE = { running: false, runs: 0, last: null, available: available };

  function seenKey(line) { return line.id + '#' + V.hashLine(line); }
  function isRead(id) { var e = kit.byId.get(id); return !!e && kit.s.seen.has(seenKey(e.line)); }

  // いまのフラグで、その行の次に何が来るか（キットの next と同じ判定）
  function stepAfter(id) {
    var e = kit.byId.get(id);
    var scene = game.scenes[e.scene];
    if (e.index < scene.lines.length - 1) return { line: scene.lines[e.index + 1].id };
    var flags = kit.publicFlags();
    var choices = (scene.choices || []).filter(function (c) { return !c.when || c.when(kit.publicFlags()); });
    if (choices.length) return { choices: true };
    var to = typeof scene.next === 'function' ? scene.next(flags) : scene.next;
    if (!to) return { end: true };
    return { line: game.scenes[to].lines[0].id };
  }

  function available() {
    var s = kit.s;
    if (state.running || s.screen !== 'play' || s.rotated || kit.isModalOpen() || s.choicesVisible) return false;
    if (window.GAME_REVEAL && window.GAME_REVEAL.phase !== 'none') return false;
    if (!s.lineId || !s.readAtShow || !isRead(s.lineId)) return false;
    var step = stepAfter(s.lineId);
    if (step.end) return false;
    if (step.line && !isRead(step.line)) return false;
    return true;
  }

  var refreshing = false;
  function refresh() {
    if (refreshing) return;
    refreshing = true;
    try { btn.disabled = !available(); } finally { refreshing = false; }
  }

  function run() {
    if (!available()) { refresh(); return; }
    state.running = true;
    var s = kit.s;
    var originalPersist = kit.persist;
    var stop = null;
    try {
      if (s.typing) kit.complete(kit.currentLine(), kit.currentLine().text); // 既読の行の文字表示を終える
      kit.stopTimers(); // AUTO・既読SKIP・文字表示のタイマーを止める
      clearInterval(s.skipTimer); s.skipTimer = null;
      kit.persist = function () { return true; }; // 途中の行では保存しない（止まった位置で1回）
      for (var i = 0; i < LIMIT; i++) {
        var step = stepAfter(s.lineId);
        if (step.choices) { stop = 'choices'; break; }
        if (step.end) { stop = 'end'; break; }
        if (!isRead(step.line)) { stop = 'unread'; break; }
        kit.goLine(step.line, { jump: true, instant: true });
        if (s.screen !== 'play') { stop = 'left'; break; }
      }
    } finally {
      kit.persist = originalPersist;
    }
    try {
      if (stop === 'unread') kit.goLine(stepAfter(s.lineId).line, {}); // 通常の送りと同じ表示（保存もここで行う）
      else if (stop === 'choices') { kit.persist(); kit.next(); } // 選択肢を出す（自動では選ばない）
      else kit.persist();
    } finally {
      state.running = false;
      state.runs += 1;
      state.last = { stop: stop, at: s.lineId };
      refresh();
    }
  }

  // 状態が変わる処理のあとで、押せるかどうかを更新する
  ['showLine', 'complete', 'showChoices', 'goLine', 'showTitle', 'refreshButtons', 'refreshRotation', 'closeModal', 'openModal'].forEach(function (name) {
    var original = kit[name];
    if (typeof original !== 'function') return;
    kit[name] = function () { var out = original.apply(this, arguments); refresh(); return out; };
  });
  // 一枚絵の導入（本文枠を隠す・戻す）は、キットの処理を通らずに変わることがあるので、表示の変化でも更新する
  new MutationObserver(refresh).observe(ui.play, { attributes: true, attributeFilter: ['class', 'hidden'] });
  refresh();
})();
