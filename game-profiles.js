// 登場人物紹介（docs/04-system.md「2.13 登場人物紹介」）。優勝エンド（E5）の到達後に、タイトルから開けるクリア特典。固定キットは変えず、作品側で足す。
// ・紹介文・並び・立ち絵の指定の正本は game.js の profiles。ここでは画面と操作だけを扱う。
// ・解放の条件：E5 の終了画面の行（game-ending.js の E5 の締めの行 c36-022）の既読が、現在の本文のハッシュで保存にあること。
//   専用の解放の記録は作らない（キットの既読がそのまま到達の記録になる。機能の追加前に E5 の終了画面まで読んだ保存も対象）。
//   ほかのエンド・ほかの行の既読・CG の解放からは推測しない。
// ・閲覧は保存に何も書かない（自動セーブ・手動セーブ・既読・CG の解放・章の記録・設定に触れない）。
// ・未解放のときは、タイトルの項目を「？？？」の押せないボタンにし、人物名・紹介文・立ち絵を画面に作らない。open() を直接呼んでも開かない。
// ・画面は作品側の <dialog>（showModal）。Esc・「タイトルへ戻る」で閉じ、開いたボタンへフォーカスを戻す。←→ キーで前後へ移る（循環しない）。
// ・立ち絵は本編の配置・倍率の指定（.kit-portrait-img）を使わず、紹介画面の枠に、描かれた範囲（透明な余白を除いた範囲）を合わせて表示する。画像は加工しない。
(function () {
  'use strict';
  var kit = window.KIT, game = window.KIT_GAME, V = window.KitValidate, endings = window.GAME_ENDING_LINES;
  if (!kit || !game || !V || !kit.ui || !Array.isArray(game.profiles) || !endings) return;
  var ui = kit.ui;
  var PROFILES = game.profiles;
  var E5_LINE = Object.keys(endings).filter(function (id) { return endings[id].ending === 'E5'; })[0];
  // 立ち絵の描かれた範囲（元画像 859×1280 の中の左・上・右・下。透明な余白を除いた範囲）。紹介画面の枠に合わせる計算に使う
  var DRAWN = {
    'hirano-game-uniform-normal.webp': [266, 44, 608, 1230],
    'misora-game-uniform-normal.webp': [248, 26, 661, 1264],
    'oyama-game-uniform-normal.webp': [187, 75, 662, 1267],
    'nakata-game-uniform-normal.webp': [176, 31, 707, 1258],
    'sasaki-game-uniform-normal.webp': [158, 31, 601, 1261],
    'hiyori-jersey-normal.webp': [257, 57, 592, 1246],
    'kawamoto-casual-normal.webp': [214, 19, 706, 1261],
    'saito-game-uniform-normal.webp': [237, 15, 609, 1268],
    'gen-casual-normal.webp': [173, 44, 719, 1261],
  };
  var PAD = 12; // 描かれた範囲の周りに残す余白（元画像の px）

  var state = window.GAME_PROFILES = { index: 0, opened: 0, isUnlocked: isUnlocked, open: open, close: close, e5Line: E5_LINE };

  function isUnlocked() {
    var e = E5_LINE && kit.byId.get(E5_LINE);
    return !!e && kit.s.seen.has(E5_LINE + '#' + V.hashLine(e.line));
  }

  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }

  // ----- タイトルの項目（「CG鑑賞」の次） -----
  var titleBtn = kit.button('？？？', function () { open(); });
  titleBtn.classList.add('game-profiles-open');
  var cgBtn = [].slice.call(ui.title.querySelectorAll('.kit-btn')).filter(function (b) { return b.textContent === 'CG鑑賞'; })[0];
  if (cgBtn) cgBtn.after(titleBtn); else (ui.title.querySelector('.game-title-menu') || ui.title).appendChild(titleBtn);
  ui.profilesBtn = titleBtn;

  function refreshTitle() {
    var on = isUnlocked();
    titleBtn.textContent = on ? '登場人物紹介' : '？？？';
    titleBtn.disabled = !on;
    if (on) titleBtn.removeAttribute('aria-label'); else titleBtn.setAttribute('aria-label', '未解放の項目');
  }
  var originalShowTitle = kit.showTitle;
  kit.showTitle = function () { var out = originalShowTitle.apply(this, arguments); refreshTitle(); return out; };
  refreshTitle();

  // ----- 紹介画面 -----
  var dlg = null, parts = null;

  function build() {
    dlg = el('dialog', 'game-profiles');
    dlg.setAttribute('aria-labelledby', 'game-profiles-heading');
    var top = el('div', 'game-profiles-top');
    var h = el('h2', 'game-profiles-heading', '登場人物紹介'); h.id = 'game-profiles-heading';
    var back = kit.button('タイトルへ戻る', function () { close(); });
    back.classList.add('game-profiles-back');
    top.append(h, back);
    var figure = el('div', 'game-profiles-portrait');
    var img = el('img', 'game-profiles-img'); img.alt = ''; img.decoding = 'async';
    figure.append(img);
    var card = el('section', 'game-profiles-card');
    var name = el('h3', 'game-profiles-name');
    var text = el('div', 'game-profiles-text');
    text.tabIndex = 0; // キーボードでも紹介文をスクロールできる
    text.setAttribute('role', 'region');
    var para = el('p');
    text.append(para);
    card.append(name, text);
    var nav = el('div', 'game-profiles-nav');
    var prev = kit.button('前へ', function () { go(state.index - 1); });
    var pos = el('span', 'game-profiles-pos');
    pos.setAttribute('aria-live', 'polite');
    var next = kit.button('次へ', function () { go(state.index + 1); });
    prev.classList.add('game-profiles-prev'); next.classList.add('game-profiles-next');
    nav.append(prev, pos, next);
    dlg.append(top, figure, card, nav);
    kit.host.appendChild(dlg);
    // Esc（dialog の cancel）：閉じてフォーカスを戻す
    dlg.addEventListener('cancel', function (e) { e.preventDefault(); close(); });
    dlg.addEventListener('keydown', function (e) {
      if (e.repeat && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { e.preventDefault(); return; }
      if (e.key === 'ArrowLeft') { e.preventDefault(); go(state.index - 1); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); go(state.index + 1); }
    });
    parts = { img: img, name: name, text: text, para: para, prev: prev, next: next, pos: pos, back: back };
  }

  function show(i) {
    var p = PROFILES[i];
    var src = game.assets.portraits[p.portrait.char][p.portrait.expr];
    var d = DRAWN[src.split('/').pop()] || [0, 0, 859, 1280];
    var img = parts.img;
    img.style.setProperty('--dw', String(d[2] - d[0] + PAD * 2));
    img.style.setProperty('--dh', String(d[3] - d[1] + PAD * 2));
    img.style.setProperty('--cx', String((d[0] + d[2]) / 2));
    img.style.setProperty('--cy', String((d[1] + d[3]) / 2));
    img.src = src;
    parts.name.textContent = p.name;
    parts.para.textContent = p.text;
    parts.text.setAttribute('aria-label', p.name + 'の紹介文');
    parts.text.scrollTop = 0;
    parts.pos.textContent = (i + 1) + ' / ' + PROFILES.length;
    parts.prev.disabled = i === 0;
    parts.next.disabled = i === PROFILES.length - 1;
  }

  // 前後へ移る。先頭・末尾では止まる（循環しない）。押したボタンが無効になったら、反対側のボタンへフォーカスを移す
  function go(i) {
    if (!dlg || !dlg.open || i < 0 || i >= PROFILES.length || i === state.index) return;
    state.index = i;
    show(i);
    var a = document.activeElement;
    if (a === parts.prev && parts.prev.disabled) parts.next.focus();
    else if (a === parts.next && parts.next.disabled) parts.prev.focus();
  }

  function open() {
    if (!isUnlocked() || kit.s.screen !== 'title' || kit.isModalOpen()) return false;
    if (!dlg) build();
    if (dlg.open) return true;
    state.index = 0;
    show(0);
    dlg.showModal();
    state.opened += 1;
    parts.next.focus();
    return true;
  }

  function close() {
    if (!dlg || !dlg.open) return;
    dlg.close();
    if (!titleBtn.disabled) titleBtn.focus();
  }

  // タイトル以外へ移るとき（読込など）は閉じる
  var originalEnterPlay = kit.enterPlay;
  kit.enterPlay = function () { if (dlg && dlg.open) dlg.close(); return originalEnterPlay.apply(this, arguments); };
})();
