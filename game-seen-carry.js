// 改名による既読の引き継ぎ（docs/02-characters-and-timeline.md「2」、docs/04-system.md「7. 既読」）。固定キットは変えず、作品側で起動直後に一度だけ行う。
// キットの既読は「行 ID＋本文のハッシュ」で判定し、本文が変わった行の既読は読込時に捨てる（未読に戻る）。
// 人物名の変更（2026年12月：新庄柔斗 → 斎藤柔斗）は表記だけの変更で、行の意味は同じなので、旧い表記の本文で既読だった行は既読のまま引き継ぐ。
// ・ブラウザに残っている保存（キットが読み込んだ元の文字列）の既読から、旧表記の本文のハッシュと一致するものだけを、現在の本文の既読として加える。
// ・行 ID・フラグ・保存位置・一枚絵の解放はもともと変わらないので、ここでは扱わない。移行できない保存（blocked）には書き込まない。
(function () {
  'use strict';
  var RENAMES = [{ from: '新庄', to: '斎藤' }];
  var kit = window.KIT, game = window.KIT_GAME, V = window.KitValidate;
  if (!kit || !game || !V || !kit.s || kit.s.saveMode === 'blocked' || kit.s.saveMode === 'empty') return;
  var raw = null;
  try { raw = JSON.parse(localStorage.getItem('kit:' + game.id + ':v1')); } catch (e) { raw = null; }
  if (!raw || !Array.isArray(raw.seen) || !raw.seen.length) return;
  var old = new Set(raw.seen);
  var added = 0;
  Object.keys(game.scenes).forEach(function (k) {
    game.scenes[k].lines.forEach(function (line) {
      var now = line.id + '#' + V.hashLine(line);
      if (kit.s.seen.has(now)) return;
      RENAMES.forEach(function (r) {
        if (line.text.indexOf(r.to) < 0) return;
        var before = { id: line.id, speaker: line.speaker, text: line.text.split(r.to).join(r.from) };
        if (old.has(line.id + '#' + V.hashLine(before))) { kit.s.seen.add(now); added += 1; }
      });
    });
  });
  window.GAME_SEEN_CARRY = { added: added };
  if (added) kit.persist();
})();
