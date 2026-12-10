// 場面案内（場面名の札・セーブ一覧）と回想の識別（docs/04-system.md「4. 場面案内」）。固定キットは変えず、作品側でキットの表示の更新を包む。
// ・場面名の札は、行ごとに「その行の案内」を出す。案内は、場面の表示名（game.js の title）を基本に、場面の途中で時間・場所が変わる行から
//   下の SWITCHES の名前へ切り替える（次の切り替え、または場面の終わりまで）。次の場面では、その場面の表示名に戻る。
// ・回想（flashback: true の区間）では、背景だけに、ごく控えめな色調の変化（.game-flashback .kit-bg）を加える。
//   立ち絵・一枚絵・本文・操作ボタンの色は変えない。色調は、画像の切り替え（game-stage.js）が実際に済んだ表示の行で付け外しする。
// ・現在に戻る行・タイトル・読込・既読SKIP・AUTO・「次の選択肢まで」でも、行ごとに付け直すので表示名と効果を残さない。暗転や待ち時間は入れない。
// ・セーブ一覧の場面名も、保存した行の案内にする（同じ場面でも、途中で移った先や回想の保存は、その行の案内）。
(function () {
  'use strict';
  var SWITCHES = [
    { at: 'c02-006', label: '1年目・春｜放課後の練習' }, // 教室から放課後のグラウンドへ,
    { at: 'c02e-018', label: '1年目・春｜駅までの帰り道' }, // 練習のあと駅までの道,
    { at: 'c03-011', label: '1年目・春｜試合形式の練習' }, // 「それから何日かして」部内の試合形式の練習,
    { at: 'c07-023', label: '1年目・春｜学校の外周' }, // 外周を走りに出る,
    { at: 'c07-032', label: '1年目・春｜鳳翔グラウンドのベンチ' }, // ベンチへ戻る,
    { at: 'c09e-006', label: '1年目・春｜鳳翔の部室' }, // 自販機の前から部室へ,
    { at: 'c11m-001', label: '回想｜美空の就任初日｜河本の在学中', flashback: true }, // 場面全体が回想（色調あり）,
    { at: 'csummer-010', label: '1年目・夏の県大会前｜鳳翔グラウンド' }, // 部室から練習中のグラウンドへ,
    { at: 'csummer-014', label: '1年目・夏の県大会前｜鳳翔の部室' }, // 帰り支度の部室へ,
    { at: 'csummer-020', label: '1年目・夏の県大会前の夜｜神条家' }, // その晩の神条家（厳が起用を書く）,
    { at: 'c15-008', label: '回想｜名簿提出の前日｜校舎の廊下', flashback: true }, // 試合中のベンチから、名簿を出す前日の廊下の回想へ（「提出は明日ですよ」）,
    { at: 'c15-014', label: '1年目・夏の県大会準々決勝｜北陵戦' }, // 回想から試合へ戻る,
    { at: 'c16-022', label: '1年目・北陵戦のあと｜球場の通路' }, // 試合後のスタンド下の通路,
    { at: 'c17-002', label: '回想｜北陵戦のベンチ', flashback: true }, // 部室から、北陵戦の途中のベンチの回想へ,
    { at: 'c17-007', label: '1年目・県大会準決勝の前夜｜神条家' }, // 回想から、準決勝の前夜の神条家へ,
    { at: 'c18-pre-f', label: '1年目・県大会準決勝の前夜｜大山の家' }, // その晩の大山の家,
    { at: 'c18-001', label: '1年目・夏の県大会準決勝｜清峰戦' }, // 翌日の準決勝,
    { at: 'c18-017', label: '1年目・清峰戦のあと｜病院' }, // 試合後の病院（負傷の本文のあと）,
    { at: 'cblank-011', label: '1年目・夏休みの終わり｜平野の部屋' }, // 夏休みの終わりの自室,
    { at: 'c21-009', label: '1年目・夏休みの終わり｜病院' }, // 再診の病院,
    { at: 'c21-018', label: '1年目・夏休みの終わり｜鳳翔グラウンド' }, // グラウンドへ戻る,
    { at: 'c23-005', label: '1年目・秋の夜｜神条家' }, // その晩の神条家,
    { at: 'cwinter-021', label: '1年目・12月｜鳳翔グラウンド' }, // 翌日のグラウンド,
    { at: 'csecond-009', label: '2年目・4月｜鳳翔グラウンド' }, // 部室からグラウンドの入口へ,
    { at: 'c27-018', label: '2年目・夏の県大会前の夜｜神条家' }, // その晩の神条家,
    { at: 'c29k-004', label: '2年目・県大会決勝の翌日｜鳳翔の部室' }, // 翌日の部室,
    { at: 'cbus-002', label: '夏の甲子園へ｜行きのバス' }, // バスの車内,
    { at: 'c30-025-p1', label: '夏の甲子園・1回戦の夜｜宿の食堂' }, // 試合後、その夜の宿,
    { at: 'c32b-007', label: '夏の甲子園・準々決勝の夜｜宿の食堂' }, // 準々決勝の晩の宿（本文の「その晩」）,
    { at: 'c33l-009', label: '夏の甲子園・決勝のあと｜帰りのバス' }, // バスの車内
    { at: 'c29k-005', label: '後日｜スーパーのレジ' }, // 終了画面（E1）：後日のレジ
    { at: 'c31k-009', label: '後日｜スーパーのレジ' }, // 終了画面（E2）
    { at: 'c32m-007', label: '後日｜スーパーのレジ' }, // 終了画面（E3）
    { at: 'c33l-010', label: '後日｜スーパーのレジ' }, // 終了画面（E4）
    { at: 'c36-022', label: '後日｜神条家の居間' }, // 終了画面（E5）
  ];
  window.GAME_SCENE_SWITCHES = SWITCHES; // 試験（tests/game/data.js）から読む

  var kit = window.KIT, game = window.KIT_GAME, stage = window.KIT_STAGE;
  if (!kit || !game || typeof kit.showLine !== 'function' || typeof kit.updateFromState !== 'function') return;

  var at = Object.create(null);
  SWITCHES.forEach(function (s) { at[s.at] = s; });
  var labelOf = Object.create(null), flashbackOf = Object.create(null);
  Object.keys(game.scenes).forEach(function (k) {
    var sc = game.scenes[k], label = sc.title || k, fb = false;
    sc.lines.forEach(function (l) {
      if (at[l.id]) { label = at[l.id].label; fb = !!at[l.id].flashback; }
      labelOf[l.id] = label;
      if (fb) flashbackOf[l.id] = true;
    });
  });
  window.GAME_SCENE_LABEL = {
    labelOf: function (id) { return labelOf[id] || null; },
    isFlashback: function (id) { return !!flashbackOf[id]; },
    flashbackLines: Object.keys(flashbackOf),
  };

  // 場面名の札：その行の案内
  var originalShowLine = kit.showLine;
  kit.showLine = function (e) {
    var out = originalShowLine.apply(this, arguments);
    if (e && e.line && labelOf[e.line.id]) this.ui.scene.textContent = labelOf[e.line.id];
    return out;
  };

  // 回想の色調：画像の切り替えが済んだ表示の行（KIT_STAGE.applied）で決める
  var raf = 0;
  function sync() {
    cancelAnimationFrame(raf);
    var tick = function () {
      if (stage && stage.pending) { raf = requestAnimationFrame(tick); return; }
      var applied = stage ? stage.applied : null;
      var on = !!(applied && applied.lineId && flashbackOf[applied.lineId] && kit.s.screen === 'play');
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

  // セーブ一覧の場面名：保存した行の案内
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
