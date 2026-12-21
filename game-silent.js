// 音を使わない作品（docs/04-system.md「2.14 音」）。BGM・環境音・効果音・ボイスは使わない。固定キットの音の機能は変えず、作品側で使わない状態にする。
// ・作品画面の音のオン・オフのボタンを取り除く（高さの小さい表示領域のメニューにも入れない。game-layout.js）。
// ・設定は文字の速さだけにする（キットの BGM・環境音・効果音の音量を出さない）。
// ・音声の初期化（Web Audio の AudioContext）と再生をしない。
// ・旧い保存に音の設定（settings.sound・settings.mix）が残っていても、そのまま読み、そのまま書き戻す（その項目を消すための移行はしない）。
(function () {
  'use strict';
  var kit = window.KIT;
  if (!kit || !kit.ui) return;
  var AUDIO_SLIDERS = ['BGM', '環境音', '効果音'];

  // 音声の初期化をしない。キットの syncAudio・playOnce・previewVolume はここで止まる（音の設定の値は見ても書き換えない）
  kit.ensureAudio = function () { return false; };
  kit.toggleSound = function () {};

  // 音のオン・オフのボタン（キットが作品画面の操作の列に置く）
  if (kit.ui.soundBtn) kit.ui.soundBtn.remove();
  kit.ui.soundBtn = null;
  kit.refreshSound = function () {};

  // 設定：キットの設定画面から音量の3つを除き、文字の速さだけを残す
  var openSettings = kit.openSettings;
  kit.openSettings = function () {
    openSettings.apply(this, arguments);
    [].slice.call(this.ui.modalBody.querySelectorAll('.kit-slider')).forEach(function (row) {
      var label = row.querySelector('span');
      if (label && AUDIO_SLIDERS.indexOf(label.textContent) >= 0) row.remove();
    });
  };
})();
