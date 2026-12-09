// 章から始める（docs/04-system.md「2.12 章から始める」）。固定キットは変えず、作品側でタイトルのメニューを1つ足す。
// ・章の区切りは game.js の chapters。各章の最初の行に到達したとき、その時点の位置とフラグ（＝その章の開始状態）を記録する。
// ・記録は通常の保存（kit:<作品ID>:v1）とは別のキー（kit:<作品ID>:v1:chapters）に置く。キットの保存は知らない項目を書き戻さないため、
//   同じキーに混ぜると消える。自動セーブ・手動セーブ・既読・CG 解放には触れない（キットのまま）。
// ・同じ章へ別の経路で到達したら、新しい到達の開始状態で置き換える（位置とフラグが同じなら書き込まない）。章の途中では書かない。
// ・章から始めたときは、記録したフラグをそのまま使い、通常の読込と同じく行 ID から背景・立ち絵・一枚絵を揃える。AUTO・既読SKIP は止めて始める。
// ・この機能より前の保存からは、正確に分かる章だけを引き継ぐ（一度だけ）：
//   保存位置（自動・手動）がちょうど章の最初の行にあるもの（そのフラグを使う）と、
//   chapters の fromSeen の章（開始状態が既定のフラグに決まる章）で、その最初の行の既読があるもの。既読から選択の結果は推測しない。
(function () {
  'use strict';
  var kit = window.KIT, game = window.KIT_GAME, KS = window.KitSave;
  if (!kit || !game || !KS || !kit.ui || !Array.isArray(game.chapters) || typeof kit.goLine !== 'function') return;
  var ui = kit.ui;
  var MAIN_KEY = 'kit:' + game.id + ':v1';
  var KEY = MAIN_KEY + ':chapters';
  var CHAPTERS = game.chapters;
  var schema = KS.flagSchema(game);
  var byLine = {};
  CHAPTERS.forEach(function (c) { byLine[c.line] = c; });
  var hasOwn = function (o, k) { return Object.prototype.hasOwnProperty.call(o, k); };

  var state = window.GAME_CHAPTERS = {
    key: KEY, chapters: CHAPTERS, records: {}, legacy: false, imported: false, broken: false, starting: false,
    writes: 0, open: open, isReached: isReached,
  };

  // フラグは、すべての名前が定義どおりの値のときだけ使う（既定値で埋めない）
  function strictFlags(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var out = {};
    var names = Object.keys(game.flags || {});
    for (var i = 0; i < names.length; i++) {
      var n = names[i], d = game.flags[n], v = raw[n];
      if (!hasOwn(raw, n)) return null;
      if (d.type === 'enum' ? d.values.indexOf(v) < 0 : typeof v !== 'boolean') return null;
      out[n] = v;
    }
    return out;
  }

  // 記録の読み込み。形式が違う・壊れた記録は使わず、通常の保存には触れない。
  // 作品の版が違う記録は、フラグの定義が同じならそのまま、違えば game.js の migrations の flags で移す（移せなければ捨てる）。
  function readStore() {
    var text = null;
    try { text = localStorage.getItem(KEY); } catch (e) { text = null; }
    if (text === null) return null;
    var raw = null;
    try { raw = JSON.parse(text); } catch (e) { raw = null; }
    if (!raw || typeof raw !== 'object' || raw.v !== 1 || raw.game !== game.id || !raw.records || typeof raw.records !== 'object') {
      state.broken = true;
      try { if (localStorage.getItem(KEY + ':broken') === null) localStorage.setItem(KEY + ':broken', text); } catch (e) { /* 残せなくても通常の保存には触れない */ }
      return { records: {}, imported: false, legacy: false };
    }
    var sameSchema = KS.canon(raw.flagSchema) === KS.canon(schema);
    var mig = !sameSchema && typeof raw.dataVersion === 'string' && game.migrations && hasOwn(game.migrations, raw.dataVersion) ? game.migrations[raw.dataVersion] : null;
    var records = {};
    CHAPTERS.forEach(function (c) {
      var r = hasOwn(raw.records, c.id) ? raw.records[c.id] : null;
      if (!r || typeof r !== 'object' || r.at !== c.line) return;
      var flags = null;
      if (sameSchema) flags = strictFlags(r.flags);
      else if (mig && typeof mig.flags === 'function') {
        try { flags = strictFlags(mig.flags(JSON.parse(JSON.stringify(r.flags || {})), JSON.parse(JSON.stringify(raw.flagSchema || {})))); } catch (e) { flags = null; }
      }
      if (flags) records[c.id] = { at: c.line, flags: flags };
    });
    return { records: records, imported: raw.imported === true, legacy: raw.legacy === true };
  }

  function writeStore() {
    if (kit.s.saveMode === 'blocked') return false; // 通常の保存が移行できないときは、キットと同じく書かない
    var data = { v: 1, game: game.id, dataVersion: game.dataVersion, flagSchema: schema, imported: state.imported, legacy: state.legacy, records: state.records };
    try { localStorage.setItem(KEY, JSON.stringify(data)); state.writes += 1; return true; } catch (e) { return false; }
  }

  function sameRecord(a, b) { return !!a && !!b && a.at === b.at && KS.canon(a.flags) === KS.canon(b.flags); }

  // 章の最初の行に来たときの記録。位置とフラグが記録と同じなら書かない
  function record(c, flags) {
    var f = strictFlags(flags);
    if (!f) return;
    var next = { at: c.line, flags: f };
    if (sameRecord(state.records[c.id], next)) return;
    state.records[c.id] = next;
    writeStore();
  }

  function isReached(id) { return hasOwn(state.records, id); }

  // ----- 起動時：記録を読み、この機能より前の保存から正確に分かる章だけを一度引き継ぐ -----
  var stored = readStore();
  if (stored) { state.records = stored.records; state.imported = stored.imported; state.legacy = stored.legacy; }
  if (!state.imported && kit.s.saveMode !== 'blocked') {
    var added = 0;
    if (kit.s.saveMode !== 'empty') {
      state.legacy = true; // この機能より前のプレイがある（案内を出す）
      // 保存位置（キットが現在の版へ移したもの）が、ちょうど章の最初の行にあるもの
      [kit.s.auto].concat(kit.s.slots || []).forEach(function (p) {
        if (!p || typeof p.at !== 'string' || !hasOwn(byLine, p.at)) return;
        var c = byLine[p.at], f = strictFlags(p.flags);
        if (f && !isReached(c.id)) { state.records[c.id] = { at: c.line, flags: f }; added += 1; }
      });
      // 開始状態が既定のフラグに決まる章（fromSeen）は、最初の行の既読（本文の版を問わない）から
      var rawMain = null;
      try { rawMain = JSON.parse(localStorage.getItem(MAIN_KEY)); } catch (e) { rawMain = null; }
      var seenIds = {};
      (rawMain && Array.isArray(rawMain.seen) ? rawMain.seen : []).forEach(function (k) { if (typeof k === 'string' && k.indexOf('#') > 0) seenIds[k.slice(0, k.indexOf('#'))] = true; });
      kit.s.seen.forEach(function (k) { seenIds[k.slice(0, k.indexOf('#'))] = true; });
      CHAPTERS.forEach(function (c) {
        if (c.fromSeen && seenIds[c.line] && !isReached(c.id)) { state.records[c.id] = { at: c.line, flags: KS.cleanFlags(game, {}) }; added += 1; }
      });
    }
    state.imported = true;
    if (added || state.legacy) writeStore();
  }

  // ----- 到達の記録：キットの行の移動（通常の送り・選択・読込・次の選択肢まで）を包む -----
  var originalGoLine = kit.goLine;
  kit.goLine = function (lineId) {
    var out = originalGoLine.apply(this, arguments);
    if (!state.starting && hasOwn(byLine, lineId) && this.s.screen === 'play' && this.s.lineId === lineId) record(byLine[lineId], this.s.flags);
    return out;
  };

  // ----- 画面 -----
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }

  var titleBtn = kit.button('章から始める', function () { open(); });
  titleBtn.classList.add('game-chapter-open');
  ui.contBtn.after(titleBtn);
  ui.chapterBtn = titleBtn;

  function open() {
    kit.openModal('章から始める');
    var body = ui.modalBody;
    body.textContent = '';
    var reached = CHAPTERS.filter(function (c) { return isReached(c.id); });
    var box = el('div', 'game-chapters');
    if (!reached.length) {
      box.append(el('p', 'game-chapter-note', 'まだ選べる章はありません。物語を進めると、通った章から始められるようになります。'));
    } else {
      box.append(el('p', 'game-chapter-note', 'その章へ最後に進んだときの選択内容を引き継ぎます。'));
    }
    if (state.legacy && reached.length < CHAPTERS.length) {
      box.append(el('p', 'game-chapter-note', '章の開始状態は、この機能を追加したあとのプレイから記録されます。'));
    }
    var list = el('div', 'game-chapter-list');
    CHAPTERS.forEach(function (c, i) {
      var b = el('button', 'kit-btn game-chapter');
      b.type = 'button';
      if (isReached(c.id)) {
        b.textContent = c.title;
        b.addEventListener('click', function () { choose(c); });
      } else {
        b.textContent = '未到達';
        b.disabled = true;
        b.classList.add('locked');
      }
      list.append(b);
    });
    box.append(list);
    box.append(kit.button('タイトルへ戻る', function () { kit.closeModal(); }));
    body.append(box);
    var first = list.querySelector('button:not([disabled])');
    if (first) first.focus();
  }

  // つづきからの位置（自動セーブ）があるときは、置き換わることを伝えてから始める（取り消せる）
  function choose(c) {
    if (!kit.s.auto) return start(c);
    var body = ui.modalBody;
    body.textContent = '';
    var box = el('div', 'game-chapters game-chapter-confirm');
    box.append(el('p', 'game-chapter-name', c.title));
    box.append(el('p', 'game-chapter-note', 'この章の冒頭から始めます。「つづきから」の位置は、ここから始めるプレイで置き換わります。'));
    var go = kit.button('この章から始める', function () { start(c); });
    go.classList.add('game-chapter-start');
    box.append(go, kit.button('章の一覧へ戻る', function () { open(); }));
    body.append(box);
    go.focus();
  }

  function start(c) {
    var r = state.records[c.id];
    if (!r) return open();
    state.starting = true;
    try {
      kit.closeModal();
      kit.stopTimers();
      kit.s.flags = Object.assign({}, r.flags);
      kit.enterPlay(r.at, { jump: true, instant: true });
    } finally {
      state.starting = false;
    }
    kit.notify('「' + c.title + '」から始めました。');
  }
})();
