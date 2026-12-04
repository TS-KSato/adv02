// 表示領域に合わせた配置（docs/04-system.md「5. 画面の大きさごとの配置」）。固定キットは変えず、作品側で配置と操作の並びを切り替える。
// ・実際の表示領域（.kit-root の外接矩形。ブラウザのアドレスバー・タブ表示を除いた、いま見えている大きさ）を測り、
//   高さが 500px 以下なら .game-compact を付ける（本文枠・場面名と操作の行・選択肢・立ち絵の配置を切り替える。game.css）。
//   iOS の vh はバーを隠したときの高さを基準にするので、配置や立ち絵の尺度には使わず、測った高さを CSS の変数で渡す。
//   --app-h・--app-w：表示領域の大きさ（px）、--vh：その 1%、--ph：高さの小さい表示領域の立ち絵の尺度の単位（顔が操作の行より上に入るよう、必要なときだけ一様に縮める）。
// ・バーの開閉・回転・再読み込み・バックグラウンドからの復帰で測り直す。測った値が変わったときだけ書き換える（変数は .kit-root の大きさを変えないので、測り直しは循環しない）。
// ・操作：高さの小さい表示領域では、AUTO・既読SKIP・メニューを表に残し、「次の選択肢まで」・セーブ・タイトル・音はメニューへまとめる（機能は同じボタン）。
//   メニューを開閉した入力や、開いている間の本文枠のタップ・キーは、本文の送りや選択の確定へ流さない。
// ・選択肢：人物の領域に入りきらないときだけ、本文枠の上に選択肢の層を重ね、「本文を見る」「選択肢に戻る」で直前の本文を確かめられるようにする。
(function () {
  'use strict';
  var kit = window.KIT;
  if (!kit || !kit.ui || !kit.host) return;
  var ui = kit.ui, host = kit.host;
  var bar = ui.play.querySelector('.kit-bar'); // キットの操作列（ui には登録されていない）
  if (!bar) return;
  var COMPACT_MAX_H = 500; // これ以下の高さは「高さの小さい表示領域」（従来の max-height: 500px と同じ境目）
  var SHORT_MAX_H = 360; // タイトルのメニューを2列にする高さ
  var CHIN = 272; // 立ち絵の元画像（1280px）の上端から顎の下まで（余裕を含む）。上端そろえの 165% で顎が操作の行より上に入らないときだけ縮める
  var state = window.GAME_LAYOUT = { compact: false, short: false, w: 0, h: 0, k: 1, menuOpen: false, cover: false, peek: false, measures: 0 };
  // 一枚絵の導入（game-reveal.js）で絵だけを見せるとき、開いているメニューを閉じる（戻したときに開き直さない）
  state.closeMenu = function () { if (state.menuOpen) setMenu(false); };

  // メニュー（高さの小さい表示領域だけ表示。CSS）
  var menuBtn = kit.button('メニュー', function () { setMenu(!state.menuOpen); });
  menuBtn.classList.add('game-menu-btn');
  menuBtn.setAttribute('aria-haspopup', 'true');
  menuBtn.setAttribute('aria-expanded', 'false');
  menuBtn.setAttribute('aria-controls', 'game-menu-panel');
  var panel = document.createElement('div');
  panel.className = 'game-menu-panel';
  panel.id = 'game-menu-panel';
  panel.setAttribute('role', 'group');
  panel.setAttribute('aria-label', 'メニュー');
  panel.hidden = true;
  var btns = bar.querySelector('.kit-bar-buttons');
  btns.appendChild(menuBtn);
  bar.appendChild(panel);

  // 選択肢の層の「本文を見る／選択肢に戻る」
  var toggle = kit.button('本文を見る', function () { setPeek(!state.peek); });
  toggle.classList.add('game-choices-toggle');
  ui.play.appendChild(toggle);

  function setMenu(open) {
    open = !!open && state.compact && kit.s.screen === 'play';
    state.menuOpen = open;
    panel.hidden = !open;
    menuBtn.setAttribute('aria-expanded', String(open));
  }
  function setPeek(on) {
    state.peek = !!on;
    ui.play.classList.toggle('game-choices-peek', state.peek);
    toggle.textContent = state.peek ? '選択肢に戻る' : '本文を見る';
    toggle.setAttribute('aria-pressed', String(state.peek));
  }
  function clearChoiceLayer() {
    state.cover = false;
    ui.play.classList.remove('game-choices-cover');
    setPeek(false);
  }
  // 選択肢が人物の領域に入りきるか。入りきらなければ本文枠の上に重ねる
  function fitChoices() {
    clearChoiceLayer();
    if (!state.compact || !kit.s.choicesVisible || ui.choices.hidden) return;
    // 選択肢は領域の下側へ寄せて並べるので、入りきらない分は上へはみ出す（scrollHeight には出ない）。先頭の選択肢の上端で判定する
    var box = ui.choices.getBoundingClientRect(), first = ui.choices.firstElementChild;
    if (first && first.getBoundingClientRect().top < box.top - 0.5) {
      state.cover = true;
      ui.play.classList.add('game-choices-cover');
    }
  }

  // 操作の並び：高さの小さい表示領域ではメニューへまとめ、戻るときは元の順へ戻す
  function arrange(compact) {
    var nextChoice = ui.nextChoiceBtn;
    if (compact) {
      [nextChoice, ui.saveBtn, ui.menuBtn, ui.soundBtn].forEach(function (b) { if (b) panel.appendChild(b); });
    } else {
      setMenu(false);
      if (nextChoice) ui.page.after(nextChoice);
      [ui.autoBtn, ui.skipBtn, ui.saveBtn, ui.menuBtn, ui.soundBtn, menuBtn].forEach(function (b) { if (b) btns.appendChild(b); });
    }
  }

  function px(n) { return Math.round(n * 100) / 100 + 'px'; }
  var raf = 0;
  function measure() {
    raf = 0;
    var r = host.getBoundingClientRect();
    var w = Math.round(r.width), h = Math.round(r.height);
    if (!w || !h) return;
    state.measures += 1;
    var compact = h <= COMPACT_MAX_H, short = h <= SHORT_MAX_H;
    var changed = w !== state.w || h !== state.h || compact !== state.compact || short !== state.short;
    if (changed) {
      state.w = w; state.h = h;
      host.style.setProperty('--app-w', px(w));
      host.style.setProperty('--app-h', px(h));
      host.style.setProperty('--vh', px(h / 100));
      if (compact !== state.compact) { state.compact = compact; host.classList.toggle('game-compact', compact); arrange(compact); }
      if (short !== state.short) { state.short = short; host.classList.toggle('game-short', short); }
    }
    // 立ち絵の尺度：上端そろえの 165% で、顎（元画像の上から約 260px）が場面名と操作の行より上に入る大きさ。入らないときだけ一様に縮める
    var k = state.k;
    if (!compact) k = 1;
    else if (!ui.play.hidden) { // 作品画面を表示している間に測る（タイトル画面では操作の行の位置が出ない）
      k = 1;
      var rowTop = bar.getBoundingClientRect().top - r.top;
      if (rowTop > 0) k = Math.min(1, (rowTop - 2) / (1.65 * h * CHIN / 1280));
      k = Math.max(0.6, Math.round(k * 1000) / 1000);
    }
    if (changed || k !== state.k) { state.k = k; host.style.setProperty('--ph', px(h / 100 * (compact ? k : 1))); }
    fitChoices();
  }
  function schedule() { if (!raf) raf = requestAnimationFrame(measure); }
  if (typeof ResizeObserver === 'function') new ResizeObserver(schedule).observe(host);
  window.addEventListener('resize', schedule);
  window.addEventListener('orientationchange', schedule);
  window.addEventListener('pageshow', schedule);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) schedule(); });
  if (window.visualViewport) window.visualViewport.addEventListener('resize', schedule);

  // メニューを開いている間：メニューの外を押したら閉じるだけにする（本文の送り・選択の確定へ流さない）
  // メニューの項目を押して閉じた直後（ダブルタップ・ダブルクリックの2回目）は、本文枠・画面への入力を送りに使わない
  var closed = { at: -1e9, x: 0, y: 0, screen: '' };
  document.addEventListener('click', function (e) {
    var t = e.target;
    if (!state.menuOpen) {
      // 同じ位置へのすぐ後の2回目（400ms 以内・30px 以内・同じ画面）だけを止める。ほかの入力はそのまま通す
      var again = performance.now() - closed.at < 400 && Math.abs(e.clientX - closed.x) < 30 && Math.abs(e.clientY - closed.y) < 30 && kit.s.screen === closed.screen;
      if (again && t && t.closest && !t.closest('.kit-bar, .kit-choices, .kit-modal, .kit-title, .game-choices-toggle')) { e.preventDefault(); e.stopPropagation(); }
      return;
    }
    if (panel.contains(t)) { // 項目を押したら、その操作のあとで閉じる
      var x = e.clientX, y = e.clientY;
      setTimeout(function () { setMenu(false); closed = { at: performance.now(), x: x, y: y, screen: kit.s.screen }; }, 0);
      return;
    }
    if (menuBtn.contains(t)) return;
    e.preventDefault();
    e.stopPropagation();
    setMenu(false);
  }, true);
  window.addEventListener('keydown', function (e) {
    if (!state.menuOpen) return;
    var t = e.target;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setMenu(false); menuBtn.focus(); return; }
    if ((e.code === 'Space' || e.code === 'Enter') && !(t && t.closest && t.closest('button') && (panel.contains(t) || menuBtn.contains(t)))) {
      e.preventDefault(); e.stopPropagation(); setMenu(false);
    }
  }, true);

  // 画面の切り替え・選択肢の表示と確定・行の移動で、メニューと選択肢の層を整える
  function wrap(name, after) {
    var original = kit[name];
    if (typeof original !== 'function') return;
    kit[name] = function () { var out = original.apply(this, arguments); after(); return out; };
  }
  wrap('showChoices', function () { setMenu(false); fitChoices(); });
  wrap('goLine', function () { clearChoiceLayer(); schedule(); });
  wrap('showTitle', function () { setMenu(false); clearChoiceLayer(); });
  var opener = false; // モーダルをメニューの項目から開いたか
  wrap('openModal', function () { if (state.menuOpen || panel.contains(document.activeElement)) opener = true; setMenu(false); });
  // メニューの項目（セーブなど）から開いたモーダルを閉じたとき、フォーカスの戻り先が閉じたメニューの中なら、メニューのボタンへ戻す（キーボードで続けて操作できる）
  wrap('closeModal', function () {
    var back = function () {
      var a = document.activeElement;
      if (state.compact && panel.hidden && kit.s.screen === 'play' && opener && (!a || a === document.body || panel.contains(a) || ui.modal.contains(a))) menuBtn.focus();
    };
    back(); // ダイアログを閉じたときのフォーカスの戻り（開いた項目＝閉じたメニューの中）の直後に移す
    setTimeout(function () { back(); opener = false; }, 0);
  });
  wrap('refreshRotation', function () { if (kit.s.rotated) setMenu(false); schedule(); });

  measure();
})();
