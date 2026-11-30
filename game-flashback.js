// 回想の識別（docs/ui-frame.md）。固定キットは変えず、作品側でキットの表示の更新を包む。
// 回想は、背景が実際に過去へ切り替わる次の区間だけ（過去に触れる台詞・地の文や、妄想の一枚絵は回想にしない）。
//   c11m-001〜c11m-029（美空の就任初日。場面全体）、c15-008〜c15-013（佐々木の指名の途中の廊下）、c17-002〜c17-006（北陵戦のベンチ）
// ・場面名の札（既存の領域）に「回想｜…」と出す。位置・大きさは変えない。セーブ一覧の場面名も同じ表記にする。
// ・背景だけに、ごく控えめな色調の変化（.game-flashback .kit-bg）を加える。立ち絵・一枚絵・本文・操作ボタンの色は変えない。
//   色調は、画像の切り替え（game-stage.js）が実際に済んだ表示の行で付け外しする（読み込み中の前の背景に付けない）。
// ・現在に戻る行・タイトル・読込・既読SKIP・AUTO でも、表示名と効果を残さない（行ごとに付け直す）。暗転や待ち時間は入れない。
(function () {
  'use strict';
  var kit = window.KIT, game = window.KIT_GAME, stage = window.KIT_STAGE;
  if (!kit || !game || typeof kit.showLine !== 'function' || typeof kit.updateFromState !== 'function') return;

  var RANGES = [
    { from: 'c11m-001', to: 'c11m-029', label: '回想｜美空の就任初日' },
    { from: 'c15-008', to: 'c15-013', label: '回想｜夏の名簿' },
    { from: 'c17-002', to: 'c17-006', label: '回想｜北陵戦' },
  ];
  var order = [];
  Object.keys(game.scenes).forEach(function (k) { game.scenes[k].lines.forEach(function (l) { order.push(l.id); }); });
  var labelOf = Object.create(null);
  RANGES.forEach(function (r) {
    var a = order.indexOf(r.from), b = order.indexOf(r.to);
    for (var i = a; i >= 0 && i <= b; i++) labelOf[order[i]] = r.label;
  });
  var state = window.GAME_FLASHBACK = { lines: Object.keys(labelOf), labelOf: function (id) { return labelOf[id] || null; } };

  // 場面名の札：回想の行では「回想｜…」、それ以外はキットのまま（場面の表示名）
  var originalShowLine = kit.showLine;
  kit.showLine = function (e) {
    var out = originalShowLine.apply(this, arguments);
    if (e && e.line && labelOf[e.line.id]) this.ui.scene.textContent = labelOf[e.line.id];
    return out;
  };

  // 背景の色調：画像の切り替えが済んだ表示の行（KIT_STAGE.applied）で決める
  var raf = 0;
  function sync() {
    cancelAnimationFrame(raf);
    var tick = function () {
      if (stage && stage.pending) { raf = requestAnimationFrame(tick); return; }
      var applied = stage ? stage.applied : null;
      var on = !!(applied && applied.lineId && labelOf[applied.lineId] && kit.s.screen === 'play');
      kit.host.classList.toggle('game-flashback', on);
    };
    tick();
  }
  var originalUpdate = kit.updateFromState;
  kit.updateFromState = function (st) {
    var out = originalUpdate.apply(this, arguments);
    if (!st) { cancelAnimationFrame(raf); kit.host.classList.remove('game-flashback'); }
    else sync();
    return out;
  };

  // セーブ一覧の場面名
  if (typeof kit.describe === 'function') {
    var originalDescribe = kit.describe;
    kit.describe = function (slot) {
      var out = originalDescribe.apply(this, arguments);
      if (slot && labelOf[slot.at]) {
        var e = this.byId.get(slot.at);
        if (e) return labelOf[slot.at] + '（' + (e.index + 1) + '行目）';
      }
      return out;
    };
  }
})();
