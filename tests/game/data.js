// 『きみのための甲子園』の作品データの試験（ブラウザ不要）。
// 確かめること：固定版の検証に通る、作品IDと版、全編の本文・選択肢・分岐がシナリオ資料（docs/scenario/）と一致する、
// 話者・素材・演出がすべて定義済みで実在する、初練習の両経路が合流する、参照がすべて相対パスである。
// 立ち絵：素材一覧と実ファイルが1対1、35枚が透過WebP・859×1,280px、5-2〜5-12 の配置が決めたとおりで、場面をまたいで残らない。
'use strict';
const fs = require('fs');
const path = require('path');
const { check, section, summary } = require('../lib/check');

const ROOT = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

// 作品データは、ブラウザと同じく window.KIT_GAME へ代入する形で読む（試験用の読み込み。エンジンは eval を使わない）
const w = {};
new Function('window', read('game.js'))(w);
const G = w.KIT_GAME;

// シナリオ資料（docs/scenario/*.md）。本文欄は tests/game/scenario-docs.js が game.js から作る。
// 照合は二通り：(1) 作り直した結果と資料が一字一句同じ（選択肢・分岐・合流の表記も含む）、
// (2) 資料の本文欄を読み戻した各行（話者｜本文）が、作品データの各場面の行と同じ（下の各場面の確認）。
const SCENARIO = require('./scenario-docs');
const SCENARIO_DIR = path.join(ROOT, 'docs', 'scenario');
const SCENARIO_FILES = fs.readdirSync(SCENARIO_DIR).filter((f) => f.endsWith('.md'));
const SCENARIO_TEXT = SCENARIO_FILES.map((f) => fs.readFileSync(path.join(SCENARIO_DIR, f), 'utf8')).join('\n');
function docEntries(key) {
  const m = SCENARIO_TEXT.match(new RegExp('<!-- scene: ' + key + ' -->\\n([\\s\\S]*?)\\n<!-- /scene: ' + key + ' -->'));
  if (!m) return [];
  const out = [];
  let cur = null;
  for (const l of m[1].split('\n')) {
    const head = l.match(/^`([a-z0-9-]+)`　(.*)$/);
    if (head) { cur = { id: head[1], raw: [head[2]] }; out.push(cur); continue; }
    if (cur && l !== '' && cur.raw[cur.raw.length - 1].endsWith('\\')) { cur.raw.push(l); continue; }
    cur = null;
  }
  return out.map((e) => ({ id: e.id, body: e.raw.map((r, i) => (i < e.raw.length - 1 ? r.slice(0, -1) : r)).join('\n').replace(/\\([\\`*_<>\[\]|])/g, '$1') }));
}
const docScene = (key) => docEntries(key).map((e) => e.body);
const docSections = (keys) => keys.map((k) => docScene(k).join('\n\n'));
// docs/ の下の Markdown（サブフォルダを含む）。リポジトリ直下からの相対パス
const DOCS_MD = (function walk(dir) {
  return fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(dir + '/' + e.name) : e.name.endsWith('.md') ? [dir + '/' + e.name] : []);
})('docs');

// 検証は、キットの固定版（kit/releases/0.1.0）で行う。エンジン側の複製は使わない。
const V = require(path.join(ROOT, 'kit', 'releases', '0.1.0', 'validate.js'));

section('固定版による作品データの検証');
const v = V.validateGame(G);
check('固定版の検証に通る', v.ok, v.errors.join(' / '));

section('作品の識別子・版');
check('作品IDは novelgame02-koshien', G.id === 'novelgame02-koshien', G.id);
check('作品名は きみのための甲子園', G.title === 'きみのための甲子園', G.title);
check('作品データの版は 2026.12-5（2年目5月の練習試合を組み替え、前夜と挨拶・決勝前の行を削除）', G.dataVersion === '2026.12-5', G.dataVersion);
check('使うキットの版は 0.1.0', G.kit === '0.1.0', G.kit);
const kitJs = read('kit/releases/0.1.0/kit.js');
const kitVersion = (kitJs.match(/const KIT_VERSION = '([^']+)'/) || [])[1];
check('固定版 kit.js の版も 0.1.0', kitVersion === '0.1.0', kitVersion);
check('開始位置は opening-ground の c01-001', G.start.scene === 'opening-ground' && G.start.line === 'c01-001');
const oldGame = { ...G, dataVersion: '2026.10-1', flags: {} };
const saves = require('../../kit/releases/0.1.0/save.js');
const oldRecord = { v: 1, game: G.id, dataVersion: oldGame.dataVersion,
  flagSchema: saves.flagSchema(oldGame), auto: { at: 'c01-001', flags: {}, dataVersion: oldGame.dataVersion },
  slots: [{ at: 'c28-017', flags: {}, dataVersion: oldGame.dataVersion }], seen: [] };
const migrated = saves.assess(G, oldRecord, JSON.stringify(oldRecord));
check('旧版の自動・手動保存の位置を維持し、新しい判定はすべて未成立になる',
  migrated.mode === 'migrated' && migrated.record.auto?.at === 'c01-001' && migrated.record.slots[0]?.at === 'c28-017' &&
  [migrated.record.auto, migrated.record.slots[0]].every(p => Object.values(p.flags).every(v => v === false)));
const ryuseiVersion = { ...G, dataVersion: '2026.11-1', flags: { ryuseiPrep: G.flags.ryuseiPrep, ryuseiRecovery: G.flags.ryuseiRecovery } };
const ryuseiRecord = { ...oldRecord, dataVersion: ryuseiVersion.dataVersion, flagSchema: saves.flagSchema(ryuseiVersion),
  auto: { at: 'c30-025', flags: { ryuseiPrep: false, ryuseiRecovery: true }, dataVersion: ryuseiVersion.dataVersion }, slots: [] };
const ryuseiMigrated = saves.assess(G, ryuseiRecord, JSON.stringify(ryuseiRecord));
check('甲子園1回戦の旧版保存から龍成戦の選択と保存位置を引き継ぐ',
  ryuseiMigrated.mode === 'migrated' && ryuseiMigrated.record.auto?.at === 'c30-025' &&
  ryuseiMigrated.record.auto.flags.ryuseiRecovery === true &&
  !ryuseiMigrated.record.auto.flags.konanPrep && !ryuseiMigrated.record.auto.flags.konanRecovery);
const konanFlags = { ryuseiPrep: false, ryuseiRecovery: true, konanPrep: true, konanRecovery: false };
const konanVersion = { ...G, dataVersion: '2026.11-2', flags: Object.fromEntries(Object.keys(konanFlags).map(k => [k, G.flags[k]])) };
const konanRecord = { ...oldRecord, dataVersion: konanVersion.dataVersion, flagSchema: saves.flagSchema(konanVersion),
  auto: { at: 'c31i-007', flags: konanFlags, dataVersion: konanVersion.dataVersion }, slots: [] };
const konanMigrated = saves.assess(G, konanRecord, JSON.stringify(konanRecord));
check('港南工業戦の旧版保存から両試合の選択と保存位置を引き継ぐ',
  konanMigrated.mode === 'migrated' && konanMigrated.record.auto?.at === 'c31i-007' &&
  Object.entries(konanFlags).every(([k, v]) => konanMigrated.record.auto.flags[k] === v) &&
  konanMigrated.record.auto.flags.aotakePrep === false && konanMigrated.record.auto.flags.aotakeRecovery === false);
const aotakeFlags = { ...konanFlags, aotakePrep: false, aotakeRecovery: true };
const aotakeVersion = { ...G, dataVersion: '2026.11-3', flags: Object.fromEntries(Object.keys(aotakeFlags).map(k => [k, G.flags[k]])) };
const aotakeRecord = { ...oldRecord, dataVersion: aotakeVersion.dataVersion, flagSchema: saves.flagSchema(aotakeVersion),
  auto: { at: G.scenes['aotake-win'].lines.at(-1).id, flags: aotakeFlags, dataVersion: aotakeVersion.dataVersion }, slots: [] };
const aotakeMigrated = saves.assess(G, aotakeRecord, JSON.stringify(aotakeRecord));
check('準決勝の旧版保存から選択と保存位置を引き継ぐ',
  aotakeMigrated.mode === 'migrated' && aotakeMigrated.record.auto?.at === aotakeRecord.auto.at &&
  Object.entries(aotakeFlags).every(([k, v]) => aotakeMigrated.record.auto.flags[k] === v) &&
  aotakeMigrated.record.auto.flags.teireiPrep === false && aotakeMigrated.record.auto.flags.teireiRecovery === false);
check('最初の分岐は勝敗フラグを変えない', G.scenes['practice-start'].choices.every(c => !c.set));

section('場面と行');
const scenes = Object.keys(G.scenes);
const scene = G.scenes['opening-ground'];
check('最初の場面の案内は 1年目・春の朝｜鳳翔グラウンド', scene.title === '1年目・春の朝｜鳳翔グラウンド', scene.title);
check('冒頭の次は初練習へ進む', !scene.choices && scene.next === 'practice-start');
check('冒頭は 23 行のまま', scene.lines.length === 23, String(scene.lines.length));
const lines = scene.lines;
const ids = lines.map((l) => l.id);
const allLines = scenes.flatMap((key) => G.scenes[key].lines);
const allIds = allLines.map(l => l.id);
check('行IDは c01-001 から c01-023 まで、順番どおり', ids.every((id, i) => id === 'c01-' + String(i + 1).padStart(3, '0')), ids.join(','));
check('行IDは作品全体で一意', new Set(allIds).size === allIds.length);
check('行IDは英小文字・数字・ハイフンで40字以内', allIds.every((id) => /^[a-z0-9][a-z0-9-]{0,39}$/.test(id)));

// シナリオ資料の冒頭の場面（行ID・話者・本文・順番）が作品データと一致する（作品データと資料のずれを防ぐ）
const rows = docEntries('opening-ground');
check('シナリオ資料の冒頭の場面も 23 行', rows.length === 23, String(rows.length));
const mismatch = [];
lines.forEach((l, i) => {
  const r = rows[i];
  if (!r || r.id !== l.id || r.body !== (l.speaker ? G.speakers[l.speaker] + '｜' : '') + l.text) mismatch.push(l.id);
});
check('本文・話者・行IDが docs/scenario/01-first-spring.md の冒頭の場面と一致する', mismatch.length === 0, mismatch.join(', '));

section('全編のシナリオ資料');
{
  const r = SCENARIO.compare(G);
  check('全 ' + Object.keys(G.scenes).length + ' 場面が、シナリオ資料のどれか1か所に1回だけ置かれている（目印の対応も正しい）', r.problems.length === 0, r.problems.join(' / '));
  check('シナリオ資料の本文欄（本文・話者・行ID・選択肢・フラグ・条件・分岐先・合流）が game.js から作り直したものと一字一句同じ', r.stale.length === 0, r.stale.join(', ') + (r.stale.length ? '（node tests/game/scenario-docs.js --write）' : ''));
  const bad = Object.keys(G.scenes).filter((k) => JSON.stringify(docEntries(k).map((e) => [e.id, e.body])) !== JSON.stringify(G.scenes[k].lines.map((l) => [l.id, (l.speaker ? G.speakers[l.speaker] + '｜' : '') + l.text])));
  check('資料の本文欄を読み戻すと、全場面の全行（行ID・話者・本文・順番）が作品データと同じ', bad.length === 0, bad.join(', '));
  const ends = Object.keys(G.scenes).filter((k) => !G.scenes[k].next && !G.scenes[k].choices);
  check('結末の場面（次も選択肢もない5場面）は、すべて docs/scenario/07-endings.md にある', ends.length === 5 && ends.every((k) => r.placement.get(k) === '07-endings.md'), ends.map((k) => k + ':' + r.placement.get(k)).join(','));
  check('シナリオ資料の一覧（docs/scenario/README.md）が、全シナリオ資料へリンクしている', SCENARIO_FILES.filter((f) => f !== 'README.md').every((f) => read('docs/scenario/README.md').includes('](' + f + ')')));
}

check('話者なしの行は地の文として、話者名を持たない', lines.filter((l) => !l.speaker).every((l) => l.speaker === undefined));

section('初練習の選択肢と合流');
const start = G.scenes['practice-start'];
const choices = start.choices || [];
check('練習参加時に内野か外野を選ぶ', choices.length === 2 && choices[0].text === '内野のノックに混じる' && choices[1].text === '外野の返球に混じる');
check('二つの選択肢はそれぞれ別の練習を読める', choices[0]?.to === 'practice-infield' && choices[1]?.to === 'practice-outfield');
check('両方の練習から翌日への共通部分に進む', choices.length === 2 && choices.every(c => G.scenes[c.to]?.next === 'practice-end'));
const end = G.scenes['practice-end'];
check('合流後は「記録する1年生」へ進む', end.next === 'scorer-first' && !end.choices);
const sections = docSections(['practice-start', 'practice-infield', 'practice-outfield', 'practice-end']);
const practiceKeys = ['practice-start', 'practice-infield', 'practice-outfield', 'practice-end'];
const practiceMismatch = [];
for (const [i, key] of practiceKeys.entries()) {
  const fromDoc = (sections[i] || '').trim().split(/\n\n+/).filter(p => p && !p.startsWith('**選択肢'));
  const fromGame = G.scenes[key].lines.map(l => (l.speaker ? G.speakers[l.speaker] + '｜' : '') + l.text);
  if (JSON.stringify(fromDoc) !== JSON.stringify(fromGame)) practiceMismatch.push(key);
}
check('初練習の本文と話者が docs/scenario/01-first-spring.md と一致する', practiceMismatch.length === 0, practiceMismatch.join(', '));

section('記録する1年生');
const scorer = G.scenes['scorer-first'];
const scorerDoc = docScene('scorer-first');
const scorerLines = scorer.lines.map(l => (l.speaker ? G.speakers[l.speaker] + '｜' : '') + l.text);
check('本文と話者がシナリオ資料（docs/scenario/）と一致する：scorer', JSON.stringify(scorerDoc) === JSON.stringify(scorerLines));
check('記録する1年生の次は美空の登場へ進む', scorer.next === 'coach-arrival' && !scorer.choices);

section('美空の登場');
const arrival = G.scenes['coach-arrival'];
const arrivalDoc = docScene('coach-arrival');
const arrivalLines = arrival.lines.map(l => (l.speaker ? G.speakers[l.speaker] + '｜' : '') + l.text);
check('本文と話者がシナリオ資料（docs/scenario/）と一致する：coach-arrival', JSON.stringify(arrivalDoc) === JSON.stringify(arrivalLines));
check('美空の登場の次は「優勝と結婚」へ進む', arrival.next === 'marriage-start' && !arrival.choices);

section('優勝と結婚');
const marriage = G.scenes['marriage-start'];
const marriageChoices = marriage.choices || [];
check('大山本人と先輩のどちらに聞くか選べる',
  marriageChoices.length === 2 && marriageChoices[0].text === '大山に聞く' && marriageChoices[0].to === 'marriage-oyama' &&
  marriageChoices[1].text === '先輩に聞く' && marriageChoices[1].to === 'marriage-senpai');
check('どちらから聞いても明日の練習の話へ合流し、幕間へ進む',
  marriageChoices.length === 2 && marriageChoices.every(c => G.scenes[c.to]?.next === 'marriage-end') &&
  G.scenes['marriage-end'].next === 'after-ten-more' && !G.scenes['marriage-end'].choices);
const marriageDoc = docSections(['marriage-start', 'marriage-oyama', 'marriage-senpai', 'marriage-end']);
const marriageKeys = ['marriage-start', 'marriage-oyama', 'marriage-senpai', 'marriage-end'];
const marriageMismatch = marriageKeys.filter((key, i) => {
  const expected = (marriageDoc[i] || '').trim().split(/\n\n+/).filter(p => p && !p.startsWith('**選択肢'));
  const actual = G.scenes[key].lines.map(l => (l.speaker ? G.speakers[l.speaker] + '｜' : '') + l.text);
  return JSON.stringify(expected) !== JSON.stringify(actual);
});
check('本文と話者がシナリオ資料（docs/scenario/）と一致する：victory-and-marriage', marriageMismatch.length === 0, marriageMismatch.join(', '));
{
  const sl = G.scenes['marriage-senpai'].lines;
  const ix = (id) => sl.findIndex((l) => l.id === id);
  const tx = (id) => sl[ix(id)]?.text || '';
  check('先輩に聞く：いつ知ったか → 上の代から聞いた → 結婚の話で練習に身が入る → 先輩も本気（監督に選ばれるのは俺）の順。噂の条件はエース説と決勝で活躍した選手説のまま、どちらにも決めない',
    ['c05s-002', 'c05s-005', 'c05s-006', 'c05s-007', 'c05s-008a', 'c05s-008b', 'c05s-011', 'c05s-013', 'c05s-013a', 'c05s-013b', 'c05s-014'].every((id, i, a) => ix(id) >= 0 && (i === 0 || ix(a[i - 1]) < ix(id)))
    && /^上の代。/.test(tx('c05s-005')) && /練習に身が入らないわけないだろ/.test(tx('c05s-007'))
    && sl[ix('c05s-008b')].speaker === 'senpai' && /監督に選ばれるのは俺だと思ってる/.test(tx('c05s-008b'))
    && sl[ix('c05s-011')].speaker === 'other_senpai' && /決勝で一番働いたやつ/.test(tx('c05s-011')) && /^エースだよ。/.test(tx('c05s-013'))
    && !sl.some((l) => /約束した|約束して/.test(l.text)));
  check('先輩に聞く：「だから明日もやるんだよ。」で終わり、合流後に先輩が大山の練習相手を申し出る（c05e-002）',
    sl[ix('c05s-013a')].speaker === 'other_senpai' && /大山に打たれてた/.test(tx('c05s-013a')) && sl[ix('c05s-013b')].speaker === 'senpai' && tx('c05s-013b') === 'だから明日もやるんだよ。'
    && G.scenes['marriage-senpai'].next === 'marriage-end' && /打席に立ってやる/.test(G.scenes['marriage-end'].lines.find((l) => l.id === 'c05e-002').text));
}

section('あと10本／指導の出所');
check('幕間のあとにバント守備へ進む', G.scenes['after-ten-more'].next === 'coaching-start');
const coachingChoices = G.scenes['coaching-start'].choices || [];
check('平野が先に誰に聞くか、去年の守備の記録を見るかを選べる',
  coachingChoices.length === 2 &&
  coachingChoices[0].text === '指示の意味を聞く' && coachingChoices[0].to === 'coaching-ask' &&
  coachingChoices[1].text === '去年の守備の記録を見返す' && coachingChoices[1].to === 'coaching-notes');
{
  const cl = G.scenes['coaching-start'].lines.map((l) => l.id);
  const tx = (id) => G.scenes['coaching-start'].lines.find((l) => l.id === id).text;
  check('守備のファイル（c06-002a〜c06-002d）：誰が取り誰が入るかの図、送球がそれたときの後ろ、間に合う塁で1人を確実に取る、失敗を大きくしない動き。記録の地の文（c06-002）のあと、最初のバント（c06-003）の前',
    ['c06-001', 'c06-002', 'c06-002a', 'c06-002b', 'c06-002c', 'c06-002d', 'c06-003'].every((id, i, a) => i === 0 || cl.indexOf(a[i - 1]) < cl.indexOf(id))
    && /誰が球を取り、誰がベースへ入るのか/.test(tx('c06-002a')) && /矢印/.test(tx('c06-002a')) && /送球がそれたときに誰が後ろへ回るか/.test(tx('c06-002b'))
    && /間に合う塁で1人を確実に取る/.test(tx('c06-002c')) && /失敗を大きくしないための動き/.test(tx('c06-002c'))
    && !G.scenes['coaching-start'].lines.some((l) => /合理性|基本に忠実/.test(l.text)));
}
check('どちらの調べ方でも美空に問いかけ、外周50周へ進む',
  coachingChoices.length === 2 && coachingChoices.every(c => G.scenes[c.to]?.next === 'coaching-end') &&
  G.scenes['coaching-end'].next === 'fifty-laps' && !G.scenes['coaching-end'].choices);
const coachingDoc = docSections(['after-ten-more', 'coaching-start', 'coaching-ask', 'coaching-notes', 'coaching-end']);
const coachingKeys = ['after-ten-more', 'coaching-start', 'coaching-ask', 'coaching-notes', 'coaching-end'];
const coachingMismatch = coachingKeys.filter((key, i) => {
  const expected = (coachingDoc[i] || '').trim().split(/\n\n+/).filter(p => p && !p.startsWith('**選択肢'));
  const actual = G.scenes[key].lines.map(l => (l.speaker ? G.speakers[l.speaker] + '｜' : '') + l.text);
  return JSON.stringify(expected) !== JSON.stringify(actual);
});
check('本文と話者がシナリオ資料（docs/scenario/）と一致する：source-of-coaching', coachingMismatch.length === 0, coachingMismatch.join(', '));

section('外周50周');
const laps = G.scenes['fifty-laps'];
const lapsDoc = docScene('fifty-laps');
const lapsLines = laps.lines.map(l => (l.speaker ? G.speakers[l.speaker] + '｜' : '') + l.text);
check('本文と話者がシナリオ資料（docs/scenario/）と一致する：fifty-laps', JSON.stringify(lapsDoc) === JSON.stringify(lapsLines));
check('外周50周から美空との会話へ進む', laps.next === 'convenient-scorer' && !laps.choices);

section('便利な部員、特別な相手');
const convenient = G.scenes['convenient-scorer'];
const convenientDoc = docScene('convenient-scorer');
const convenientLines = convenient.lines.map(l => (l.speaker ? G.speakers[l.speaker] + '｜' : '') + l.text);
check('本文と話者がシナリオ資料（docs/scenario/）と一致する：convenient-scorer', JSON.stringify(convenientDoc) === JSON.stringify(convenientLines));
check('便利な部員、特別な相手の次は幕間へ進む', convenient.next === 'desk-corner' && !convenient.choices);

section('机の端／日和との日常');
check('幕間のあとに日和と片づけをする', G.scenes['desk-corner'].next === 'hiyori-start');
const hiyoriChoices = G.scenes['hiyori-start'].choices || [];
check('飲み物か用具の片づけを選べる',
  hiyoriChoices.length === 2 &&
  hiyoriChoices[0].text === '飲み物を運ぶ' && hiyoriChoices[0].to === 'hiyori-drinks' &&
  hiyoriChoices[1].text === '用具の片づけを手伝う' && hiyoriChoices[1].to === 'hiyori-equipment');
check('片づけの選択肢は翌日の共通場面に合流する',
  hiyoriChoices.length === 2 && hiyoriChoices.every(c => G.scenes[c.to]?.next === 'hiyori-end') &&
  G.scenes['hiyori-end'].next === 'kawamoto-visit' && !G.scenes['hiyori-end'].choices);
const hiyoriDoc = docSections(['desk-corner', 'hiyori-start', 'hiyori-drinks', 'hiyori-equipment', 'hiyori-end']);
const hiyoriKeys = ['desk-corner', 'hiyori-start', 'hiyori-drinks', 'hiyori-equipment', 'hiyori-end'];
const hiyoriMismatch = hiyoriKeys.filter((key, i) => {
  const expected = (hiyoriDoc[i] || '').trim().split(/\n\n+/).filter(p => p && !p.startsWith('**選択肢'));
  const actual = G.scenes[key].lines.map(l => (l.speaker ? G.speakers[l.speaker] + '｜' : '') + l.text);
  return JSON.stringify(expected) !== JSON.stringify(actual);
});
check('本文と話者がシナリオ資料（docs/scenario/）と一致する：hiyori-everyday', hiyoriMismatch.length === 0, hiyoriMismatch.join(', '));

section('河本の来校');
const kawamoto = G.scenes['kawamoto-visit'];
const kawamotoDoc = docScene('kawamoto-visit');
const kawamotoLines = kawamoto.lines.map(l => (l.speaker ? G.speakers[l.speaker] + '｜' : '') + l.text);
check('本文と話者がシナリオ資料（docs/scenario/）と一致する：kawamoto-visit', JSON.stringify(kawamotoDoc) === JSON.stringify(kawamotoLines));
check('河本の来校から証言へ進む', kawamoto.next === 'testimony-start' && !kawamoto.choices);

section('河本の証言');
check('就任初日の回想を経て、現在の場面へ戻る',
  G.scenes['testimony-start'].next === 'testimony-memory' &&
  G.scenes['testimony-memory'].next === 'testimony-present');
const testimonyChoices = G.scenes['testimony-present'].choices || [];
check('回想のあと、平野が聞くか大山を待つか選べる',
  testimonyChoices.length === 2 &&
  testimonyChoices[0].text === '自分から河本さんに聞き返す' && testimonyChoices[0].to === 'testimony-ask' &&
  testimonyChoices[1].text === '大山の反応を待つ' && testimonyChoices[1].to === 'testimony-wait');
check('どちらの反応からも、河本が美空のもとへ戻る場面へ合流する',
  testimonyChoices.length === 2 && testimonyChoices.every(c => G.scenes[c.to]?.next === 'testimony-end') &&
  G.scenes['testimony-end'].next === 'kawamoto-results' && !G.scenes['testimony-end'].choices);
const testimonyDoc = docSections(['testimony-start', 'testimony-memory', 'testimony-present', 'testimony-ask', 'testimony-wait', 'testimony-end']);
const testimonyKeys = ['testimony-start', 'testimony-memory', 'testimony-present', 'testimony-ask', 'testimony-wait', 'testimony-end'];
const testimonyMismatch = testimonyKeys.filter((key, i) => {
  const expected = (testimonyDoc[i] || '').trim().split(/\n\n+/).filter(p => p && !p.startsWith('**選択肢'));
  const actual = G.scenes[key].lines.map(l => (l.speaker ? G.speakers[l.speaker] + '｜' : '') + l.text);
  return JSON.stringify(expected) !== JSON.stringify(actual);
});
check('本文と話者がシナリオ資料（docs/scenario/）と一致する：kawamoto-testimony', testimonyMismatch.length === 0, testimonyMismatch.join(', '));

section('実績では伝わらない');
const results = G.scenes['kawamoto-results'];
const resultsDoc = docScene('kawamoto-results');
const resultsLines = results.lines.map(l => (l.speaker ? G.speakers[l.speaker] + '｜' : '') + l.text);
check('本文と話者がシナリオ資料（docs/scenario/）と一致する：kawamoto-results', JSON.stringify(resultsDoc) === JSON.stringify(resultsLines));
check('河本の再訪の約束から斎藤との練習試合へ進む', results.next === 'shinjo-first-meeting' && !results.choices);

section('斎藤との接触');
const shinjo = G.scenes['shinjo-first-meeting'];
const shinjoDoc = docScene('shinjo-first-meeting');
const shinjoLines = shinjo.lines.map(l => (l.speaker ? G.speakers[l.speaker] + '｜' : '') + l.text);
check('本文と話者がシナリオ資料（docs/scenario/）と一致する：shinjo-first-meeting', JSON.stringify(shinjoDoc) === JSON.stringify(shinjoLines));
check('斎藤との練習試合から夏の名簿へ進む', shinjo.next === 'summer-roster' && !shinjo.choices);

section('夏の名簿');
const roster = G.scenes['summer-roster'];
const rosterDoc = docScene('summer-roster');
const rosterLines = roster.lines.map(l => (l.speaker ? G.speakers[l.speaker] + '｜' : '') + l.text);
check('本文と話者がシナリオ資料（docs/scenario/）と一致する：summer-roster', JSON.stringify(rosterDoc) === JSON.stringify(rosterLines));
check('夏の名簿から夏の自主練（1年目）へ進む', roster.next === 'summer-extra-practice' && !roster.choices);

section('地方予選');
const quarterfinal = G.scenes['regional-quarterfinal'];
const quarterfinalDoc = docScene('regional-quarterfinal');
const quarterfinalLines = quarterfinal.lines.map(l => (l.speaker ? G.speakers[l.speaker] + '｜' : '') + l.text);
check('本文と話者がシナリオ資料（docs/scenario/）と一致する：regional-quarterfinal', JSON.stringify(quarterfinalDoc) === JSON.stringify(quarterfinalLines));
check('地方予選から佐々木の指名へ進む', quarterfinal.next === 'sasaki-called' && !quarterfinal.choices);

section('佐々木の指名');
const sasakiCalled = G.scenes['sasaki-called'];
const sasakiCalledDoc = docScene('sasaki-called');
const sasakiCalledLines = sasakiCalled.lines.map(l => (l.speaker ? G.speakers[l.speaker] + '｜' : '') + l.text);
check('本文と話者がシナリオ資料（docs/scenario/）と一致する：sasaki-called', JSON.stringify(sasakiCalledDoc) === JSON.stringify(sasakiCalledLines));
check('佐々木の指名から打席へ進む', sasakiCalled.next === 'sasaki-home-run' && !sasakiCalled.choices);

section('一度だけの本塁打');
const homeRun = G.scenes['sasaki-home-run'];
const homeRunDoc = docScene('sasaki-home-run');
const homeRunLines = homeRun.lines.map(l => (l.speaker ? G.speakers[l.speaker] + '｜' : '') + l.text);
check('本文と話者がシナリオ資料（docs/scenario/）と一致する：sasaki-home-run', JSON.stringify(homeRunDoc) === JSON.stringify(homeRunLines));
check('北陵戦の決着から新聞と記録へ進む', homeRun.next === 'newspaper-and-scorebook' && !homeRun.choices);

section('新聞と記録');
const newspaper = G.scenes['newspaper-and-scorebook'];
const newspaperDoc = docScene('newspaper-and-scorebook');
const newspaperLines = newspaper.lines.map(l => (l.speaker ? G.speakers[l.speaker] + '｜' : '') + l.text);
check('本文と話者がシナリオ資料（docs/scenario/）と一致する：newspaper-and-scorebook', JSON.stringify(newspaperDoc) === JSON.stringify(newspaperLines));
check('新聞と記録から準決勝前日の場面へ進む', newspaper.next === 'what-her-face-means' && !newspaper.choices);

section('表情が意味を持つ');
const faces = G.scenes['what-her-face-means'];
const facesDoc = docScene('what-her-face-means');
const facesLines = faces.lines.map(l => (l.speaker ? G.speakers[l.speaker] + '｜' : '') + l.text);
check('本文と話者がシナリオ資料（docs/scenario/）と一致する：what-her-face-means', JSON.stringify(facesDoc) === JSON.stringify(facesLines));
check('準決勝の前日から清峰戦へ進む', faces.next === 'oyama-injury' && !faces.choices);

section('大山の負傷');
const injury = G.scenes['oyama-injury'];
const injuryDoc = docScene('oyama-injury');
const injuryLines = injury.lines.map(l => (l.speaker ? G.speakers[l.speaker] + '｜' : '') + l.text);
check('本文と話者がシナリオ資料（docs/scenario/）と一致する：oyama-injury', JSON.stringify(injuryDoc) === JSON.stringify(injuryLines));
check('大山の負傷から龍成との決勝へ進む', injury.next === 'ryusei-defeat' && !injury.choices);

section('龍成との決戦、敗退');
const defeat = G.scenes['ryusei-defeat'];
const defeatDoc = docScene('ryusei-defeat');
const defeatLines = defeat.lines.map(l => (l.speaker ? G.speakers[l.speaker] + '｜' : '') + l.text);
check('本文と話者がシナリオ資料（docs/scenario/）と一致する：ryusei-defeat', JSON.stringify(defeatDoc) === JSON.stringify(defeatLines));
check('龍成戦の敗退から試合直後のベンチへ進む', defeat.next === 'tears-after-the-final' && !defeat.choices);

section('一人の涙、別々の意味');
const tears = G.scenes['tears-after-the-final'];
const tearsDoc = docScene('tears-after-the-final');
const tearsLines = tears.lines.map(l => (l.speaker ? G.speakers[l.speaker] + '｜' : '') + l.text);
check('本文と話者がシナリオ資料（docs/scenario/）と一致する：tears-after-the-final', JSON.stringify(tearsDoc) === JSON.stringify(tearsLines));
check('試合直後のベンチから空いた一行へ進む', tears.next === 'blank-line' && !tears.choices);

section('空いた一行');
const blank = G.scenes['blank-line'];
const blankDoc = docScene('blank-line');
const blankLines = blank.lines.map(l => (l.speaker ? G.speakers[l.speaker] + '｜' : '') + l.text);
check('本文と話者がシナリオ資料（docs/scenario/）と一致する：blank-line', JSON.stringify(blankDoc) === JSON.stringify(blankLines));
check('空いた一行から大山の再診と復帰へ進む', blank.next === 'oyama-return' && !blank.choices);

section('大山の復帰');
const returnScene = G.scenes['oyama-return'];
const returnDoc = docScene('oyama-return');
const returnLines = returnScene.lines.map(l => (l.speaker ? G.speakers[l.speaker] + '｜' : '') + l.text);
check('本文と話者がシナリオ資料（docs/scenario/）と一致する：oyama-return', JSON.stringify(returnDoc) === JSON.stringify(returnLines));
check('大山の復帰から先輩たちの引き継ぎへ進む', returnScene.next === 'nakata-handover' && !returnScene.choices);

section('世代交代');
const handover = G.scenes['nakata-handover'];
const handoverDoc = docScene('nakata-handover');
const handoverLines = handover.lines.map(l => (l.speaker ? G.speakers[l.speaker] + '｜' : '') + l.text);
check('本文と話者がシナリオ資料（docs/scenario/）と一致する：nakata-handover', JSON.stringify(handoverDoc) === JSON.stringify(handoverLines));
check('世代交代から厳が資料を受け取る場面へ進む', handover.next === 'gen-reads-the-records' && !handover.choices);

section('厳が語る娘の決意');
const genRecords = G.scenes['gen-reads-the-records'];
const genRecordsDoc = docScene('gen-reads-the-records');
const genRecordsLines = genRecords.lines.map(l => (l.speaker ? G.speakers[l.speaker] + '｜' : '') + l.text);
check('本文と話者がシナリオ資料（docs/scenario/）と一致する：gen-reads-the-records', JSON.stringify(genRecordsDoc) === JSON.stringify(genRecordsLines));
check('厳が資料を読む場面から剛の目撃へ進む', genRecords.next === 'tsuyoshi-sighting' && !genRecords.choices);

section('剛の目撃');
const sightingKeys = ['tsuyoshi-sighting', 'tsuyoshi-tell', 'tsuyoshi-return-bag', 'tsuyoshi-end'];
const sightingDoc = docSections(sightingKeys);
const sightingMismatch = sightingKeys.filter((key, i) => {
  const expected = (sightingDoc[i] || '').trim().split(/\n\n+/).filter(p => !p.startsWith('**選択肢'));
  const actual = G.scenes[key].lines.map(l => (l.speaker ? G.speakers[l.speaker] + '｜' : '') + l.text);
  return JSON.stringify(expected) !== JSON.stringify(actual);
});
check('本文と話者がシナリオ資料（docs/scenario/）と一致する：tsuyoshi-sighting', sightingMismatch.length === 0, sightingMismatch.join(', '));
check('弟だと先に伝えるか荷物を先に届けるかを選べ、どちらも同じ場面に合流する',
  JSON.stringify(G.scenes['tsuyoshi-sighting'].choices.map(c => c.to)) === JSON.stringify(sightingKeys.slice(1, 3)) &&
  sightingKeys.slice(1, 3).every(key => G.scenes[key].next === 'tsuyoshi-end'));
check('剛の目撃から母親たちと取材へ進む', G.scenes['tsuyoshi-end'].next === 'parents-and-press' && !G.scenes['tsuyoshi-end'].choices);

section('母親たちと取材');
const press = G.scenes['parents-and-press'];
const pressDoc = docScene('parents-and-press');
const pressLines = press.lines.map(l => (l.speaker ? G.speakers[l.speaker] + '｜' : '') + l.text);
check('本文と話者がシナリオ資料（docs/scenario/）と一致する：parents-and-press', JSON.stringify(pressDoc) === JSON.stringify(pressLines));
check('母親たちと取材から冬の章間（12月の記録）を経て、新年度の幕間へ進む', press.next === 'winter-records' && !press.choices && G.scenes['winter-records'].next === 'second-scorebook' && !G.scenes['winter-records'].choices);

section('二冊目');
const secondScorebook = G.scenes['second-scorebook'];
const secondScorebookDoc = docScene('second-scorebook');
const secondScorebookLines = secondScorebook.lines.map(l => (l.speaker ? G.speakers[l.speaker] + '｜' : '') + l.text);
check('本文と話者がシナリオ資料（docs/scenario/）と一致する：second-scorebook', JSON.stringify(secondScorebookDoc) === JSON.stringify(secondScorebookLines));
check('二冊目から田原と小宮の登場へ進む', secondScorebook.next === 'tahara-and-komiya' && !secondScorebook.choices);

section('田原と小宮');
const rookieKeys = ['tahara-and-komiya', 'tahara-catching', 'komiya-fielding', 'rookies-teirei', 'teirei-scrimmage-fielding', 'teirei-scrimmage-batting', 'teirei-scrimmage-plain', 'rookies-teirei-after'];
const rookieDoc = docSections(rookieKeys);
const rookieMismatch = rookieKeys.filter((key, i) => {
  const expected = (rookieDoc[i] || '').trim().split(/\n\n+/).filter(p => !p.startsWith('**'));
  const actual = G.scenes[key].lines.map(l => (l.speaker ? G.speakers[l.speaker] + '｜' : '') + l.text);
  return JSON.stringify(expected) !== JSON.stringify(actual);
});
check('田原と小宮の本文と話者がシナリオ資料と一致する', rookieMismatch.length === 0, rookieMismatch.join(', '));
check('田原か小宮を選ぶ両分岐が帝嶺学院戦で合流する',
  JSON.stringify(G.scenes[rookieKeys[0]].choices.map(c => c.to)) === JSON.stringify(rookieKeys.slice(1, 3)) &&
  rookieKeys.slice(1, 3).every(key => G.scenes[key].next === rookieKeys[3]));
check('帝嶺学院戦は、平野の出場（守備・打席・共通）を経て、試合のあとへ合流し、夏の大会前へ進む',
  typeof G.scenes['rookies-teirei'].next === 'function' && !G.scenes['rookies-teirei'].choices
  && G.scenes['rookies-teirei'].next({ hiranoFieldWork: true, hiranoBatWork: false }) === 'teirei-scrimmage-fielding'
  && G.scenes['rookies-teirei'].next({ hiranoFieldWork: false, hiranoBatWork: true }) === 'teirei-scrimmage-batting'
  && G.scenes['rookies-teirei'].next({ hiranoFieldWork: false, hiranoBatWork: false }) === 'teirei-scrimmage-plain'
  && ['teirei-scrimmage-fielding', 'teirei-scrimmage-batting', 'teirei-scrimmage-plain'].every((k) => G.scenes[k].next === 'rookies-teirei-after' && !G.scenes[k].choices)
  && G.scenes['rookies-teirei-after'].next === 'finish-it-this-year' && !G.scenes['rookies-teirei-after'].choices);

section('今年こそ終わらせる');
const finishThisYear = G.scenes['finish-it-this-year'];
const finishDoc = docScene('finish-it-this-year');
const finishLines = finishThisYear.lines.map(l => (l.speaker ? G.speakers[l.speaker] + '｜' : '') + l.text);
check('今年こそ終わらせるの本文と話者がシナリオ資料と一致する', JSON.stringify(finishDoc) === JSON.stringify(finishLines));
check('鳳翔の大会準備から野原の再分析へ進む', finishThisYear.next === 'nohara-reanalysis' && !finishThisYear.choices);

section('野原の再分析');
const reanalysis = G.scenes['nohara-reanalysis'];
const reanalysisDoc = docScene('nohara-reanalysis');
const reanalysisLines = reanalysis.lines.map(l => (l.speaker ? G.speakers[l.speaker] + '｜' : '') + l.text);
check('野原の再分析の本文と話者がシナリオ資料と一致する', JSON.stringify(reanalysisDoc) === JSON.stringify(reanalysisLines));
check('野原の再分析から龍成との再戦へ進む', reanalysis.next === 'ryusei-rematch' && !reanalysis.choices);

section('地方予選決勝・龍成との再戦');
const rematchKeys = ["ryusei-rematch", "ryusei-prepared", "ryusei-unprepared", "ryusei-middle", "ryusei-recovery-choice", "ryusei-recovered", "ryusei-unrecovered", "ryusei-late", "ryusei-win", "ryusei-loss", "ryusei-summer"];
const rematchDoc = docSections(rematchKeys);
check('龍成戦とE1の本文・話者がシナリオ資料と一致する', rematchDoc.length === rematchKeys.length && rematchKeys.every((key, i) => {
  const expected = rematchDoc[i].trim().split(/\n\n+/).filter(p => !p.startsWith('**選択肢'));
  const actual = G.scenes[key].lines.map(l => (l.speaker ? G.speakers[l.speaker] + '｜' : '') + l.text);
  return JSON.stringify(expected) === JSON.stringify(actual);
}));
function tournamentPath(start, picks) {
  const flags = Object.fromEntries(Object.entries(G.flags).map(([key, def]) => [key, def.default]));
  let key = start;
  const visited = [];
  while (key && !visited.includes(key)) {
    visited.push(key);
    const scene = G.scenes[key];
    if (scene.choices) {
      const choice = scene.choices[picks.shift()];
      if (!choice) break;
      Object.assign(flags, choice.set);
      key = choice.to;
    } else {
      key = typeof scene.next === 'function' ? scene.next(flags) : scene.next;
    }
  }
  return visited.join(' → ');
}
check('事前準備で当日の確認を飛ばし、龍成戦に勝つ',
  tournamentPath('ryusei-rematch', [0]) === 'ryusei-rematch → ryusei-prepared → ryusei-middle → ryusei-late → ryusei-win → bus-to-koshien → national-opponents → konan-press');
check('事前準備なしでも田原と初球を確認すれば勝つ',
  tournamentPath('ryusei-rematch', [1, 0]) === 'ryusei-rematch → ryusei-unprepared → ryusei-middle → ryusei-recovery-choice → ryusei-recovered → ryusei-late → ryusei-win → bus-to-koshien → national-opponents → konan-press');
check('どちらでも初球を確認しなければ敗退し、E1へ進む',
  tournamentPath('ryusei-rematch', [1, 1]) === 'ryusei-rematch → ryusei-unprepared → ryusei-middle → ryusei-recovery-choice → ryusei-unrecovered → ryusei-late → ryusei-loss → ryusei-summer');

section('行きのバス');
const bus = G.scenes['bus-to-koshien'];
const busDoc = docScene('bus-to-koshien');
const busLines = bus.lines.map(l => (l.speaker ? G.speakers[l.speaker] + '｜' : '') + l.text);
check('行きのバスの本文と話者がシナリオ資料と一致する', JSON.stringify(busDoc) === JSON.stringify(busLines));
check('行きのバスから甲子園1回戦へ進む', bus.next === 'national-opponents' && !bus.choices);

section('全国の相手');
const national = G.scenes['national-opponents'];
const nationalDoc = docScene('national-opponents');
const nationalLines = national.lines.map(l => (l.speaker ? G.speakers[l.speaker] + '｜' : '') + l.text);
check('全国の相手の本文と話者がシナリオ資料と一致する', JSON.stringify(nationalDoc) === JSON.stringify(nationalLines));
check('甲子園1回戦から港南工業戦の準備へ進む', national.next === 'konan-press' && !national.choices);

section('取材と準備');
const konanKeys = ["konan-press", "konan-prepared", "konan-unprepared", "konan-recovery-choice", "konan-recovered", "konan-unrecovered", "konan-coach-brief", "konan-ninth", "konan-win", "konan-loss", "konan-return-bus"];
const konanDoc = docSections(konanKeys);
check('港南戦とE2の本文・話者がシナリオ資料と一致する', konanDoc.length === konanKeys.length && konanKeys.every((key, i) => {
  const expected = konanDoc[i].trim().split(/\n\n+/).filter(p => !p.startsWith('**選択肢'));
  const actual = G.scenes[key].lines.map(l => (l.speaker ? G.speakers[l.speaker] + '｜' : '') + l.text);
  return JSON.stringify(expected) === JSON.stringify(actual);
}));
check('取材を分担して右翼手を見れば、コーチへの伝達を経て勝つ',
  tournamentPath('konan-press', [0]) === 'konan-press → konan-prepared → konan-coach-brief → konan-ninth → konan-win → aotake-round-three → aotake-quarterfinal');
check('当日でも右翼手を見れば、コーチへの伝達を経て勝つ',
  tournamentPath('konan-press', [1, 0]) === 'konan-press → konan-unprepared → konan-recovery-choice → konan-recovered → konan-coach-brief → konan-ninth → konan-win → aotake-round-three → aotake-quarterfinal');
check('どちらでも右翼手を確認しなければ、伝達せず敗退してE2へ進む',
  tournamentPath('konan-press', [1, 1]) === 'konan-press → konan-unprepared → konan-recovery-choice → konan-unrecovered → konan-ninth → konan-loss → konan-return-bus');

section('連戦と準決勝');
const aotakeKeys = ["aotake-round-three", "aotake-quarterfinal", "aotake-prepared", "aotake-unprepared", "aotake-game", "aotake-recovery-choice", "aotake-recovered", "aotake-unrecovered", "aotake-battery-brief", "aotake-eighth", "aotake-win", "aotake-loss", "aotake-no-tomorrow"];
const aotakeDoc = docSections(aotakeKeys);
check('連戦・青岳戦・E3の本文と話者がシナリオ資料と一致する', aotakeDoc.length === aotakeKeys.length && aotakeKeys.every((key, i) => {
  const expected = aotakeDoc[i].trim().split(/\n\n+/).filter(p => !p.startsWith('**選択肢'));
  const actual = G.scenes[key].lines.map(l => (l.speaker ? G.speakers[l.speaker] + '｜' : '') + l.text);
  return JSON.stringify(expected) === JSON.stringify(actual);
}));
check('事前に球の高さを記録すれば、田原と大山への伝達を経て勝つ',
  tournamentPath('aotake-round-three', [0]) === 'aotake-round-three → aotake-quarterfinal → aotake-prepared → aotake-game → aotake-battery-brief → aotake-eighth → aotake-win → teirei-final');
check('7回終了後に田原と確認しても、田原と大山への伝達を経て勝つ',
  tournamentPath('aotake-round-three', [1, 0]) === 'aotake-round-three → aotake-quarterfinal → aotake-unprepared → aotake-game → aotake-recovery-choice → aotake-recovered → aotake-battery-brief → aotake-eighth → aotake-win → teirei-final');
check('球の高さを確認しなければ、青岳戦で敗れE3へ進む',
  tournamentPath('aotake-round-three', [1, 1]) === 'aotake-round-three → aotake-quarterfinal → aotake-unprepared → aotake-game → aotake-recovery-choice → aotake-unrecovered → aotake-eighth → aotake-loss → aotake-no-tomorrow');

section('帝嶺学院との決勝');
const finalKeys = ["teirei-final", "teirei-prepared", "teirei-unprepared", "teirei-game", "teirei-recovery-choice", "teirei-recovered", "teirei-unrecovered", "teirei-ninth", "teirei-battery-brief", "teirei-win", "teirei-loss", "teirei-champion-shinjo"];
const finalDoc = docSections(finalKeys);
check('決勝・E4の本文と話者がシナリオ資料と一致する', finalDoc.length === finalKeys.length && finalKeys.every((key, i) => {
  const expected = finalDoc[i].trim().split(/\n\n+/).filter(p => !p.startsWith('**選択肢'));
  const actual = G.scenes[key].lines.map(l => (l.speaker ? G.speakers[l.speaker] + '｜' : '') + l.text);
  return JSON.stringify(expected) === JSON.stringify(actual);
}));
check('事前に斎藤の打席を比べれば、田原への伝達を経て優勝する',
  tournamentPath('teirei-final', [0]) === 'teirei-final → teirei-prepared → teirei-game → teirei-ninth → teirei-battery-brief → teirei-win → last-out → first-koshien-title → public-proposal → real-promise');
check('8回終了後に田原と照合しても、伝達を経て優勝する',
  tournamentPath('teirei-final', [1, 0]) === 'teirei-final → teirei-unprepared → teirei-game → teirei-recovery-choice → teirei-recovered → teirei-ninth → teirei-battery-brief → teirei-win → last-out → first-koshien-title → public-proposal → real-promise');
check('斎藤の踏み出しを確認しなければ、敗れてE4へ進む',
  tournamentPath('teirei-final', [1, 1]) === 'teirei-final → teirei-unprepared → teirei-game → teirei-recovery-choice → teirei-unrecovered → teirei-ninth → teirei-loss → teirei-champion-shinjo');

section('人物の一貫性の調整');
const lineById = new Map(Object.values(G.scenes).flatMap(sc => sc.lines.map(l => [l.id, l])));
const sceneOfId = new Map(Object.entries(G.scenes).flatMap(([k, sc]) => sc.lines.map(l => [l.id, k])));
check('c05e-003：大山は先輩に命令口調で左打席を頼む（前後の「打てたらな」は残す）',
  lineById.get('c05e-003')?.speaker === 'oyama' && lineById.get('c05e-003').text === 'なら左に立て。試したい球がある。' &&
  lineById.get('c05e-005')?.text === '打てたらな。');
check('c19-025：中田は監督に指示せず、自分を見ていてほしいと言う',
  lineById.get('c19-025')?.speaker === 'nakata' && lineById.get('c19-025').text === '監督、まだ終わってません！　俺が取り返します。見ててください！');
check('c24-002：剛の外見に厳との類似を書かない', lineById.get('c24-002')?.text.includes('上着の肩が張っていた。') && !lineById.get('c24-002').text.includes('厳'));
const inScene = (ids, key) => ids.every(id => sceneOfId.get(id) === key);
check('青岳戦：敗退側の直球を直す判断は、7回裏のベンチ（確認しない分岐だけ）で聞こえる',
  inScene(['c32h-002', 'c32h-003', 'c32h-004', 'c32h-005', 'c32h-006'], 'aotake-unrecovered') &&
  G.scenes['aotake-unrecovered'].lines[0].id === 'c32h-001' && G.scenes['aotake-unrecovered'].next === 'aotake-eighth');
check('青岳戦：勝利側の伝達で、大山も気づいており、記録を受けて配球を変える',
  inScene(['c32i-002a', 'c32i-002b', 'c32i-004'], 'aotake-battery-brief') &&
  lineById.get('c32i-002a').speaker === 'oyama' && lineById.get('c32i-004').text.includes('変化球は低めに来てます'));
check('帝嶺戦：敗退側のマウンドでの判断は、ベンチに届かない場面として書き、斎藤がさらに合わせる',
  inScene(['c33k-001m', 'c33k-001n', 'c33k-001o', 'c33k-001q'], 'teirei-loss') &&
  lineById.get('c33k-001m').text.includes('ベンチまで声は届かない') && lineById.get('c33k-001q').speaker === 'shinjo' &&
  G.scenes['teirei-loss'].lines[0].id === 'c33k-001');
check('帝嶺戦：勝利側の伝達で、田原は自分の読みと春の打席をつないで入りを変える',
  inScene(['c33i-003a'], 'teirei-battery-brief') && lineById.get('c33i-003a').speaker === 'tahara');
check('得点と勝敗の行は変えない', ['c32k-005', 'c32l-002', 'c32l-004', 'c33h-001', 'c33k-004'].every(id => lineById.has(id)) &&
  lineById.get('c32l-002').text.includes('2対3') && lineById.get('c33k-004').text.startsWith('4対5') && lineById.get('c33h-001').text.includes('3対3'));
// 手動セーブは3枠なので、変えた行・足した行の手前を2つの記録に分けて確かめる
const ccFalse = Object.fromEntries(Object.keys(G.flags).map(k => [k, false]));
const ccResume = (auto, slots) => {
  const rec = { v: 1, game: G.id, dataVersion: G.dataVersion, flagSchema: saves.flagSchema(G),
    auto: { at: auto[0], flags: { ...ccFalse, ...auto[1] }, dataVersion: G.dataVersion },
    slots: slots.map(at => ({ at, flags: ccFalse, dataVersion: G.dataVersion })), seen: [] };
  const r = saves.assess(G, rec, JSON.stringify(rec));
  return r.mode === 'current' && r.record.auto.at === auto[0] && Object.entries(auto[1]).every(([k, v]) => r.record.auto.flags[k] === v) &&
    r.record.slots.map(x => x?.at).join() === slots.join();
};
check('現在の版の保存の位置と選択を、そのまま再開できる',
  ccResume(['c32i-004', { aotakeRecovery: true }], ['c05e-003', 'c19-025', 'c24-002']) &&
  ccResume(['c33k-001c', {}], ['c32h-001', 'c33i-004', 'c33k-002']));

section('校正・校閲（言葉選び・改行と表示単位・表記）');
{
  const ln = new Map(Object.values(G.scenes).flatMap((sc) => sc.lines.map((l) => [l.id, l])));
  const flat = (id) => (ln.get(id)?.text || '').replace(/\n/g, '');
  const fixes = {
    'c03-018': '守備についていると、どうしても自分の守備範囲に目が行く。ベンチからだと、打球に触らなかった選手の動きまで見えた。',
    'c08-004': '2塁を狙える当たりでも、1塁を優先するのか、ってことですか？',
    'c29f-002': 'そこ、捕手が最初から外に構えてました。スライダーでストライクを取りに来てるんだと思います。',
    'c32i-004': '変化球は低めに来てます。次はそっちでゴロ打たせましょう。',
    'c16-016': '2人の生還を書き込み、得点欄に3と記した。3対2。鳳翔が初めて前に出た。',
  };
  check('指定の行を承認された文に直した（c03-018・c08-004・c29f-002・c32i-004・c16-016）', Object.entries(fixes).every(([id, t]) => flat(id) === t),
    Object.entries(fixes).filter(([id, t]) => flat(id) !== t).map(([id]) => id).join(' '));
  check('c31a-007：日和は返球が走塁に与える影響まで話し、「もう1本、似た打球」を残す', flat('c31a-007').includes('中継を越えて') && flat('c31a-007').includes('帰れない') && flat('c31a-007').includes('もう1本、似た打球があった'));
  check('c25-001：片づけの途中で通路の取材を見聞きする（球場の記録係への用事は外した）', flat('c25-001').includes('ボールの袋を担いで') && !flat('c25-001').includes('記録係'));
  check('c19-002：打球と選手の動きが分かり、無理をしない捕球と返球の描写は残す', flat('c19-002').includes('大山なら直接捕れたはずの球が、先輩の手前で跳ねた。') && flat('c19-002').includes('余計な塁は与えない返球'));
  check('c28-016：操作対象が試合映像と分かる', flat('c28-016').includes('今年の鳳翔の試合映像に切り替えた'));
  check('c33k-001・c33k-001c：前足を「着けた」「着け」', flat('c33k-001').includes('前足を早く着けた') && flat('c33k-001c').includes('前足を先に着け、'));
  const texts = [...Object.values(G.scenes).flatMap((sc) => [...sc.lines.map((l) => l.text), ...(sc.choices || []).map((c) => c.text)])].join('\n');
  check('表記：「平野君」「かご」「一塁・二塁・三塁」「二人」「二組」がない（「平野くん」「カゴ」、算用数字）', !/平野君|かご|[一二三]塁|二人|二組|一球も/.test(texts));
  check('表記：「一軍」「一緒」「一瞬」「一度」「四球」など、数字にしない語はそのまま', /一軍/.test(texts) && /一緒/.test(texts) && /一瞬/.test(texts) && /四球/.test(texts));
  // 改行
  const all = Object.values(G.scenes).flatMap((sc) => sc.lines);
  check('本文の改行は1つずつで、先頭・末尾・空行（連続した改行）がない', all.every((l) => !/^\n|\n$|\n\n/.test(l.text)));
  check('改行を入れた行が600行以上ある（全文の改行を整えた）', all.filter((l) => l.text.includes('\n')).length >= 600, String(all.filter((l) => l.text.includes('\n')).length));
  check('既読の指紋は改行を無視する（改行だけの行は既読のまま）', V.hashLine({ speaker: 'hirano', text: 'あ。\nい。' }) === V.hashLine({ speaker: 'hirano', text: 'あ。い。' }));
  // c24-013 の分割
  const sight = G.scenes['tsuyoshi-sighting'];
  const ids = sight.lines.slice(-3).map((l) => l.id);
  check('c24-013 は3つの表示単位（c24-013・c24-013-2・c24-013-3）に分け、元の行IDを先頭に残す', ids.join() === 'c24-013,c24-013-2,c24-013-3');
  check('c24-013 の分割前の本文を削らず、順に読ませる', ids.map(flat).join('') === '俺は2人を見送った。ふと横を見ると、美空が置いた紙袋がベンチに残っていた。紙袋に手を伸ばしたとき、バス停の案内板の陰から大山が飛び出した。部の先輩も追いかけてきた。何か叫んで大山を止めようとしたが、駅へ向かう2人を見た途端、先輩まで走る速度を上げた。');
  check('c24-013 の選択肢は、最後の単位（c24-013-3）を読んだ後に出る', sight.lines.at(-1).id === 'c24-013-3' && sight.choices.length === 2);
  check('分割で足した行は背景・立ち絵・一枚絵を変えない（直前の行と同じ）', ['c24-013-2', 'c24-013-3'].every((id) => { const a = V.stateAt(G, id), b = V.stateAt(G, 'c24-013'); return a.bg === b.bg && a.cg === b.cg && JSON.stringify(a.portraits) === JSON.stringify(b.portraits); }) && !G.cues.some((c) => /^c24-013-/.test(c.at)));
  const ccFalse2 = Object.fromEntries(Object.keys(G.flags).map((k) => [k, false]));
  const rec = { v: 1, game: G.id, dataVersion: G.dataVersion, flagSchema: saves.flagSchema(G),
    auto: { at: 'c24-013', flags: ccFalse2, dataVersion: G.dataVersion }, slots: [{ at: 'c24-013-2', flags: ccFalse2, dataVersion: G.dataVersion }, { at: 'c16-016', flags: ccFalse2, dataVersion: G.dataVersion }], seen: [] };
  const r = saves.assess(G, rec, JSON.stringify(rec));
  check('旧版の保存（c24-013）と、足した行（c24-013-2）の保存から再開できる', r.mode === 'current' && r.record.auto.at === 'c24-013' && r.record.slots[0]?.at === 'c24-013-2' && r.record.slots[1]?.at === 'c16-016', r.mode);
}

section('時間経過・関係性・対戦相手の補強');
{
  const order = Object.values(G.scenes).flatMap((sc) => sc.lines);
  const byId = new Map(order.map((l) => [l.id, l]));
  const sceneOf = new Map(Object.entries(G.scenes).flatMap(([k, sc]) => sc.lines.map((l) => [l.id, k])));
  const flat = (l) => l.text.replace(/\n/g, '');
  check('話者に三浦（miura）と岡田（okada）がいる', G.speakers.miura === '三浦' && G.speakers.okada === '岡田');
  const intro = order.findIndex((l) => l.id === 'c02e-003-p3');
  const lateFirstyear = order.slice(intro + 1).filter((l) => l.speaker === 'firstyear').map((l) => l.id);
  check('三浦が名乗った後（c02e-003-p3 以降）は、同じ同級生を「1年生」と呼ばない', intro > 0 && lateFirstyear.length === 0, lateFirstyear.join(' '));
  const all = order.map(flat).join('\n');
  check('出身の割り当てが一貫している（平野＝水沢中、三浦＝城南シニア、岡田＝南町中）',
    order.filter((l) => /水沢中/.test(l.text)).every((l) => ['hirano', undefined].includes(l.speaker) || /平野/.test(l.text)) &&
    !/(岡田|平野)[^。]{0,8}城南シニア/.test(all) && !/(三浦|平野)[^。]{0,8}南町中/.test(all) && /城南シニア/.test(all) && /南町中/.test(all));
  check('岡田は南町中のサードで4番、市のベスト4', /南町中。サードで、4番/.test(all) && /市でベスト4/.test(all));
  // 冬の章間
  const win = G.scenes['winter-records'];
  check('冬の章間（12月の記録）が 5-25 と翌春の「二冊目」のあいだにある', win && G.scenes['parents-and-press'].next === 'winter-records' && win.next === 'second-scorebook' && /^12月/.test(win.lines[0].text));
  check('冬の章間は部室（翌日の投内連係はグラウンド）。部室では日和（ジャージ）と、入ってきた大山（cwinter-007〜018）だけを出し、投内連係は背景で進める（一枚絵なし）', win.lines.every((l) => { const st = V.stateAt(G, l.id); const n = Number(l.id.slice(-3)); const p = st.portraits;
    return st.bg === (n >= 21 ? 'hosho-field-afternoon' : 'hosho-clubroom') && !st.cg && (n >= 21 ? !p.left && !p.right : p.left?.char === 'hiyori' && p.left.expr === 'jersey-normal' && (n >= 7 && n <= 18 ? p.right?.char === 'oyama' : !p.right)); }));
  check('冬の章間：大山は礼を言わず、平野の守る日を把握し、平野はグラブを持って練習へ戻る',
    !win.lines.some((l) => l.speaker === 'oyama' && /ありがと|悪いな|助かる/.test(l.text)) && win.lines.some((l) => l.speaker === 'oyama' && /セカンド/.test(l.text)) && /グラブ/.test(win.lines.find((l) => l.id === 'cwinter-019').text + win.lines.find((l) => l.id === 'cwinter-020').text));
  // 追加行は一枚絵の区間に入れない（一枚絵を見せるために足した c30-001-p8〔第14便の甲子園初戦の開始前〕だけは除く。その区間は第14便の項で確かめる）
  const added = order.filter((l) => (/-p\d+$/.test(l.id) || /^cwinter-/.test(l.id)) && l.id !== 'c30-001-p8');
  check('追加した行（' + added.length + '行。c30-001-p8 を除く）は、一枚絵の区間に入っていない', added.every((l) => !V.stateAt(G, l.id).cg), added.filter((l) => V.stateAt(G, l.id).cg).map((l) => l.id).join(' '));
  // 選択前の共通区間で、選択によって得る情報を先取りしない（今回追加した行）
  const addedIn = (keys) => added.filter((l) => keys.includes(sceneOf.get(l.id)));
  const leak = (lines, re) => lines.filter((l) => re.test(flat(l))).map((l) => l.id);
  const ry = leak(addedIn(['ryusei-rematch']), /スライダー|初球だけ外/);
  check('龍成戦：選択前に追加した行は、強打者の初球の外のスライダーに触れない', ry.length === 0, ry.join(' '));
  const ko = leak(addedIn(['national-opponents', 'konan-press']).filter((l) => /^c30-025-p/.test(l.id)), /ライト|右翼|送球/);
  check('港南戦：選択前に追加した行は、右翼手の位置や送球に触れない', ko.length === 0, ko.join(' '));
  const ao = leak(addedIn(['aotake-game']), /高め|浮い|浮く|高く/);
  check('青岳戦：試合当日の共通区間に追加した行は、直球が浮くことに触れない', ao.length === 0, ao.join(' '));
  const te = leak(addedIn(['teirei-final', 'rookies-teirei']), /前足|踏み出|外の直球|外の真っすぐ|外のストレート|外寄りの直球/);
  check('帝嶺戦：決勝の朝と2年目5月の練習試合に追加した行は、斎藤の前足や外の直球に触れない', te.length === 0, te.join(' '));
  check('決勝の朝の映像（c33a-003）は全経路の共通区間のまま', sceneOf.get('c33a-003') === 'teirei-final');
  // 斎藤・大山
  // 2年目5月に帝嶺と当たらないため、先輩と斎藤の因縁（設定は docs/02-characters-and-timeline.md に残す）と、それを受けた決勝前の一言は本文に出さない
  check('先輩と斎藤の昔の対戦（小学校・中学）は本文に出さない（2年目5月に帝嶺と当たらない）', !/小学校でも中学でも/.test(all) && !/2塁に走られた/.test(all));
  check('決勝前に、2年目の春の再戦を前提にした「今度こそ」の一言を置かない', !/今度こそ、あいつの前で終わりたくない/.test(all));
  check('大山の段階：練習で捕手が左手を開く／実戦で打者が振り遅れに気づく／甲子園で太鼓が途切れる',
    /左手を一度開き/.test(flat(byId.get('c03-042-p2'))) && /もうミットに入ってた/.test(flat(byId.get('c29d-000-p3'))) && /太鼓が/.test(flat(byId.get('c32e-001-p1'))));
  check('三浦の母の映像（帝嶺の準備のための前夜の確認）は本文に出さない（設定は残す）', !/俺じゃなくて母ちゃんに言え/.test(all) && !/ありがと。使う/.test(all));
  check('平野は2年として小宮に名乗り、中学の部活か硬式クラブかを尋ねる', /2年の平野/.test(flat(byId.get('c26-005-p1'))) && /部活？　それとも硬式のクラブ？/.test(flat(byId.get('c26-006-p1'))));
  // 保存互換
  const f0 = Object.fromEntries(Object.keys(G.flags).map((k) => [k, false]));
  const rec = { v: 1, game: G.id, dataVersion: G.dataVersion, flagSchema: saves.flagSchema(G),
    auto: { at: 'cwinter-010', flags: f0, dataVersion: G.dataVersion },
    slots: [{ at: 'c26e-001', flags: f0, dataVersion: G.dataVersion }, { at: 'c02e-003-p8', flags: f0, dataVersion: G.dataVersion }, { at: 'c33a-002', flags: f0, dataVersion: G.dataVersion }], seen: [] };
  const r = saves.assess(G, rec, JSON.stringify(rec));
  check('既存の行・追加した行・冬の章間の保存から再開できる（現在の版）', r.mode === 'current' && r.record.auto.at === 'cwinter-010' && r.record.slots.map((x) => x && x.at).join() === 'c26e-001,c02e-003-p8,c33a-002', r.mode);
}

section('人物の判断と情報共有（選ばなかった経路でも、知っていることを使う）');
{
  const ln = new Map(Object.values(G.scenes).flatMap((sc) => sc.lines.map((l) => [l.id, l])));
  const sceneOf = new Map(Object.entries(G.scenes).flatMap(([k, sc]) => sc.lines.map((l) => [l.id, k])));
  const t = (id) => (ln.get(id)?.text || '').replace(/\n/g, '');
  // 港南
  check('港南：右翼手の前進と返球は、全経路が通る 9回の場面でミーティングの共有として示す', sceneOf.get('c31h-001-p1') === 'konan-ninth' && /ミーティング/.test(t('c31h-001-p1')) && /3塁コーチ/.test(t('c31h-001-p1')));
  check('港南：追加確認で得るのは「高く跳ねた打球でも落ちてくるのを待たずに捕って投げる」処理（準備・当日の確認・伝達）',
    ['c31b-002', 'c31e-001'].every((id) => /高く跳ね/.test(t(id)) && /足を止め/.test(t(id))) && /待たない/.test(t('c31b-003')) &&
    /高く跳ね/.test(t('c31g-002')) && /待ちません/.test(t('c31g-002')) && /待たずに捕る/.test(t('c31g-003')) && /高く跳ね/.test(t('c31g-003')));
  check('港南：敗北側の3塁コーチは右翼を警戒したうえで、高いバウンドなら「回しても間に合う」と判断して回し、上回られる',
    /跳ね上がった/.test(t('c31j-001')) && /腕を回した/.test(t('c31j-001')) && /バウンド/.test(t('c31j-005-p2')) && /回しても間に合う/.test(t('c31j-005-p2')) && /もう投げてた/.test(t('c31j-005-p2')));
  check('港南：日和の映像（c31a-007）は選択前の共通区間にあり、内容を消していない', sceneOf.get('c31a-007') === 'konan-press' && /中継を越えて/.test(t('c31a-007')));
  // 龍成
  check('龍成：大山も共通区間で初球の外のスライダーに気づき、勝負どころで変えてくると読む',
    sceneOf.get('c29d-008-p2') === 'ryusei-middle' && ln.get('c29d-008-p2').speaker === 'oyama' && /外のスライダー/.test(t('c29d-008-p2')) && /変えてくる/.test(t('c29d-008-p2')));
  check('龍成：追加確認で得るのは「終盤・走者がいても変えない」根拠', /9回/.test(t('c29b-002')) && /終盤も変えない/.test(t('c29b-002')) && /走者がいたときも/.test(t('c29f-002-p1')) && /走者がいても/.test(t('c29f-003')));
  check('龍成：勝利側の大山は、根拠を聞いて読みを修正して初球を打つ', /外のスライダーだと思う/.test(t('c29i-002')) && /変えてこなかった/.test(t('c29i-002')) && /変えてくると思ってた/.test(t('c29i-003')) && /踏み込んで/.test(t('c29i-004')));
  check('龍成：敗北側の大山は内を待って初球を見送り、追い込まれて内いっぱいのストレートに詰まる', /内を待つ/.test(t('c29j-001')) && /振らなかった/.test(t('c29j-001')) && /内側いっぱい/.test(t('c29j-002')));
  // 決勝
  check('決勝：確認しなかった経路でも、平野は前足の懸念を田原へ伝え、田原は自分の読みで答える',
    sceneOf.get('c33g-001-p1') === 'teirei-unrecovered' && ln.get('c33g-001-p1').speaker === 'hirano' && /前足/.test(t('c33g-001-p1')) &&
    ln.get('c33g-001-p2').speaker === 'tahara' && /開く/.test(t('c33g-001-p2')) && /外角低め/.test(t('c33g-001-p2')) && !/聞けなかった/.test(t('c33g-001')));
  check('決勝：準備・当日の確認で得るのは「前足が早くても肩は開かない」根拠', ['c33b-001', 'c33f-003', 'c33i-002'].every((id) => /肩/.test(t(id)) && /開/.test(t(id))));
  check('決勝：田原は根拠を聞いて読みを修正する（勝利側）', /開くのも早いと思ってました/.test(t('c33i-003a')) && /外角いっぱいでも届きますね/.test(t('c33i-003a')));
  check('決勝：大山は内角を「逃げ」と言わず、最善と考えた外角低めいっぱいを選ぶ', !/逃げ/.test(t('c33k-001o')) && /外/.test(t('c33k-001o')) && /低め、いっぱい/.test(t('c33k-001o')));
  check('決勝：斎藤がさらに対応して打つ描写は残す（左打ちで、肩を残して外の球を逆方向の左翼線へ）', /肩は最後まで残す/.test(t('c33k-001q')) && /外の球を左翼線へ/.test(t('c33k-002')) && /レフトが横へ走った/.test(t('c33k-002')) && !/右翼|ライト/.test(t('c33k-002')));
  check('決勝の敗北側：レフト → 線上に入った小宮 → 本塁の田原とつなぎ、走者の手が一瞬早く、4対5で決着する（セカンドの中継・失策は書かない）', /^レフトからの返球を、線上に入った小宮が受け、すぐにホームへつないだ。/.test(t('c33k-003')) && /田原は球を捕って走者の手へグラブを伸ばした/.test(t('c33k-003')) && /一瞬早かった/.test(t('c33k-003')) && !/セカンド|ライト|落と|逸れ|悪送球/.test(t('c33k-003')) && /^4対5。/.test(t('c33k-004')));
  check('1年目5月の2打席目と決勝の朝の映像は同じ打席：外寄りのストレートを引きつけ、逆方向（3塁手の頭越し、レフト）へ', /外寄りのストレート。斎藤は球を引きつけて、逆らわずに打ち返した。/.test(t('c13-011')) && /3塁手の頭を越えた/.test(t('c13-011')) && /^レフトが前に出て/.test(t('c13-012')) && /同じコースをレフトへ打ち返した/.test(t('c33a-003')) && ![t('c13-011'), t('c13-012'), t('c33a-003')].some((x) => /ライト|1塁手/.test(x)));
  // 小宮の挨拶（2年目5月に斎藤と会わないため削除。小宮と斎藤の家族の設定は変えていない）
  const allText = Object.values(G.scenes).flatMap((sc) => sc.lines.map((l) => l.text)).join('');
  check('小宮と斎藤の挨拶の行は削除し、本文に残っていない', !ln.has('c26e-006') && !ln.has('c26e-007') && !/お父様にお世話になっております/.test(allText) && !/御社/.test(allText));
  // 動機の反復
  const repeated = ['c14-002-p11', 'c18-001-p5', 'c29a-001-p13', 'c29a-001-p14', 'c29a-001-p17', 'c30-001-p7'];
  check('野球の情報交換の締めを、毎回美空へ戻さない（整理した行に監督・前髪の描写がない）', repeated.every((id) => !/監督|前髪/.test(t(id))), repeated.filter((id) => /監督|前髪/.test(t(id))).join(' '));
  check('プレーへの反応と自己都合が続く場面（c30-019〜c30-022）は残す', ['c30-019', 'c30-020', 'c30-021', 'c30-022'].every((id) => ln.has(id)));
  check('決勝前の会話は、質問への返答として情報が出る（全員が順番に述べない）', /\？$/.test(t('c33a-001-p2')) && ln.get('c33a-001-p3').speaker === 'hiyori' && !['c33a-001-p2','c33a-001-p3','c33a-001-p4','c33a-001-p10','c33a-001-p11'].some((id) => ln.get(id).speaker === 'tahara'));
}

section('選手としての平野と、先輩の一歩');
{
  const ln = new Map(Object.values(G.scenes).flatMap((sc) => sc.lines.map((l) => [l.id, l])));
  const sceneOf = new Map(Object.entries(G.scenes).flatMap(([k, sc]) => sc.lines.map((l) => [l.id, k])));
  const t = (id) => (ln.get(id)?.text || '').replace(/\n/g, '');
  const ids = (a, b, pre) => Array.from({ length: b - a + 1 }, (_, i) => pre + String(a + i).padStart(3, '0'));
  check('追加A：冬の章間の翌日、投内連係で平野が2塁に入り、大山の送球を受けて1塁へ回す（cwinter-021〜034）',
    ids(21, 34, 'cwinter-').every((id) => sceneOf.get(id) === 'winter-records') && /投内連係/.test(t('cwinter-021')) && /2塁へは俺が入る/.test(t('cwinter-023')) && /球が来た/.test(t('cwinter-024')) && /1塁へ投げた/.test(t('cwinter-025')));
  check('追加A：平野の短い言葉で、中学の失敗と反復が今の動きにつながる（捕ることばかり考えてベースを踏むのが遅れ、それから足の運びを練習してきた）', ln.get('cwinter-028').speaker === 'hirano' && /中学のとき/.test(t('cwinter-028')) && /ベースを踏むのが遅れた/.test(t('cwinter-028')) && /足の運びはずっと練習してた/.test(t('cwinter-028')) && !/入る足だけ/.test(t('cwinter-028')));
  check('追加A：大山は自分の都合で平野を指名し、その中に技術の評価がある（礼や励ましではない）',
    ln.get('cwinter-030').speaker === 'oyama' && /平野にしとけ/.test(t('cwinter-030')) && /投げたいとこにちゃんといる/.test(t('cwinter-032')) && /いちいち投げ直しになる/.test(t('cwinter-032')) && !/頑張|すごい|ありがと/.test(t('cwinter-030') + t('cwinter-032')));
  check('追加A：翌日の投内連係はグラウンド、その後は翌春の部室（二冊目）へ進む', V.stateAt(G, 'cwinter-021').bg === 'hosho-field-afternoon' && V.stateAt(G, 'csecond-001').bg === 'hosho-clubroom' && G.scenes['winter-records'].next === 'second-scorebook');
  check('追加B：北陵戦5回裏、前年の秋に北陵のエースに打ち取られた先輩の打席（c14-011-p3〜c14-012-p1）',
    sceneOf.get('c14-011-p3') === 'regional-quarterfinal' && /5回裏、2アウト2塁/.test(t('c14-011-p3')) && /去年の秋/.test(t('c14-011-p3')) && /握り直した/.test(t('c14-011-p4')) && /肩/.test(t('c14-011-p4')));
  check('追加B：美空は打順を確かめるだけで、「まあ、大丈夫でしょ」で話を終える（意図して励まさない）',
    ln.get('c14-011-p6').speaker === 'misora' && /打順/.test(t('c14-011-p6')) && t('c14-011-p8') === 'まあ、大丈夫でしょ。' && /打順表に目を戻した/.test(t('c14-011-p9')));
  check('追加B：先輩は「大丈夫」を自分への信頼と受け取るが、緊張は残る', ln.get('c14-011-p11').speaker === 'senpai' && /大丈夫だってよ。監督が/.test(t('c14-011-p11')) && /肩はまだ/.test(t('c14-011-p12')));
  check('追加B：打席結果は既存のまま（外の球をライト前、1点を返す）。以前より踏み込んで右へ押し返す', /踏み込んで/.test(t('c14-011-p13')) && /ライト前に落ちた/.test(t('c14-012')) && /1点を返した/.test(t('c14-012')) && /ショートの正面/.test(t('c14-013')));
}

section('主要人物の紹介');
{
  const ln = new Map(Object.values(G.scenes).flatMap((sc) => sc.lines.map((l) => [l.id, l])));
  const t = (id) => (ln.get(id)?.text || '').replace(/\n/g, '');
  const order = Object.values(G.scenes).flatMap((sc) => sc.lines.map((l) => l.id));
  const before = (a, b) => order.indexOf(a) < order.indexOf(b);
  check('中田：名前が分かった直後に、3年で内野のレギュラーと紹介する', /3年で、内野のレギュラー/.test(t('c04-019-p1')) && before('c04-018', 'c04-019-p1') && before('c04-019-p1', 'c04-022'));
  check('日和：初登場の直後に、平野と同じ1年のマネージャーと紹介する', /同じ1年のマネージャー/.test(t('c08b-001-p1')) && !/紅一点/.test(t('c08b-001-p1')));
  check('佐々木：5-9 の両分岐それぞれで、初めて出る行の直後に3年と紹介する（「最後の夏」「努力家」「控え」は重ねない）',
    G.scenes['hiyori-drinks'].lines.some((l) => l.id === 'c09d-002-p1') && G.scenes['hiyori-equipment'].lines.some((l) => l.id === 'c09t-004-p1') && t('c09d-002-p1') === '佐々木先輩は3年で、練習が終わっても打撃ケージの近くに残っていることが多い。' && t('c09d-002-p1') === t('c09t-004-p1') && !/最後の夏|努力家|控え/.test(t('c09d-002-p1')) && /佐々木は、平野が1年のときの3年/.test(read('docs/02-characters-and-timeline.md')));
  check('厳は美空の父、野原は龍成の監督と分かる', /父の厳/.test(t('c17-007')) && /監督の野原/.test(t('c19-013')));
}

section('5-10 河本の来校（一枚絵を外した流れ）と、行の削除に伴う保存の移行');
{
  const order = Object.values(G.scenes).flatMap((sc) => sc.lines);
  const ln = new Map(Object.values(G.scenes).flatMap((sc) => sc.lines.map((l) => [l.id, l])));
  const t = (id) => (ln.get(id)?.text || '').replace(/\n/g, '');
  const seq = G.scenes['kawamoto-visit'] ? G.scenes['kawamoto-visit'].lines.map((l) => l.id) : order.filter((l) => /^c10-/.test(l.id)).map((l) => l.id);
  const i15 = seq.indexOf('c10-015');
  check('c10-015-p1（河本の受け取り方の一文）は削除し、c10-015 → c10-016 → c10-017 と続く', !ln.has('c10-015-p1') && seq[i15 + 1] === 'c10-016' && seq[i15 + 2] === 'c10-017' && !/河本の耳には/.test(order.map((l) => l.text).join('')), seq.slice(i15, i15 + 3).join());
  check('c10-015〜c10-020 は一枚絵なしの通常画面で、美空（左）と河本（右）が消えずに並ぶ', ['c10-015', 'c10-016', 'c10-017', 'c10-018', 'c10-019', 'c10-020'].every((id) => { const st = V.stateAt(G, id); return !st.cg && st.portraits.left?.char === 'misora' && st.portraits.right?.char === 'kawamoto'; }));
  check('c10-016 は切り抜きを練習メニューの下へ入れ、c10-017 で河本が口元を緩める（代わりの説明は足さない）', /いちばん下に入った/.test(t('c10-016')) && /口元を緩めた/.test(t('c10-017')));
  check('5-10 の驚き差分（c10-020〜）と大山の割り込み（c10-022〜）は維持', V.stateAt(G, 'c10-020').portraits.right?.expr === 'casual-shock' && V.stateAt(G, 'c10-022').portraits.left?.expr === 'practice-angry');
  // 旧版の保存：c10-015-p1 は c10-016 へ、ほかの行と選択は同じ位置へ。削除した一枚絵の解放は外し、残す一枚絵の解放は保つ
  const f0 = Object.fromEntries(Object.entries(G.flags).map(([k, d]) => [k, d.default]));
  const old = { v: 1, game: G.id, dataVersion: '2026.11-4', flagSchema: saves.flagSchema(G),
    auto: { at: 'c10-015-p1', flags: { ...f0, aotakeRecovery: true }, dataVersion: '2026.11-4' },
    slots: [{ at: 'c13-021', flags: f0, dataVersion: '2026.11-4' }, { at: 'c26a-008', flags: f0, dataVersion: '2026.11-4' }, { at: 'c26b-008', flags: f0, dataVersion: '2026.11-4' }],
    seen: ['c10-015-p1#0000', 'c10-016#' + V.hashLine(ln.get('c10-016'))],
    gallery: { 'c10-kawamoto-daydream-embrace': true, 'c13-shinjo-daydream-dinner': true, 'c26a-tahara-daydream-home': true, 'c26b-komiya-daydream-hand': true, 'hirano-field-visit-vision': true, 'cnews-oyama-tears-newspaper': true } };
  const r = saves.assess(G, old, JSON.stringify(old));
  check('版 2026.11-4 の保存：c10-015-p1 の自動セーブは c10-016 へ移り、選択（フラグ）も保つ', r.mode === 'migrated' && r.record.auto.at === 'c10-016' && r.record.auto.flags.aotakeRecovery === true, r.mode + ' ' + r.reason);
  check('版 2026.11-4 の保存：削除した一枚絵の区間（c13-021・c26a-008・c26b-008）の手動セーブは同じ行のまま', r.record && r.record.slots.map((x) => x && x.at).join() === 'c13-021,c26a-008,c26b-008');
  check('版 2026.11-4 の保存：既読は残る行だけを保ち、削除した行の既読は捨てる', r.record && r.record.seen.join() === 'c10-016#' + V.hashLine(ln.get('c10-016')));
  check('削除した一枚絵の解放情報は読み捨て、残す一枚絵の解放はそのまま', r.record && JSON.stringify(r.record.gallery) === JSON.stringify({ 'hirano-field-visit-vision': true, 'cnews-oyama-tears-newspaper': true }), JSON.stringify(r.record && r.record.gallery));
  // 従来の各版からの移行も維持する（行の対応表は全版で共通。フラグの移し方は各版のまま）
  const allOk = Object.keys(G.migrations).every((ver) => {
    const m = G.migrations[ver];
    return m.lines['c10-015-p1'] === 'c10-016' && order.every((l) => m.lines[l.id] === l.id);
  });
  check('従来の各版（' + Object.keys(G.migrations).join('、') + '）からの移行で、現在のすべての行は同じ行へ、c10-015-p1 は c10-016 へ写る', allOk && ['2026.10-1', '2026.11-1', '2026.11-2', '2026.11-3', '2026.11-4'].every((v) => v in G.migrations));
  const old3 = { v: 1, game: G.id, dataVersion: '2026.11-3', flagSchema: { ...saves.flagSchema(G) }, auto: { at: 'c08-020', flags: { ...f0 }, dataVersion: '2026.11-3' }, slots: [], seen: [] };
  delete old3.flagSchema.teireiPrep; delete old3.flagSchema.teireiRecovery; delete old3.auto.flags.teireiPrep; delete old3.auto.flags.teireiRecovery;
  const r3 = saves.assess(G, old3, JSON.stringify(old3));
  check('版 2026.11-3 の保存も、従来どおりフラグを補って移せる', r3.mode === 'migrated' && r3.record.auto.at === 'c08-020' && r3.record.auto.flags.teireiPrep === false, r3.mode + ' ' + r3.reason);
}

section('最後のアウト');
const lastOut = G.scenes['last-out'];
const lastOutDoc = docScene('last-out');
const lastOutLines = lastOut.lines.map(l => (l.speaker ? G.speakers[l.speaker] + '｜' : '') + l.text);
check('最後のアウトの本文と話者がシナリオ資料と一致する', JSON.stringify(lastOutDoc) === JSON.stringify(lastOutLines));
check('最後のアウトから優勝直後の場面へ進む', lastOut.next === 'first-koshien-title' && !lastOut.choices);

section('甲子園初優勝');
const championship = G.scenes['first-koshien-title'];
const championshipDoc = docScene('first-koshien-title');
const championshipLines = championship.lines.map(l => (l.speaker ? G.speakers[l.speaker] + '｜' : '') + l.text);
check('甲子園初優勝の本文と話者がシナリオ資料と一致する', JSON.stringify(championshipDoc) === JSON.stringify(championshipLines));
check('甲子園初優勝から優勝インタビューへ進む', championship.next === 'public-proposal' && !championship.choices);

section('公開求婚');
const proposal = G.scenes['public-proposal'];
const proposalDoc = docScene('public-proposal');
const proposalLines = proposal.lines.map(l => (l.speaker ? G.speakers[l.speaker] + '｜' : '') + l.text);
check('公開求婚の本文と話者がシナリオ資料と一致する', JSON.stringify(proposalDoc) === JSON.stringify(proposalLines));
check('公開求婚から父娘の約束が明かされる優勝エンドへ進む', proposal.next === 'real-promise' && !proposal.choices);

section('本当の約束');
const promise = G.scenes['real-promise'];
const promiseDoc = docScene('real-promise');
const promiseLines = promise.lines.map(l => (l.speaker ? G.speakers[l.speaker] + '｜' : '') + l.text);
check('本当の約束の本文と話者がシナリオ資料と一致する', JSON.stringify(promiseDoc) === JSON.stringify(promiseLines));
check('優勝側は本当の約束で幕を閉じる', !promise.next && !promise.choices);

section('冒頭から5つの結末まで');
const endingCounts = {};
const routeProblems = new Set();
const reachedScenes = new Set();
function visitRoute(key, flags, ancestors = []) {
  const scene = G.scenes[key];
  if (!scene || ancestors.includes(key)) {
    routeProblems.add(ancestors.concat(key).join(' → '));
    return;
  }
  reachedScenes.add(key);
  const path = ancestors.concat(key);
  const available = (scene.choices || []).filter(choice => !choice.when || choice.when({ ...flags }));
  if (available.length) {
    for (const choice of available) visitRoute(choice.to, { ...flags, ...choice.set }, path);
    return;
  }
  const next = typeof scene.next === 'function' ? scene.next({ ...flags }) : scene.next;
  if (next) visitRoute(next, flags, path);
  else endingCounts[key] = (endingCounts[key] || 0) + 1;
}
visitRoute(G.start.scene, Object.fromEntries(Object.entries(G.flags).map(([key, def]) => [key, def.default])));
// 新しく始めた経路は、1年目の夏の自主練でどちらかを必ず選ぶ。共通の描写 teirei-scrimmage-plain は、選択を通っていない旧い保存（両方 false）だけが通る
const LEGACY_ONLY = ['teirei-scrimmage-plain'];
check('全経路で行き先が存在し、循環せず、孤立した場面がない（旧い保存だけが通る共通の描写を除く）',
  routeProblems.size === 0 && scenes.every((key) => reachedScenes.has(key) || LEGACY_ONLY.includes(key)),
  [...routeProblems, ...scenes.filter(key => !reachedScenes.has(key) && !LEGACY_ONLY.includes(key))].join(' / '));
{
  // 旧い保存（両方 false）で、龍成戦より前の位置から再開した経路：自主練の場面より後から始まる（例：2年目5月の連休の練習試合）
  const before = { ...endingCounts }; const r0 = new Set(reachedScenes);
  for (const k of Object.keys(endingCounts)) delete endingCounts[k];
  visitRoute('rookies-teirei', Object.fromEntries(Object.entries(G.flags).map(([key, def]) => [key, def.default])));
  check('旧い保存（自主練を未選択）で2年目5月の連休の練習試合から再開すると、共通の描写を通り、5つの結末へ着く', reachedScenes.has('teirei-scrimmage-plain') && Object.keys(endingCounts).length === 5 && routeProblems.size === 0, JSON.stringify(endingCounts));
  for (const k of Object.keys(endingCounts)) delete endingCounts[k];
  Object.assign(endingCounts, before);
}
// 1年目の夏の自主練（守備・打撃）の選択で、経路の数は2倍（結末の種類と割合は変わらない）
const expectedEndings = {
  'ryusei-summer': 256, 'konan-return-bus': 512, 'aotake-no-tomorrow': 1024,
  'teirei-champion-shinjo': 2048, 'real-promise': 4096,
};
check('全7936経路が5つの結末に着き、途中で止まらない',
  Object.keys(endingCounts).length === Object.keys(expectedEndings).length &&
  Object.entries(expectedEndings).every(([key, count]) => endingCounts[key] === count),
  JSON.stringify(endingCounts));
// 本編の最後の文章のあとに、終了画面の締めの行（game-ending.js の ENDINGS）が1行ずつある
check('優勝エンドの本編は球場の驚きで幕を閉じ、そのあとに終了画面の締めの行（c36-022）が1行だけある',
  G.scenes['real-promise'].lines.at(-2).text === 'ええええええーっ！？' && G.scenes['real-promise'].lines.at(-1).id === 'c36-022');

section('話者');
const speakerKeys = [...new Set(lines.map((l) => l.speaker).filter(Boolean))].sort();
check('冒頭の話者は hirano と oyama', JSON.stringify(speakerKeys) === '["hirano","oyama"]', speakerKeys.join(','));
check('話者の表示名は 平野・大山', G.speakers.hirano === '平野' && G.speakers.oyama === '大山', JSON.stringify(G.speakers));
check('平野の一人称の文に、開発者向けの注記が混ざらない', allLines.every((l) => !/TODO|注:|※/.test(l.text)));

section('素材と演出（すべて定義済み・実在）');
for (const group of ['bgm', 'ambience', 'se']) {
  check('素材「' + group + '」は空（音を使わない作品。docs/04-system.md「2.14 音」）', Object.keys(G.assets[group] || {}).length === 0);
}
{
  const walk = (d) => fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
  const audio = walk('assets').filter((f) => /\.(wav|mp3|ogg|m4a|aac|flac|opus|webm)$/i.test(f));
  check('作品の素材（assets/）に音声ファイルはない', audio.length === 0, audio.join(' '));
  const h = read('index.html');
  check('index.html は既読の引き継ぎ game-seen-carry.js の直後に game-silent.js（音を使わない設定）を読む', /<script src="\.\/game-seen-carry\.js"><\/script>\n<script src="\.\/game-silent\.js"><\/script>/.test(h));
}

section('立ち絵（assets/portraits）');
const portraitCsv = read('assets/portraits/portraits-list.csv').replace(/^﻿/, '').trim().split(/\r?\n/);
check('素材一覧の見出しは ファイル名・人物・衣装・差分・使用予定場面', portraitCsv[0] === 'ファイル名,人物,衣装,差分,使用予定場面', portraitCsv[0]);
const listedPortraits = portraitCsv.slice(1).map((row) => row.split(',')[0]);
const portraitFiles = fs.readdirSync(path.join(ROOT, 'assets', 'portraits')).filter((f) => f !== 'portraits-list.csv').sort();
check('素材一覧は52件（通常37＋表情差分15。中田の泣く後ろ姿・剛の困り顔を含む）で、重複がない', listedPortraits.length === 52 && new Set(listedPortraits).size === 52, String(listedPortraits.length));
check('素材一覧に Magnific の管理IDを書かない', !/magnific/i.test(read('assets/portraits/portraits-list.csv')));
check('素材一覧と assets/portraits の実ファイルが1対1で一致する（一覧以外のファイルがない）',
  JSON.stringify([...listedPortraits].sort()) === JSON.stringify(portraitFiles),
  portraitFiles.filter((f) => !listedPortraits.includes(f)).concat(listedPortraits.filter((f) => !portraitFiles.includes(f))).join(','));
const registered = Object.entries(G.assets.portraits).flatMap(([char, exprs]) => Object.entries(exprs).map(([expr, file]) => ({ char, expr, file })));
check('52枚すべてが assets.portraits に一度ずつ登録されている',
  registered.length === 52 && JSON.stringify(registered.map((r) => r.file).sort()) === JSON.stringify(listedPortraits.map((f) => 'assets/portraits/' + f).sort()));
// ファイル名の人物の部分は、人物のキーと同じ。例外は改名した斎藤だけで、人物のキー（話者・保存に関わる内部 ID）は旧名由来の shinjo のまま、
// ファイル名は現行の saito-（docs/02-characters-and-timeline.md「2. 斎藤の内部IDが shinjo であること」）
const FILE_PERSON = { shinjo: 'saito' };
const fileOf = (r) => 'assets/portraits/' + (FILE_PERSON[r.char] || r.char) + '-' + r.expr + '.webp';
check('登録のキーは「人物-衣装と差分.webp」のファイル名から作り、人物のキーは話者と同じ（斎藤はキー shinjo・ファイル saito-）',
  registered.every((r) => r.file === fileOf(r) && Object.prototype.hasOwnProperty.call(G.speakers, r.char)),
  registered.filter((r) => r.file !== fileOf(r) || !G.speakers[r.char]).map((r) => r.file).join(','));
// 表情第2便の2枚は、納品の幅のまま（口止め 674px、突進 1008px）。ほかは 859px
const PORTRAIT_WIDTH = { 'misora-game-uniform-hush.webp': 674, 'nakata-practice-confronting.webp': 1008 };
const badWebp = [];
for (const f of portraitFiles) {
  const b = fs.readFileSync(path.join(ROOT, 'assets', 'portraits', f));
  const ok = b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 16) === 'WEBPVP8X' && (b[20] & 0x10) !== 0 &&
    1 + b.readUIntLE(24, 3) === (PORTRAIT_WIDTH[f] || 859) && 1 + b.readUIntLE(27, 3) === 1280;
  if (!ok) badWebp.push(f);
}
check('立ち絵はすべて透過付きの WebP で、高さ1,280px（幅は859px、表情第2便の口止め674px・突進1008px）', badWebp.length === 0, badWebp.join(','));
check('PNG の原本や元画像の ZIP をリポジトリに入れていない', !portraitFiles.some((f) => /\.(png|zip)$/i.test(f)) && !fs.existsSync(path.join(ROOT, 'adv02-portraits-source-png.zip')));
section('背景（assets/backgrounds）');
const bgs = G.assets.backgrounds;
// 挿絵（assets/inserts）は、CG 鑑賞に登録しないため背景として登録して表示する（docs/03-assets-and-staging.md）
const INSERTS = ['insert-pitch-grip', 'insert-cleats-dirt'];
// 終了画面の画像（assets/endings）も、CG 鑑賞に登録しないため背景として登録して表示する（docs/03-assets-and-staging.md）
const ENDING_BGS = { 'ending-defeat-misora-register': '185c7e81c09d540820754d5f3cc09cf032aeed24d9bfaa570ef9aac353719847', 'ending-victory-misora-lounging': '124b73d69af85ee5466442b8c99a06810ae862ba0f4f2cd02f1546ac280e9e8e' };
const bgDir = (k) => (INSERTS.includes(k) ? 'assets/inserts/' : k in ENDING_BGS ? 'assets/endings/' : 'assets/backgrounds/');
check('背景のパスはすべて作品基準の相対パスで、実ファイルがある（挿絵は assets/inserts、終了画面は assets/endings）',
  Object.entries(bgs).every(([k, f]) => f.startsWith(bgDir(k)) && fs.existsSync(path.join(ROOT, f))),
  Object.values(bgs).filter((f) => !fs.existsSync(path.join(ROOT, f))).join(','));
const DELIVERED_BACKGROUNDS = ['hosho-field-fence-morning', 'hosho-field-afternoon', 'hosho-field-bench', 'hosho-clubroom',
  'regional-stadium-field', 'regional-stadium-dugout', 'regional-stadium-dugout-sunset', 'regional-stadium-concourse',
  'koshien-field', 'koshien-dugout', 'koshien-concourse', 'kamijo-living-room-night', 'oyama-home-entry', 'hospital-exam-room',
  'station-plaza-autumn', 'bus-interior', 'bus-interior-sunset',
  // 第2便（宿舎と龍成の部室）
  'lodging-dining-hallway', 'lodging-dining-hall', 'lodging-dining-hall-night', 'ryusei-clubroom-night',
  // 第3便（教室・自販機・校舎外周・廊下・大山家の前・病院の待合室・校門前のバス）
  'hosho-classroom', 'hosho-vending-area', 'hosho-school-exterior', 'hosho-school-corridor', 'oyama-home-exterior-night', 'hospital-waiting-room', 'hosho-gate-bus-morning',
  // 第4便（駅までの道・平野の部屋・病院の廊下）
  'school-station-road-evening', 'hirano-room', 'hospital-corridor',
  // 第5便（5-2 の夕方の差分）
  'hosho-field-sunset'];
check('納品の背景は32枚（第1便17枚＋第2便4枚＋第3便7枚＋第4便3枚＋第5便1枚）', DELIVERED_BACKGROUNDS.length === 32 && new Set(DELIVERED_BACKGROUNDS).size === 32);
check('背景の登録は、納品の32枚と挿絵2枚と終了画面の2枚だけ（無地の仮背景 unassigned は使い終えて削除。白球の挿絵は保留で登録しない）',
  JSON.stringify(Object.keys(bgs).sort()) === JSON.stringify([...DELIVERED_BACKGROUNDS, ...INSERTS, ...Object.keys(ENDING_BGS)].sort()) && !/insert-ball-sky/.test(read('game.js')), Object.keys(bgs).join(','));
check('挿絵は「assets/inserts/キー.webp」で、保留の白球の挿絵はリポジトリに置かない', INSERTS.every((k) => bgs[k] === 'assets/inserts/' + k + '.webp') && !fs.existsSync(path.join(ROOT, 'assets', 'inserts', 'insert-ball-sky.webp')) && JSON.stringify(fs.readdirSync(path.join(ROOT, 'assets', 'inserts')).sort()) === JSON.stringify(INSERTS.map((k) => k + '.webp').sort()));
check('納品の背景は「キー.webp」', DELIVERED_BACKGROUNDS.every((k) => bgs[k] === 'assets/backgrounds/' + k + '.webp'));
const bgFiles = fs.readdirSync(path.join(ROOT, 'assets', 'backgrounds')).sort();
check('assets/backgrounds には登録した32ファイルだけがある（無地の unassigned.png・CSV・PNG原本を置かない）',
  JSON.stringify(bgFiles) === JSON.stringify(DELIVERED_BACKGROUNDS.map((k) => path.basename(bgs[k])).sort()), bgFiles.join(','));
const badBg = [];
{
  const crypto = require('crypto');
  check('終了画面の画像は「assets/endings/キー.webp」の2枚だけで、納品ファイルのまま（SHA-256 一致）。CG 鑑賞・一枚絵には登録しない',
    Object.entries(ENDING_BGS).every(([k, h]) => bgs[k] === 'assets/endings/' + k + '.webp' && crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, bgs[k]))).digest('hex') === h)
    && JSON.stringify(fs.readdirSync(path.join(ROOT, 'assets', 'endings')).sort()) === JSON.stringify(Object.keys(ENDING_BGS).map((k) => k + '.webp').sort())
    && !Object.keys(ENDING_BGS).some((k) => k in G.assets.cgs || Object.values(G.assets.cgs).some((c) => c.src.includes(k)))
    && !fs.existsSync(path.join(ROOT, 'assets', 'cg', 'ending-defeat-misora-register.webp')) && !fs.existsSync(path.join(ROOT, 'assets', 'cg', 'ending-victory-misora-lounging.webp')));
  const listed = fs.readdirSync(ROOT, { recursive: true }).map(String).filter((f) => !f.startsWith('node_modules') && !f.startsWith('.git'));
  check('納品の一覧（batch12-list.csv）と ZIP をリポジトリに入れていない', !listed.some((f) => /batch12-list\.csv$|adv02-batch12\.zip$/.test(f)));
}
for (const k of [...DELIVERED_BACKGROUNDS, ...INSERTS, ...Object.keys(ENDING_BGS)]) {
  const b = fs.readFileSync(path.join(ROOT, bgs[k]));
  // 不透明な WebP（VP8）。フレームの開始コードの後ろに幅と高さがある
  const ok = b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 16) === 'WEBPVP8 ' &&
    b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a && (b.readUInt16LE(26) & 0x3fff) === 1920 && (b.readUInt16LE(28) & 0x3fff) === 1080;
  if (!ok) badBg.push(k);
}
check('納品の背景・挿絵・終了画面の画像はすべて不透明な WebP で、1920×1080px', badBg.length === 0, badBg.join(','));
check('作品データに Magnific の管理IDを書かない', !/magnific/i.test(read('game.js')));

const bgCues = G.cues.filter((c) => c.bg !== undefined);
check('冒頭 c01-001 は、朝のフェンスの外（hosho-field-fence-morning）', bgCues[0].at === 'c01-001' && bgCues[0].bg === 'hosho-field-fence-morning', JSON.stringify(bgCues[0]));
const lineOrder = new Map(allIds.map((id, i) => [id, i]));
check('背景の演出は本文の並び順に並ぶ（キットは配列の後ろの指定を優先する）', bgCues.every((c, i) => i === 0 || lineOrder.get(c.at) > lineOrder.get(bgCues[i - 1].at)));
const sceneOfLine = new Map(scenes.flatMap((key) => G.scenes[key].lines.map((l) => [l.id, key])));
const noEntryBg = scenes.filter((key) => !bgCues.some((c) => c.at === G.scenes[key].lines[0].id));
check('分岐の入口・合流点を含め、すべての場面の最初の行で背景を明示している', noEntryBg.length === 0, noEntryBg.join(','));
// 場面の中の背景は、その場面の演出だけで決まる。stateAt が並び順で戻す背景が、どの行でも一致すれば、別ルートの背景は残らない
const leaked = [];
for (const key of scenes) {
  let expected = null;
  for (const l of G.scenes[key].lines) {
    const own = bgCues.find((c) => c.at === l.id);
    if (own) expected = own.bg;
    if (V.stateAt(G, l.id).bg !== expected) leaked.push(l.id);
  }
}
check('全' + allIds.length + '行で、復元される背景がその場面の中の指定と一致する（別ルートの背景が残らない）', leaked.length === 0, leaked.slice(0, 5).join(','));
check('登録した背景は、すべてどこかの行で使っている', Object.keys(bgs).every((k) => bgCues.some((c) => c.bg === k)), Object.keys(bgs).filter((k) => !bgCues.some((c) => c.bg === k)).join(','));
const bgAt = (id) => V.stateAt(G, id).bg;
const bgSpans = [
  ['c01-001', 'hosho-field-fence-morning'], ['c01-023', 'hosho-field-fence-morning'],
  ['c01-023', 'hosho-field-fence-morning'], ['c02-001', 'hosho-classroom'], ['c02-005', 'hosho-classroom'], ['c02-006', 'hosho-field-afternoon'],
  ['c09t-009', 'hosho-field-bench'], ['c09e-001', 'hosho-vending-area'], ['c09e-005', 'hosho-vending-area'], ['c09e-006', 'hosho-clubroom'],
  ['c11m-020', 'hosho-field-afternoon'], ['c11m-021', 'hosho-school-exterior'], ['c11m-028', 'hosho-school-exterior'], ['c11m-029', 'hosho-field-afternoon'], ['c11p-001', 'hosho-field-bench'],
  ['c15-007', 'regional-stadium-dugout'], ['c15-008', 'hosho-school-corridor'], ['c15-013', 'hosho-school-corridor'], ['c15-014', 'regional-stadium-dugout'],
  ['c18-pre-e', 'hosho-field-afternoon'], ['c18-pre-f', 'oyama-home-exterior-night'], ['c18-pre-j', 'oyama-home-exterior-night'], ['c18-pre-k', 'oyama-home-entry'],
  ['c18-016', 'regional-stadium-dugout'], ['c18-017', 'hospital-waiting-room'],
  ['c29k-004', 'hosho-clubroom'], ['cbus-001', 'hosho-gate-bus-morning'], ['cbus-002', 'bus-interior'],
  ['c02e-018', 'school-station-road-evening'], ['c02e-019', 'school-station-road-evening'], ['c03-001', 'hosho-field-afternoon'],
  ['cblank-010', 'hosho-clubroom'], ['cblank-011', 'hirano-room'], ['cblank-013', 'hirano-room'], ['c21-001', 'hosho-field-afternoon'],
  ['c21-016', 'hospital-exam-room'], ['c21-017', 'hospital-corridor'], ['c21-018', 'hosho-field-afternoon'],
  ['c26a-010', 'hosho-field-afternoon'], ['c26b-009', 'hosho-field-afternoon'], ['c26e-001', 'hosho-field-bench'], ['c26e-010', 'hosho-field-bench'], ['c27-001', 'hosho-field-bench'],
  ['c02i-001', 'hosho-field-afternoon'], ['c02o-001', 'hosho-field-afternoon'], ['c02e-001', 'hosho-field-afternoon'], ['c02e-011', 'hosho-field-afternoon'], ['c02e-012', 'hosho-field-sunset'], ['c02e-017', 'hosho-field-sunset'], ['c02e-018', 'school-station-road-evening'],
  ['c03-040', 'hosho-field-bench'], ['c03-040-p1', 'insert-pitch-grip'], ['c03-041', 'hosho-field-bench'], ['c27-001', 'hosho-field-bench'], ['c27-002', 'insert-cleats-dirt'], ['c27-003', 'hosho-field-bench'],
  ['c04-005', 'hosho-field-bench'], ['c08b-001', 'hosho-clubroom'],
  ['c18-pre-a', 'hosho-field-afternoon'], ['c18-pre-k', 'oyama-home-entry'], ['c18-003', 'regional-stadium-field'], ['c18-018', 'hospital-exam-room'],
  ['c19-032', 'regional-stadium-dugout'], ['c20-001', 'regional-stadium-dugout-sunset'], ['c20-018', 'regional-stadium-dugout-sunset'],
  ['c28-001', 'ryusei-clubroom-night'], ['c28-017', 'ryusei-clubroom-night'], ['c29a-001', 'regional-stadium-concourse'],
  ['c31a-001', 'lodging-dining-hallway'], ['c31a-008', 'lodging-dining-hallway'], ['c31b-001', 'lodging-dining-hall'], ['c31b-004', 'lodging-dining-hall'],
  ['c31c-001', 'lodging-dining-hallway'], ['c32b-006', 'koshien-dugout'], ['c32b-007', 'lodging-dining-hall-night'], ['c32b-008', 'lodging-dining-hall-night'],
  ['c32c-001', 'lodging-dining-hall-night'], ['c32c-003', 'lodging-dining-hall-night'], ['c32d-001', 'lodging-dining-hall-night'], ['c32e-001', 'koshien-dugout'], ['c31d-001', 'koshien-concourse'], ['c31k-001', 'bus-interior-sunset'], ['c31k-008', 'bus-interior-sunset'],
  ['c32a-001', 'koshien-dugout'], ['c32m-001', 'koshien-concourse'], ['c32m-002', 'koshien-field'], ['c32m-006', 'koshien-field'],
  ['c33l-001', 'koshien-concourse'], ['clastout-001', 'koshien-dugout'], ['c36-021', 'koshien-dugout'],
];
check('主な切り替え：冒頭・5-2・5-18・5-20の夕日・5-28の龍成の部室・5-31の宿舎と球場・5-32の夜の食堂と準決勝・E2の西日のバス・E3の観客席・E4から最後のアウト',
  bgSpans.every(([id, want]) => bgAt(id) === want), bgSpans.filter(([id, want]) => bgAt(id) !== want).map(([id]) => id + '=' + bgAt(id)).join(' '));
check('5-2：放課後にグラウンドへ入る行（c02-006）で切り替わる', bgAt('c02-005') !== 'hosho-field-afternoon' && bgAt('c02-006') === 'hosho-field-afternoon');
const roomLines = allIds.filter((id) => bgAt(id) === 'hirano-room');
check('平野の部屋（cblank-011〜cblank-013）では、机が隠れないよう左右とも立ち絵を出さない（メッセージの大山も出さない）',
  JSON.stringify(roomLines) === JSON.stringify(['cblank-011', 'cblank-012', 'cblank-013']) &&
  roomLines.every((id) => { const p = V.stateAt(G, id).portraits; return !p.left && !p.right; }), roomLines.join(','));
const ENDING_SCREENS = { 'c29k-005': 'ending-defeat-misora-register', 'c31k-009': 'ending-defeat-misora-register', 'c32m-007': 'ending-defeat-misora-register', 'c33l-010': 'ending-defeat-misora-register', 'c36-022': 'ending-victory-misora-lounging' };
check('背景の未割り当ては0：挿絵の2行と終了画面の5行を除く全行に納品の背景があり、無地の仮背景を使う行がない',
  allIds.every((id) => DELIVERED_BACKGROUNDS.includes(bgAt(id)) || ['c03-040-p1', 'c27-002'].includes(id) || id in ENDING_SCREENS) && !/unassigned/.test(read('game.js')), allIds.filter((id) => !DELIVERED_BACKGROUNDS.includes(bgAt(id)) && !['c03-040-p1', 'c27-002'].includes(id) && !(id in ENDING_SCREENS)).join(','));
check('終了画面の画像は、5つの結末の最後の行（締めの行）だけに出る：敗北系 E1〜E4 は共通の1枚、優勝 E5 は専用の1枚',
  JSON.stringify(allIds.filter((id) => bgAt(id) in ENDING_BGS)) === JSON.stringify(Object.keys(ENDING_SCREENS))
  && Object.entries(ENDING_SCREENS).every(([id, bg]) => bgAt(id) === bg)
  && ['ryusei-summer', 'konan-return-bus', 'aotake-no-tomorrow', 'teirei-champion-shinjo', 'real-promise'].every((k) => G.scenes[k].lines.at(-1).id in ENDING_SCREENS && !G.scenes[k].next && !G.scenes[k].choices),
  allIds.filter((id) => bgAt(id) in ENDING_BGS).join(','));
check('終了画面では、直前の立ち絵と一枚絵を重ねない（左右の立ち絵・一枚絵なし）', Object.keys(ENDING_SCREENS).every((id) => { const st = V.stateAt(G, id); return !st.portraits.left && !st.portraits.right && !st.cg; }));
check('終了画面の締めの行は話者のない地の文で、平野の一人称（俺）を使わない', Object.keys(ENDING_SCREENS).every((id) => !lineById.get(id).speaker && !/俺/.test(lineById.get(id).text)));
check('敗北系の締めは「美空の苦難は、まだ続く。」で終わり、父娘の約束を明かさない。優勝の締め（c36-022）は作者の確定文のまま（絵の説明・約束の説明・落ちを足さない）',
  ['c29k-005', 'c31k-009', 'c32m-007', 'c33l-010'].every((id) => lineById.get(id).text.endsWith('美空の苦難は、まだ続く。') && !/約束|辞め|引き籠|ずっと家/.test(lineById.get(id).text))
  && lineById.get('c36-022').text === '長い戦いの果てに、美空はようやくたどり着いた。\n幾多の苦難を越え、守り抜いた、かけがえのない居場所へ。');
check('締めは各結末で異なる文章', new Set(Object.keys(ENDING_SCREENS).map((id) => lineById.get(id).text)).size === 5);
check('挿絵は指定の2行だけに出る（c03-040-p1：投手の手元、c27-002：走り出すスパイク）', JSON.stringify(allIds.filter((id) => INSERTS.includes(bgAt(id)))) === JSON.stringify(['c03-040-p1', 'c27-002']));
check('5-26の連休の練習試合（対北陵、c26e-001-p1〜c26e-010）は鳳翔のグラウンドで開催：ベンチ（hosho-field-bench）、平野の出場はグラウンド（hosho-field-afternoon）',
  ['rookies-teirei', 'rookies-teirei-after'].every((k) => G.scenes[k].lines.every((l) => bgAt(l.id) === 'hosho-field-bench'))
  && ['teirei-scrimmage-fielding', 'teirei-scrimmage-batting', 'teirei-scrimmage-plain'].every((k) => G.scenes[k].lines.every((l) => bgAt(l.id) === 'hosho-field-afternoon')));
check('E3（明日のない球場）は無人の球場にせず、観客席から決勝を見る行で koshien-field', bgAt('c32m-002') === 'koshien-field' && sceneOfLine.get('c32m-002') === 'aotake-no-tomorrow');
section('立ち絵の演出（全編）');
const portraitCues = G.cues.filter((c) => c.portrait !== undefined);
const has = (cue) => portraitCues.some((c) => JSON.stringify(c) === JSON.stringify(cue));
check('冒頭の大山と5-4の美空の演出を維持している（5-4 の美空は登場の一枚絵 c04-005〜c04-007 のあと c04-008 から）', [
  { at: 'c01-014', portrait: { slot: 'right', char: 'oyama', expr: 'school-winter-normal' } },
  { at: 'c01-021', portrait: { slot: 'right', clear: true } },
  { at: 'c04-005', portrait: { slot: 'right', clear: true } },
  { at: 'c04-008', portrait: { slot: 'right', char: 'misora', expr: 'game-uniform-normal' } },
  { at: 'c05-001', portrait: { slot: 'right', clear: true } },
].every(has));
check('視点人物の平野は立ち絵で出さない', portraitCues.every((c) => c.portrait.char !== 'hirano'));
check('立ち絵の演出は本文の並び順に並ぶ（キットは配列の後ろの指定を優先する）',
  portraitCues.every((c, i) => i === 0 || lineOrder.get(c.at) >= lineOrder.get(portraitCues[i - 1].at)));
const charOf = (p) => p && p.char + '/' + p.expr;
// 場面の中の立ち絵は、その場面の演出だけで決まる。stateAt が並び順で戻す立ち絵が、どの行でも一致すれば、別ルート・回想・前の場面の人物は残らない
const leakedPortraits = [];
for (const key of scenes) {
  const st = { left: null, right: null };
  for (const l of G.scenes[key].lines) {
    for (const c of portraitCues.filter((c) => c.at === l.id)) st[c.portrait.slot] = c.portrait.clear ? null : charOf(c.portrait);
    const got = V.stateAt(G, l.id).portraits;
    if (charOf(got.left) !== (st.left || null) || charOf(got.right) !== (st.right || null)) leakedPortraits.push(l.id);
  }
}
check('全' + allIds.length + '行で、復元される立ち絵がその場面の中の指定と一致する（分岐・合流・回想・場面転換で人物が残らない）',
  leakedPortraits.length === 0, leakedPortraits.slice(0, 5).join(','));
const shownAt = (id) => { const p = V.stateAt(G, id).portraits; return [p.left, p.right].filter(Boolean).map((x) => x.char + '/' + x.expr).join(',') || '-'; };
const usedPortraits = new Set(allIds.flatMap((id) => { const p = V.stateAt(G, id).portraits; return [p.left, p.right].filter(Boolean).map(charOf); }));
check('使う立ち絵（衣装・差分）は次のとおり。ベンチコート、パンツスーツ、日和の体操服・冬服、斎藤の制服は、合う場面がないので使わない',
  [...usedPortraits].sort().join(',') === ['gen/casual-normal', 'hiyori/jersey-cap-normal', 'hiyori/jersey-normal', 'hiyori/school-summer-normal', 'hiyori/school-summer-trackpants-cap-normal', 'hiyori/school-summer-trackpants-normal', 'kawamoto/casual-angry', 'kawamoto/casual-normal', 'kawamoto/casual-shock',
    'komiya/game-uniform-normal', 'komiya/practice-normal', 'misora/game-uniform-angry', 'misora/game-uniform-flustered-chibi', 'misora/game-uniform-hush', 'misora/game-uniform-normal', 'misora/game-uniform-pale', 'misora/loungewear-summer-normal', 'misora/loungewear-winter-normal',
    'misora/outing-normal', 'misora/pantsuit-first-day', 'misora/windbreaker-normal', 'muto/game-uniform-normal', 'nakata/game-uniform-crying-back', 'nakata/game-uniform-normal', 'nakata/practice-bashful', 'nakata/practice-confronting', 'nakata/practice-normal',
    'nakata/practice-rage', 'nakata/practice-shock', 'nohara/game-uniform-normal', 'oyama/game-uniform-normal', 'oyama/practice-angry', 'oyama/practice-frustrated', 'oyama/practice-normal', 'oyama/school-summer-injured',
    'oyama/school-winter-normal', 'sasaki/game-uniform-daydream', 'sasaki/game-uniform-normal', 'sasaki/practice-normal', 'shinjo/game-uniform-normal', 'tahara/game-uniform-normal', 'tahara/practice-normal', 'tsuyoshi/formal-suit-normal', 'tsuyoshi/formal-suit-troubled'].sort().join(','), [...usedPortraits].sort().join(','));
check('神条家の居間：厳（左）と、通常頭身の部屋着の美空（右）。夏 c17-007〜c17-024（厳は c17-024 で退出）、冬 c23-005〜c23-018、夏 c27-020〜c27-023b。デフォルメの部屋着は登録も使用もしない',
  ['c17-007', 'c17-020'].every((id) => shownAt(id) === 'gen/casual-normal,misora/loungewear-summer-normal') && shownAt('c17-024') === 'misora/loungewear-summer-normal' && shownAt('c18-pre-a') === '-' &&
  ['c23-005', 'c23-018'].every((id) => shownAt(id) === 'gen/casual-normal,misora/loungewear-winter-normal') && shownAt('c23-019') === 'gen/casual-normal' &&
  shownAt('c27-018') === 'gen/casual-normal' && shownAt('c27-019') === 'gen/casual-normal' && ['c27-020', 'c27-023b'].every((id) => shownAt(id) === 'gen/casual-normal,misora/loungewear-summer-normal') && shownAt('c27-024') === 'gen/casual-normal' &&
  !/loungewear-(summer|winter)-chibi/.test(JSON.stringify(G.assets.portraits.misora) + read('game.js')) && !fs.existsSync(path.join(ROOT, 'assets', 'portraits', 'misora-loungewear-summer-chibi.webp')) && !fs.existsSync(path.join(ROOT, 'assets', 'portraits', 'misora-loungewear-winter-chibi.webp')));
const sceneLines = (...keys) => keys.flatMap((k) => G.scenes[k].lines.map((l) => l.id));
const firstDayLines = allIds.filter((id) => shownAt(id).includes('misora/pantsuit-first-day'));
check('就任初日のスーツは5-11の回想（testimony-memory）の中だけ', firstDayLines.length > 0 && firstDayLines.every((id) => sceneOfLine.get(id) === 'testimony-memory'));
const kawamotoPortraitLines = allIds.filter((id) => shownAt(id).includes('kawamoto/'));
check('河本（私服）は現在の場面（5-10〜5-12、決勝のスタンド c33d-001j〜k）だけで、回想には出さない', kawamotoPortraitLines.length > 0 &&
  kawamotoPortraitLines.every((id) => ['kawamoto-visit', 'testimony-start', 'testimony-present', 'testimony-ask', 'testimony-wait', 'testimony-end', 'kawamoto-results'].includes(sceneOfLine.get(id)) || ['c33d-001j', 'c33d-001k'].includes(id)));
check('名前のない先輩・1年生だけの場面（5-2・5-3、5-5の先輩に聞く分岐）では立ち絵を出さない',
  sceneLines('practice-start', 'practice-infield', 'practice-outfield', 'practice-end', 'scorer-first', 'marriage-senpai').every((id) => shownAt(id) === '-'));
// 5-13以降（全編の配置。docs/03-assets-and-staging.md）
const at = (id) => V.stateAt(G, id).portraits;
check('卒業後の中田（応援席 c34-005、c35-014〜c35-015）と、引退後の家の場面には試合姿を出さない', ['c34-005', 'c35-014', 'c35-015'].every((id) => !shownAt(id).includes('nakata')));
check('試合中の中田は試合用ユニフォーム（北陵戦・龍成戦・清峰戦）', allIds.filter((id) => /^c1[4-9]-(?!pre-)/.test(id) && shownAt(id).includes('nakata/')).every((id) => shownAt(id).includes('nakata/game-uniform-normal')) && shownAt('c14-002-p1').includes('nakata/game-uniform-normal'));
check('名簿に佐々木の名前を見つける行（csummer-016〜019）では、佐々木本人を出さない', ['csummer-016', 'csummer-017', 'csummer-018', 'csummer-019'].every((id) => shownAt(id) === '-'));
check('回想の廊下（c15-008〜c15-013）は美空だけで、現在の佐々木を残さない', ['c15-008', 'c15-013'].every((id) => shownAt(id) === 'misora/game-uniform-normal'));
check('北陵ベンチ・龍成ベンチへの転換で、鳳翔の人物を残さない（北陵監督は立ち絵なし）', ['c15-017', 'c15-023', 'c16-017', 'c16-018'].every((id) => shownAt(id) === '-') && ['c19-013', 'c20-005g', 'c29h-006'].every((id) => shownAt(id) === 'nohara/game-uniform-normal'));
check('佐々木の陶酔の差分は c16-004a・c16-015（右）と翌朝の cnews-013a〜cnews-013b（左、右は大山）だけに出し、c16-002（心の声）・c16-004（一枚絵）・c16-005〜c16-014・c16-016 以降・cnews-014 以降には出さない',
  JSON.stringify(allIds.filter((id) => shownAt(id).includes('sasaki/game-uniform-daydream'))) === JSON.stringify(['c16-004a', 'c16-015', 'cnews-013a', 'cnews-013b']) && shownAt('c16-004a') === 'sasaki/game-uniform-daydream' &&
  shownAt('c16-015') === 'sasaki/game-uniform-daydream' && ['cnews-013a', 'cnews-013b'].every((id) => shownAt(id) === 'sasaki/game-uniform-daydream,oyama/practice-normal') &&
  ['c16-014', 'c16-016', 'c16-017', 'c16-020', 'c16-022', 'cnews-013', 'cnews-014', 'cnews-016', 'c17-001', 'c17-002'].every((id) => !shownAt(id).includes('sasaki')) &&
  V.stateAt(G, 'c16-004a').portraits.right?.expr === 'game-uniform-daydream' && ['c16-002', 'c16-004', 'c16-005', 'c16-006'].every((id) => shownAt(id) === '-'));
check('陶酔の差分は通常の佐々木と同じ寸法・同じ描画範囲で、game.css に専用の大きさ・位置の指定がない（急に拡大しない）', !/sasaki-game-uniform-daydream/.test(read('game.css')));
check('新聞の一枚絵の区間は立ち絵を重ねず、大山は cnews-014 で部室を出たあと残らない', ['cnews-010', 'cnews-011c'].every((id) => shownAt(id) === '-') && shownAt('cnews-014') === 'oyama/practice-normal' && shownAt('cnews-015') === '-');
check('負傷姿（松葉杖）は病院の診察のあと（c18-020〜）と敗戦後の柵（c20-007〜008）だけで、復帰後のグラウンドには出さない',
  allIds.filter((id) => shownAt(id).includes('school-summer-injured')).every((id) => /^c18-0(2[0-8])$|^c20-00[78]$/.test(id)) && shownAt('c21-002').includes('oyama/practice-normal') && ['c18-018', 'c18-019'].every((id) => !shownAt(id).includes('oyama')));
check('100m離れたバス停の大山を、美空・剛と同じ並びで見せない（c24-008〜c24-013-3 は立ち絵なし）', ['c24-008', 'c24-011', 'c24-013-3'].every((id) => shownAt(id) === '-'));
check('田原・小宮の分岐：美空は通り過ぎるまで（c26a-007〜009、c26b-006〜008a）で、そのあと残さない', !shownAt('c26a-009a').includes('misora') && !shownAt('c26b-009').includes('misora') && shownAt('c26a-008').includes('misora/windbreaker-normal') && shownAt('c26b-008').includes('misora/windbreaker-normal'));
check('2年目5月の連休の練習試合（c26e-001-p1〜c26e-010）では、斎藤（帝嶺）の立ち絵を出さない', ['rookies-teirei', 'teirei-scrimmage-fielding', 'teirei-scrimmage-batting', 'teirei-scrimmage-plain', 'rookies-teirei-after'].every((k) => sceneLines(k).every((id) => !shownAt(id).includes('shinjo'))) && !G.cues.some((c) => c.portrait && c.portrait.char === 'shinjo' && /^c26/.test(c.at)));
check('美空の大きな笑顔・喜び（c35-019〜c36-020）は合う差分がないので出さない', allIds.filter((id) => /^c3(5-(019|02[01])|6-)/.test(id)).every((id) => !shownAt(id).includes('misora')));
check('名前のない人物・龍成選手・北陵監督・記者・保護者・インタビュアーは別人の素材で代用しない（使う人物は登録した12人だけ）', [...usedPortraits].every((x) => ['oyama', 'hiyori', 'nakata', 'sasaki', 'tahara', 'komiya', 'shinjo', 'muto', 'nohara', 'tsuyoshi', 'kawamoto', 'gen', 'misora'].includes(x.split('/')[0])));
// 日和の服装（第6便。docs/03-assets-and-staging.md）：背景（場所）と活動で決める。ベンチは屋根があっても屋外、屋内コンコースは帽子なし
{
  const hiyoriLines = allIds.map((id) => [id, V.stateAt(G, id)]).filter(([, st]) => [st.portraits.left, st.portraits.right].some((p) => p && p.char === 'hiyori'));
  const exprOf = (st) => [st.portraits.left, st.portraits.right].find((p) => p && p.char === 'hiyori').expr;
  const want = (id, bg) => {
    if (/^(c14-|c30-|c32b-00[1-6]|c33[d-g]-|clastout-|c34-|c36-)/.test(id) && /dugout/.test(bg)) return 'school-summer-trackpants-cap-normal'; // 大会のベンチ・決勝後の同日
    if (/^cbus-/.test(id)) return 'school-summer-trackpants-cap-normal'; // 校門での集合
    if (/concourse|hospital/.test(bg) || /^cblank-/.test(id)) return 'school-summer-trackpants-normal'; // 屋内コンコース・病院・大会後の片づけ
    if (/^(csummer|c22)-/.test(id)) return 'school-summer-normal'; // 夏の名簿の部室・引退後の引き継ぎ
    if (/lodging|clubroom/.test(bg)) return 'jersey-normal'; // 部室・冬の章間・進級後・宿
    if (/hosho-field/.test(bg)) return 'jersey-cap-normal'; // 日常の屋外練習
    return '?';
  };
  const bad = hiyoriLines.filter(([id, st]) => exprOf(st) !== want(id, st.bg)).map(([id, st]) => id + '=' + exprOf(st) + '（' + st.bg + '）');
  check('日和の服装は場所と活動で決まる（日常の屋外はジャージ＋帽子、屋内はジャージ、夏の部室と引き継ぎは夏制服、大会のベンチと集合は夏制服＋ジャージのズボン＋帽子、コンコース・病院・片づけは帽子なし）', bad.length === 0 && hiyoriLines.length > 0, bad.slice(0, 5).join(' '));
  check('旧素材 hiyori-school-summer-bench への参照・ファイル・登録が残っていない', !/school-summer-bench/.test(read('game.js') + read('game.css') + read('index.html') + read('assets/portraits/portraits-list.csv')) && !fs.existsSync(path.join(ROOT, 'assets', 'portraits', 'hiyori-school-summer-bench.webp')));
}
const portraitSpans = [
  ['c01-013', '-'], ['c01-014', 'oyama/school-winter-normal'], ['c01-020', 'oyama/school-winter-normal'], ['c01-021', '-'], ['c01-023', '-'],
  ['c04-004', '-'], ['c04-005', '-'], ['c04-007', '-'], ['c04-008', 'misora/game-uniform-normal'], ['c04-034', 'misora/game-uniform-normal'],
  ['c04-035', 'nakata/practice-normal,misora/game-uniform-normal'], ['c04-037', 'oyama/practice-normal,misora/game-uniform-normal'], ['c05-001', '-'],
  ['c05-003', '-'], ['c05-004', 'oyama/practice-normal'], ['c05-027', 'oyama/practice-normal'], ['c05o-001', 'oyama/practice-normal'], ['c05s-001', '-'],
  ['c05e-011', 'oyama/practice-normal'], ['c05e-012', '-'], ['c05b-001', 'oyama/practice-normal'],
  ['c06-008', '-'], ['c06-009', 'misora/game-uniform-normal'], ['c06b-001', '-'], ['c06e-004', 'misora/game-uniform-normal'], ['c06e-004a', 'misora/game-uniform-pale'], ['c06e-009', '-'], ['c06e-010', 'misora/game-uniform-hush'],
  ['c07-001', 'misora/game-uniform-hush'], ['c07-004', 'misora/game-uniform-hush'], ['c07-005', 'misora/game-uniform-flustered-chibi'], ['c07-006', 'nakata/practice-confronting,misora/game-uniform-normal'], ['c07-006a', 'nakata/practice-confronting,misora/game-uniform-normal'], ['c07-007', 'nakata/practice-normal,misora/game-uniform-normal'], ['c07-008', 'nakata/practice-normal,misora/game-uniform-normal'], ['c07-020', 'nakata/practice-normal'], ['c07-023', '-'], ['c07-026', 'misora/game-uniform-normal'],
  ['c07-033', 'nakata/practice-normal,misora/game-uniform-normal'], ['c08-001', 'misora/game-uniform-normal'], ['c08-020', 'misora/game-uniform-normal'], ['c08-021', 'nakata/practice-rage'], ['c08-023', 'nakata/practice-rage'], ['c08-024', 'misora/game-uniform-normal'],
  ['c08-040', 'misora/game-uniform-normal'], ['c08-041', 'nakata/practice-shock,misora/game-uniform-normal'], ['c08-043', 'nakata/practice-shock,misora/game-uniform-normal'],
  ['c04-019', 'misora/game-uniform-normal'], ['c04-022', 'nakata/practice-bashful,misora/game-uniform-normal'], ['c04-023', 'misora/game-uniform-normal'],
  ['c07-016', 'nakata/practice-normal,misora/game-uniform-flustered-chibi'], ['c07-017', 'nakata/practice-bashful'], ['c07-018', 'nakata/practice-bashful'], ['c07-019', '-'],
  ['c08b-001', 'hiyori/jersey-normal'], ['c09-001', '-'], ['c09-002', 'hiyori/jersey-cap-normal'],
  ['c09d-002', 'sasaki/practice-normal,hiyori/jersey-cap-normal'], ['c09d-010', '-'], ['c09t-001', 'hiyori/jersey-cap-normal'], ['c09t-004', 'sasaki/practice-normal,hiyori/jersey-cap-normal'],
  ['c09e-001', 'sasaki/practice-normal'], ['c09e-006', 'hiyori/jersey-normal'], ['c09e-007', 'misora/game-uniform-normal,hiyori/jersey-normal'], ['c09e-014', '-'],
  ['c10-001', '-'], ['c10-002', 'kawamoto/casual-normal'], ['c10-008', 'misora/game-uniform-normal,kawamoto/casual-normal'], ['c10-020', 'misora/game-uniform-normal,kawamoto/casual-shock'],
  ['c10-021', 'kawamoto/casual-shock'], ['c10-030', 'kawamoto/casual-angry'], ['c10-031', 'kawamoto/casual-normal'],
  ['c11s-001', 'oyama/practice-normal,kawamoto/casual-normal'], ['c11m-001', '-'], ['c11m-001c', '-'], ['c11m-001d', 'misora/pantsuit-first-day'],
  ['c11m-021', '-'], ['c11m-029', 'misora/pantsuit-first-day'], ['c11p-001', 'kawamoto/casual-normal'], ['c11a-001', 'kawamoto/casual-normal'],
  ['c11w-001', 'oyama/practice-normal,kawamoto/casual-normal'], ['c11w-006', 'oyama/practice-frustrated,kawamoto/casual-normal'], ['c11e-001', 'kawamoto/casual-normal'], ['c11e-002', '-'],
  ['c12-001', 'misora/game-uniform-normal'], ['c12-002', 'misora/game-uniform-normal,kawamoto/casual-normal'], ['c12-016', 'misora/game-uniform-normal'],
  ['c12-020', 'misora/game-uniform-normal'], ['c13-001', '-'], ['c13-013', '-'],
  ['c13-014', 'oyama/game-uniform-normal,shinjo/game-uniform-normal'], ['c13-020', 'misora/game-uniform-normal,shinjo/game-uniform-normal'], ['c13-027', 'misora/game-uniform-normal,shinjo/game-uniform-normal'],
  ['c13-028', 'misora/game-uniform-normal,hiyori/jersey-cap-normal'], ['c13-033', 'oyama/game-uniform-normal,shinjo/game-uniform-normal'], ['c13-037', 'oyama/game-uniform-normal,shinjo/game-uniform-normal'],
  ['csummer-001', 'hiyori/school-summer-normal'], ['csummer-009', 'hiyori/school-summer-normal,oyama/practice-normal'], ['csummer-010', 'sasaki/practice-normal'], ['csummer-014', 'misora/game-uniform-normal'],
  ['c14-001', '-'], ['c14-002-p1', 'hiyori/school-summer-trackpants-cap-normal,nakata/game-uniform-normal'], ['c14-002-p11', '-'], ['c14-005', 'nakata/game-uniform-normal'], ['c14-010', 'hiyori/school-summer-trackpants-cap-normal,nakata/game-uniform-normal'],
  ['c14-011-p1', '-'], ['c14-011-p6', 'misora/game-uniform-normal'], ['c14-011-p10', '-'],
  ['c15-002', 'misora/game-uniform-normal'], ['c15-005', 'misora/game-uniform-normal,sasaki/game-uniform-normal'], ['c15-007', '-'], ['c15-014', 'sasaki/game-uniform-normal'], ['c15-016a', 'sasaki/game-uniform-normal'],
  ['c15-025', 'misora/game-uniform-normal'], ['c15-029', 'misora/game-uniform-normal,sasaki/game-uniform-normal'], ['c16-001', '-'], ['c16-015', 'sasaki/game-uniform-daydream'], ['c16-016', '-'],
  ['c16-023', 'misora/game-uniform-normal'], ['cnews-001', '-'], ['cnews-005', 'oyama/practice-normal'], ['cnews-012', 'oyama/practice-normal'],
  ['c17-002', 'misora/game-uniform-normal'], ['c17-005', '-'], ['c17-024', 'misora/loungewear-summer-normal'], ['c18-pre-c', 'nakata/practice-normal,oyama/practice-normal'], ['c18-pre-f', '-'], ['c18-001-p4', 'nakata/game-uniform-normal'],
  ['c18-001-p7', 'oyama/game-uniform-normal'], ['c18-012', '-'], ['c18-017', 'hiyori/school-summer-trackpants-normal'], ['c18-027', 'hiyori/school-summer-trackpants-normal,oyama/school-summer-injured'],
  ['c19-001', '-'], ['c19-004', 'misora/game-uniform-normal'], ['c19-010', 'nakata/game-uniform-normal,misora/game-uniform-normal'], ['c19-014', 'nohara/game-uniform-normal'], ['c19-019', 'muto/game-uniform-normal'], ['c19-022', '-'],
  ['c19-025', 'nakata/game-uniform-normal,misora/game-uniform-normal'], ['c20-004', '-'], ['c20-005h', 'nohara/game-uniform-normal'], ['c20-008', 'oyama/school-summer-injured'], ['c20-009', 'nakata/game-uniform-crying-back'], ['c20-010', 'nakata/game-uniform-crying-back'], ['c20-011', '-'], ['c20-014', '-'],
  ['cblank-006', 'hiyori/school-summer-trackpants-normal'], ['cblank-012', '-'], ['c21-005', 'oyama/practice-normal'], ['c21-022a', 'oyama/practice-normal'],
  ['c22-009', 'nakata/practice-normal'], ['c22-016', 'hiyori/school-summer-normal'], ['c23-001', 'misora/windbreaker-normal'], ['c23-012', 'gen/casual-normal,misora/loungewear-winter-normal'],
  ['c24-003', 'misora/outing-normal,tsuyoshi/formal-suit-normal'], ['c24-005', 'misora/outing-normal,tsuyoshi/formal-suit-troubled'], ['c24-007c', 'misora/outing-normal,tsuyoshi/formal-suit-troubled'], ['c24-007d', 'misora/outing-normal,tsuyoshi/formal-suit-normal'], ['c24a-002', '-'], ['c24a-007a', 'tsuyoshi/formal-suit-normal'], ['c24b-003', 'misora/outing-normal,tsuyoshi/formal-suit-normal'], ['c24b-006', '-'], ['c24e-001', '-'],
  ['c25-014', 'misora/windbreaker-normal'], ['cwinter-010', 'hiyori/jersey-normal,oyama/practice-normal'], ['cwinter-030', '-'], ['csecond-003', 'hiyori/jersey-normal'], ['csecond-012', 'oyama/practice-normal'],
  ['c26-003', 'oyama/practice-normal,tahara/practice-normal'], ['c26-006', 'komiya/practice-normal'], ['c26-009', '-'],
  ['c26a-002', 'oyama/practice-normal,tahara/practice-normal'], ['c26a-008', 'misora/windbreaker-normal,tahara/practice-normal'], ['c26a-009b', 'oyama/practice-angry,tahara/practice-normal'], ['c26a-010', 'tahara/practice-normal'],
  ['c26b-002', 'oyama/practice-normal,komiya/practice-normal'], ['c26b-008', 'misora/windbreaker-normal,komiya/practice-normal'], ['c26b-009', 'komiya/practice-normal'],
  ['c26e-001-p1', 'hiyori/jersey-cap-normal'], ['c26e-001-q1', 'hiyori/jersey-cap-normal'], ['c26e-001', '-'], ['c26e-002-p8', 'hiyori/jersey-cap-normal,misora/game-uniform-normal'], ['c26e-002-z1', '-'], ['c26e-010', '-'],
  ['c27-005', 'komiya/practice-normal'], ['c27-009', 'hiyori/jersey-cap-normal,misora/game-uniform-normal'], ['c27-016', 'komiya/practice-normal'], ['c27-025', 'gen/casual-normal'], ['c28-015', 'nohara/game-uniform-normal'],
  ['c29a-003', 'hiyori/school-summer-trackpants-normal'], ['c29b-001', '-'], ['c29c-001', '-'], ['c29d-005', 'muto/game-uniform-normal,nohara/game-uniform-normal'], ['c29d-008-p2', 'oyama/game-uniform-normal'],
  ['c29f-002', 'tahara/game-uniform-normal'], ['c29g-001', 'tahara/game-uniform-normal'], ['c29h-003', 'misora/game-uniform-normal'], ['c29h-007', 'nohara/game-uniform-normal'], ['c29h-012', '-'], ['c29h-013', '-'],
  ['c29i-003', 'oyama/game-uniform-normal'], ['c29j-001', '-'], ['c29k-003', 'oyama/game-uniform-normal,misora/game-uniform-normal'], ['c29k-004', '-'],
  ['cbus-001', 'hiyori/school-summer-trackpants-cap-normal'], ['cbus-003a', '-'], ['cbus-008', '-'], ['c30-001-p2', 'hiyori/school-summer-trackpants-cap-normal'], ['c30-004', 'komiya/game-uniform-normal'], ['c30-015', 'oyama/game-uniform-normal'],
  ['c30-025-p4', 'hiyori/jersey-normal'], ['c31a-004', '-'], ['c31a-007', 'hiyori/jersey-normal'], ['c31d-002', 'hiyori/school-summer-trackpants-normal'], ['c31h-001', '-'], ['c31k-003', '-'],
  ['c32b-005', 'hiyori/school-summer-trackpants-cap-normal'], ['c32c-002', 'hiyori/jersey-normal'], ['c32d-001', 'hiyori/jersey-normal'], ['c32e-001-p4', 'tahara/game-uniform-normal'], ['c32e-002c', 'oyama/game-uniform-normal'],
  ['c32g-002', 'tahara/game-uniform-normal'], ['c32h-003', '-'], ['c32i-004', 'oyama/game-uniform-normal,tahara/game-uniform-normal'], ['c32l-001', '-'], ['c32m-003', '-'],
  ['c33a-001-p4', 'hiyori/school-summer-trackpants-normal'], ['c33a-001-p11', 'hiyori/school-summer-trackpants-normal,oyama/game-uniform-normal'], ['c33c-001', 'hiyori/school-summer-trackpants-normal'],
  ['c33d-001i', 'gen/casual-normal'], ['c33d-001k', 'kawamoto/casual-normal'], ['c33d-001n', 'hiyori/school-summer-trackpants-cap-normal'], ['c33d-001r', '-'], ['c33f-002', 'hiyori/school-summer-trackpants-cap-normal,tahara/game-uniform-normal'],
  ['c33i-004', 'tahara/game-uniform-normal'], ['c33k-001n', '-'], ['c33l-002', 'misora/game-uniform-normal,shinjo/game-uniform-normal'], ['c33l-005', 'shinjo/game-uniform-normal'], ['c33l-008', 'oyama/game-uniform-normal'],
  ['clastout-002', '-'], ['clastout-005', 'hiyori/school-summer-trackpants-cap-normal'], ['c34-003', '-'], ['c34-014', 'hiyori/school-summer-trackpants-cap-normal'], ['c35-009', 'misora/game-uniform-normal,oyama/game-uniform-normal'],
  ['c35-017', 'shinjo/game-uniform-normal'], ['c35-020', '-'], ['c36-001', '-'], ['c36-002', '-'], ['c36-015', 'gen/casual-normal'], ['c36-021', '-'], ['c36-019', 'hiyori/school-summer-trackpants-cap-normal'],
];
check('行ごとの立ち絵（左,右）：登場・退場・分岐・回想の主な行',
  portraitSpans.every(([id, want]) => shownAt(id) === want), portraitSpans.filter(([id, want]) => shownAt(id) !== want).map(([id]) => id + '=' + shownAt(id)).join(' '));

section('中田の表情差分と本文');
const expressionLines = (expr) => allIds.filter((id) => shownAt(id).split(',').includes('nakata/' + expr));
check('激怒は c08-021〜c08-023 だけ', JSON.stringify(expressionLines('practice-rage')) === JSON.stringify(['c08-021', 'c08-022', 'c08-023']), expressionLines('practice-rage').join(','));
check('照れ笑いは c04-022 と c07-017〜c07-018 だけ（美空が褒める c07-016 より前には出さない）', JSON.stringify(expressionLines('practice-bashful')) === JSON.stringify(['c04-022', 'c07-017', 'c07-018']), expressionLines('practice-bashful').join(','));
check('驚きは c08-041〜c08-043 だけで、左の枠に出る', JSON.stringify(expressionLines('practice-shock')) === JSON.stringify(['c08-041', 'c08-042', 'c08-043']) &&
  ['c08-041', 'c08-042', 'c08-043'].every((id) => V.stateAt(G, id).portraits.left.expr === 'practice-shock'));
check('激怒の区間は美空を出さず、c08-024 で美空に戻る', ['c08-021', 'c08-022', 'c08-023'].every((id) => !shownAt(id).includes('misora')) && shownAt('c08-024') === 'misora/game-uniform-normal');
const lineText = (id) => allLines.find((l) => l.id === id).text;
check('c08-021〜c08-023 は作者決定の確定文（形状の説明はせず、質問を引っ込める）', lineText('c08-021') === 'いつからお父さんに聞いてるんですか、と言いかけた。\n給水台の中田先輩と、目が合った。' && lineText('c08-022') === '……聞くのは、今度にしよう。' && lineText('c08-023') === '次は50周じゃ済まない気がした。');
check('激怒の区間の本文に、硬球の形状や表情を説明し直す文がない', ['c08-021', 'c08-022', 'c08-023'].every((id) => !/ひしゃげ|縫い目|鬼の形相/.test(lineText(id))));
check('c08-009 の給水のボトルの音は変えない', lineText('c08-009').startsWith('給水台のほうから、空のボトルをカゴに入れる音がした。'));
check('game.css の表情差分の専用表示は、表情差分の画像名だけを対象にする（ほかの立ち絵の大きさを一括で変えない）',
  (read('game.css').match(/\[src\$="([^"]+)"\]/g) || []).every((s) => /(?:nakata-practice-(?:rage|bashful|shock|confronting)|misora-game-uniform-(?:flustered-chibi|hush)|oyama-practice-angry|kawamoto-casual-shock|hirano-field-visit-vision|oyama-(?:practice-normal|game-uniform-normal)|tahara-(?:practice-normal|game-uniform-normal)|misora-loungewear-(?:summer|winter)-normal|hiyori-(?:jersey-normal|jersey-cap-normal|school-summer-normal|school-summer-trackpants-cap-normal|school-summer-trackpants-normal))\.webp/.test(s)));
check('game.css の一枚絵の調整は、平野の朝練見学だけを対象にする（新聞・白無垢の一枚絵には適用しない）', !/cnews-oyama-tears-newspaper|cbus-oyama-daydream-bride/.test(read('game.css')));

section('相対パス（公開先 /adv02/ の下で動く）');
const indexHtml = read('index.html');
const refs = [...indexHtml.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]).filter((r) => !r.startsWith('data:'));
check('index.html の参照はすべて ./ で始まる相対パス', refs.length > 0 && refs.every((r) => r.startsWith('./')), refs.join(' '));
check('index.html は固定版 0.1.0 の四ファイルを読む', ['validate.js', 'save.js', 'kit.js', 'kit.css'].every((f) => refs.some((r) => r === './kit/releases/0.1.0/' + f)));
check('index.html は engine 側の複製を読まない', !refs.some((r) => r.includes('kit/engine/')));
check('index.html は game.js を読む', refs.includes('./game.js'));
check('index.html は新作専用の game.css を、キットの後に読む', refs.indexOf('./game.css') > refs.indexOf('./kit/releases/0.1.0/kit.css'));
check('game.css はキットの配置（engine・releases）を参照しない', !/kit\/engine|releases\/0\.1\.0/.test(read('game.css')));
check('index.html の作品名は 新作の名前（ゼルグ・サンプルの名前がない）', /<title>きみのための甲子園<\/title>/.test(indexHtml) && !/ゼルグ|サンプル|novelgame01/.test(indexHtml));
check('作品データの参照に / で始まるパス・novelgame01 がない', !/['"]\/[a-z]/.test(read('game.js')) && !/novelgame01/.test(read('game.js')));

section('試験用の前提（開発用の記述を持ち込まない）');
check('index.html は kit-root と起動だけを持つ', indexHtml.includes('<div id="kit-root"></div>') && indexHtml.includes('KitEngine.start(window.KIT_GAME)'));
check('作品のどの文章にもゼルグ・サンプルの名前がない', allLines.every((l) => !/ゼルグ|ミオ|サンプル/.test(l.text)));



section('表情第1便と新聞の一枚絵');
const addedSpans = {
 'misora/game-uniform-pale': ['c06e-004a','c06e-004b','c06e-005'],
 'misora/game-uniform-angry': ['c06e-006','c06e-007'],
 'misora/game-uniform-flustered-chibi': ['c07-005','c07-016'],
 'kawamoto/casual-shock': ['c10-020','c10-021','c10-022'],
 'kawamoto/casual-angry': ['c10-029','c10-030'],
 'oyama/practice-angry': ['c10-022','c10-023','c10-024','c10-025','c10-026','c10-027','c26a-009a','c26a-009b','c26a-009c','c26a-009d','c26a-009e'],
 'oyama/practice-frustrated': ['c11w-006','c11w-007'],
};
for (const [expr, expected] of Object.entries(addedSpans)) {
 check(expr + ' は指定区間だけに出る', JSON.stringify(allIds.filter(id => shownAt(id).split(',').includes(expr))) === JSON.stringify(expected));
}
const cgKey = 'cnews-oyama-tears-newspaper';
const CG_BATCH02 = {
  'c04-misora-arrival': { lines: ['c04-005', 'c04-006', 'c04-007'], release: 'c04-008', bg: 'hosho-field-bench' },
  'c20-misora-tears': { lines: ['c20-004', 'c20-005', 'c20-005a'], release: 'c20-005b', bg: 'regional-stadium-dugout-sunset' },
  'c24-tsuyoshi-looming': { lines: ['c24-011'], release: 'c24-012', bg: 'station-plaza-autumn' },
  'c29h-misora-shadowed-smile': { lines: ['c29h-012', 'c29h-013'], release: 'c29h-013a', bg: 'regional-stadium-dugout' },
  'c35-misora-full-smile': { lines: ['c35-019', 'c35-020', 'c35-021', 'c36-001', 'c36-002'], release: 'c36-003', bg: 'koshien-dugout' },
  'c16-sasaki-daydream-bride': { lines: ['c16-004'], release: 'c16-004a', bg: 'regional-stadium-field' },
  'hirano-field-visit-vision': { lines: ['c01-009', 'c01-010', 'c01-011'], release: 'c01-012', bg: 'hosho-field-fence-morning' },
  'cbus-oyama-daydream-bride': { lines: ['cbus-003a'], release: 'cbus-004', bg: 'bus-interior' },
  'c11m-misora-first-impression': { lines: ['c11m-001k'], release: 'c11m-002', bg: 'hosho-field-afternoon' },
  'oyama-mound-set': { lines: ['c03-041'], release: 'c03-042', bg: 'hosho-field-bench' },
  'c30-koshien-before-first-game': { lines: ['c30-001-p8'], release: 'c30-002', bg: 'koshien-dugout' },
  'saito-final-at-bat': { lines: ['c33h-002-s2', 'c33h-002-s3', 'c33h-002-s4'], release: 'c33h-002-s5', bg: 'koshien-dugout' },
};
const cgIds = Object.keys(G.assets.cgs);
check('一枚絵は14枚（新聞・平野の朝練見学・佐々木の花嫁・大山の白無垢、第5便の涙・影の笑み・剛・満面の笑み・幕切れ、第7便の美空の登場、第8便の就任初日、第14便の大山のマウンド姿・甲子園初戦、第15便の最後の打席）', JSON.stringify([...cgIds].sort()) === JSON.stringify([cgKey, 'c36-ending-leap', ...Object.keys(CG_BATCH02)].sort()), cgIds.join(','));
check('一枚絵の ID はファイル名と同じで、assets/cg/ に実ファイルがある', cgIds.every((id) => G.assets.cgs[id].src === 'assets/cg/' + id + '.webp' && fs.existsSync(path.join(ROOT, G.assets.cgs[id].src))));
check('assets/cg には登録した14枚だけがある（削除した4枚・CSV・ZIP・PNG原本を置かない）', JSON.stringify(fs.readdirSync(path.join(ROOT, 'assets', 'cg')).sort()) === JSON.stringify(cgIds.map((id) => id + '.webp').sort()));
const badCg = cgIds.filter((id) => { const b = fs.readFileSync(path.join(ROOT, G.assets.cgs[id].src));
  return !(b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 16) === 'WEBPVP8 ' && (b.readUInt16LE(26) & 0x3fff) === 1920 && (b.readUInt16LE(28) & 0x3fff) === 1080); });
check('一枚絵はすべて不透明な WebP で、1920×1080px', badCg.length === 0, badCg.join(','));
check('CG 鑑賞の題名は場面名で、「妄想」「イメージ」などの説明を出さない', cgIds.every((id) => G.assets.cgs[id].title && !/妄想|イメージ|空想|想像/.test(G.assets.cgs[id].title)));
check('武藤の一枚絵は登録しない', !cgIds.some((id) => /muto/.test(id)));
const cgLines = (id) => allIds.filter((l) => V.stateAt(G, l).cg === id);
check('新聞CGは cnews-010〜cnews-011c だけに出て、cnews-012で消える', JSON.stringify(cgLines(cgKey)) === JSON.stringify(['cnews-010','cnews-011','cnews-011a','cnews-011b','cnews-011c']) && !V.stateAt(G, 'cnews-012').cg);
for (const [id, s] of Object.entries(CG_BATCH02)) {
  check(id + '：' + s.lines[0] + (s.lines.length > 1 ? '〜' + s.lines[s.lines.length - 1] : 'のみ') + 'に出て、' + s.release + 'で解除し、背景は ' + s.bg,
    JSON.stringify(cgLines(id)) === JSON.stringify(s.lines) && !V.stateAt(G, s.release).cg && V.stateAt(G, s.release).bg === s.bg && s.lines.every((l) => V.stateAt(G, l).bg === s.bg),
    cgLines(id).join(','));
}
check('幕切れ（c36-ending-leap）は本編の最後の2行（c36-020〜c36-021）だけで、本編の結末まで出す（次の c36-022 は終了画面で、一枚絵を重ねない）', JSON.stringify(cgLines('c36-ending-leap')) === JSON.stringify(['c36-020', 'c36-021']) && G.scenes['real-promise'].lines.at(-2).id === 'c36-021' && G.scenes['real-promise'].lines.at(-1).id === 'c36-022' && !V.stateAt(G, 'c36-022').cg && !G.scenes['real-promise'].next);
check('影の笑みは分岐の前の大山の心の声（c29h-013a）で解除し、勝敗どちらの経路にも残らない（勝利 c29i-001・敗北 c29j-001）', !V.stateAt(G, 'c29h-013a').cg && V.stateAt(G, 'c29h-013a').bg === 'regional-stadium-dugout' && !V.stateAt(G, 'c29i-001').cg && !V.stateAt(G, 'c29j-001').cg && V.stateAt(G, 'c29i-001').bg === 'regional-stadium-dugout');
check('満面の笑みは場面をまたいで同じ画像を続ける（キットの制約で c35-019〜c35-021 と c36-001〜c36-002 の2区間。同じ ID）', G.cues.filter((c) => c.cg && c.cg.id === 'c35-misora-full-smile').map((c) => c.at + '〜' + c.cg.until).join(',') === 'c35-019〜c35-021,c36-001〜c36-002');
check('本文枠を最初に隠す演出は c04-005・c20-004・c29h-012・c35-019 の4行だけ（game-reveal.js）、index.html は画像切り替えの後に読む',
  /REVEAL = \{ 'c04-005': 'c04-misora-arrival', 'c20-004': 'c20-misora-tears', 'c29h-012': 'c29h-misora-shadowed-smile', 'c35-019': 'c35-misora-full-smile' \}/.test(read('game-reveal.js')) && read('index.html').indexOf('./game-reveal.js') > read('index.html').indexOf('./game-stage.js'));
check('半デフォルメ版は c07-005 と c07-016 だけ。c07-006 は美空を通常の顔に戻し、左に中田の突進を出す', shownAt('c07-005') === 'misora/game-uniform-flustered-chibi' && shownAt('c07-006') === 'nakata/practice-confronting,misora/game-uniform-normal');
const REMOVED_CGS = ['c10-kawamoto-daydream-embrace', 'c13-shinjo-daydream-dinner', 'c26a-tahara-daydream-home', 'c26b-komiya-daydream-hand'];
check('削除した4枚は、登録・表示指定・ファイル・作品のコードと CSS のどこにも残らない', REMOVED_CGS.every((id) => !(id in G.assets.cgs) && !(G.cues || []).some((c) => c.cg && c.cg.id === id) && !fs.existsSync(path.join(ROOT, 'assets', 'cg', id + '.webp')) && !['game.js', 'game.css', 'index.html', 'game-stage.js', 'game-title.js'].some((f) => read(f).includes(id))));
check('5-10・5-13・5-26 の両分岐は一枚絵を出さない', allIds.filter((id) => /^c(10|13|26[ab]?)-/.test(id)).every((id) => !V.stateAt(G, id).cg));
check('5-13 c13-020〜c13-024 は通常の背景（ベンチ）のまま', ['c13-020', 'c13-021', 'c13-022', 'c13-023', 'c13-024'].every((id) => V.stateAt(G, id).bg === 'hosho-field-bench'));
check('5-26 田原・小宮の分岐は通常の背景（放課後のグラウンド）のまま', allIds.filter((id) => /^c26[ab]-/.test(id)).every((id) => V.stateAt(G, id).bg === 'hosho-field-afternoon'));
check('分岐の一枚絵の解放を補う game-cg-branches.js は削除し、index.html から読まない', !fs.existsSync(path.join(ROOT, 'game-cg-branches.js')) && !read('index.html').includes('game-cg-branches'));
// キットは並び順で手前の一枚絵を解放する。残す3枚は、すべての経路が必ず通る場面にあり、通らずに先の場面へ進む経路がない（誤解放しない）
{
  const keys = Object.keys(G.scenes);
  const refsOf = (o, out) => { if (typeof o === 'function') { for (const m of String(o).matchAll(/'([^']+)'/g)) if (G.scenes[m[1]]) out.add(m[1]); } else if (typeof o === 'string') { if (G.scenes[o]) out.add(o); } else if (o && typeof o === 'object') for (const v of Object.values(o)) refsOf(v, out); return out; };
  const succ = Object.fromEntries(keys.map((k) => { const sc = G.scenes[k]; const out = refsOf(sc.next, new Set()); refsOf(sc.choices, out); sc.lines.forEach((l) => refsOf(l.choices, out)); return [k, out]; }));
  const startScene = G.start.scene;
  const all = new Set([startScene]); const st = [startScene];
  while (st.length) { const x = st.pop(); for (const y of succ[x]) if (!all.has(y)) { all.add(y); st.push(y); } }
  const bypass = cgIds.map((id) => {
    const at = G.cues.find((c) => c.cg && c.cg.id === id).at; const sc = sceneOfLine.get(at); const ci = keys.indexOf(sc);
    if (sc === startScene) return [];
    const seen = new Set([startScene]); const q = [startScene];
    while (q.length) { const x = q.pop(); for (const y of succ[x]) if (y !== sc && !seen.has(y)) { seen.add(y); q.push(y); } }
    return [...seen].filter((k) => keys.indexOf(k) > ci).map((k) => id + '→' + k);
  }).flat();
  check('残す3枚の場面を通らずに、並び順で後の場面へ進む経路がない（全 ' + all.size + ' 場面を探索）', all.size === keys.length && bypass.length === 0, bypass.slice(0, 5).join(' '));
}
function refsAll() { return [...read('index.html').matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]); }
check('一枚絵の区間は通常の立ち絵を重ねない', allIds.filter(id => V.stateAt(G,id).cg).every(id => shownAt(id) === '-'));


// 場面案内（docs/04-system.md、game-scene-label.js）。場面名は、時期・大会や活動・場所のうち、状況の把握に必要なものを示す案内。
// 先の結果・見せ場・本心・まだ分からない人物名・経路の区分は示さない。内部の場面 ID・行 ID は変えない
{
  const TITLES = {
    'opening-ground': '1年目・春の朝｜鳳翔グラウンド',
    'practice-start': '1年目・春｜鳳翔の教室',
    'practice-infield': '1年目・春｜放課後の練習',
    'practice-outfield': '1年目・春｜放課後の練習',
    'practice-end': '1年目・春｜放課後の練習',
    'scorer-first': '1年目・春｜翌日の練習',
    'coach-arrival': '1年目・春｜試合形式の練習',
    'marriage-start': '1年目・春｜練習の終わり',
    'marriage-oyama': '1年目・春｜練習の終わり',
    'marriage-senpai': '1年目・春｜練習の終わり',
    'marriage-end': '1年目・春｜練習の終わり',
    'after-ten-more': '1年目・春｜翌日の居残り練習',
    'coaching-start': '1年目・春｜バント守備の練習',
    'coaching-ask': '1年目・春｜バント守備の練習',
    'coaching-notes': '1年目・春｜バント守備の練習',
    'coaching-end': '1年目・春｜バント守備の練習',
    'fifty-laps': '1年目・春｜バント守備の練習',
    'convenient-scorer': '1年目・春｜鳳翔グラウンドのベンチ',
    'desk-corner': '1年目・春｜鳳翔の部室',
    'hiyori-start': '1年目・春｜練習帰りのベンチ',
    'hiyori-drinks': '1年目・春｜練習帰りのベンチ',
    'hiyori-equipment': '1年目・春｜練習帰りのベンチ',
    'hiyori-end': '1年目・春｜翌日・校内の自販機前',
    'kawamoto-visit': '1年目・春｜練習後のグラウンド',
    'testimony-start': '1年目・春｜練習後のグラウンド',
    'testimony-memory': '回想｜美空の就任初日｜河本の在学中',
    'testimony-present': '1年目・春｜練習後のグラウンド',
    'testimony-ask': '1年目・春｜練習後のグラウンド',
    'testimony-wait': '1年目・春｜練習後のグラウンド',
    'testimony-end': '1年目・春｜練習後のグラウンド',
    'kawamoto-results': '1年目・春｜練習後のグラウンド',
    'shinjo-first-meeting': '1年目・5月｜帝嶺との練習試合',
    'summer-roster': '1年目・夏の県大会前｜鳳翔の部室',
    'summer-extra-practice': '1年目・夏の県大会前｜鳳翔グラウンド',
    'summer-practice-fielding': '1年目・夏の県大会前｜鳳翔グラウンド',
    'summer-practice-batting': '1年目・夏の県大会前｜鳳翔グラウンド',
    'regional-quarterfinal': '1年目・夏の県大会準々決勝｜北陵戦',
    'sasaki-called': '1年目・夏の県大会準々決勝｜北陵戦',
    'sasaki-home-run': '1年目・夏の県大会準々決勝｜北陵戦',
    'newspaper-and-scorebook': '1年目・北陵戦の翌朝｜鳳翔の部室',
    'what-her-face-means': '1年目・県大会準決勝の前｜鳳翔の部室',
    'oyama-injury': '1年目・県大会準決勝の前｜鳳翔グラウンド',
    'ryusei-defeat': '1年目・夏の県大会決勝｜龍成戦',
    'tears-after-the-final': '1年目・夏の県大会決勝｜試合のあと',
    'blank-line': '1年目・県大会のあと｜鳳翔の部室',
    'oyama-return': '1年目・夏休みの終わり｜鳳翔グラウンド',
    'nakata-handover': '1年目・秋｜鳳翔の部室',
    'gen-reads-the-records': '1年目・秋｜鳳翔の部室',
    'tsuyoshi-sighting': '1年目・秋の休日｜駅前の広場',
    'tsuyoshi-tell': '1年目・秋の休日｜駅前の広場',
    'tsuyoshi-return-bag': '1年目・秋の休日｜駅前の広場',
    'tsuyoshi-end': '1年目・秋の休日｜駅前の広場',
    'parents-and-press': '1年目・秋の練習試合のあと｜球場の通路',
    'winter-records': '1年目・12月｜鳳翔の部室',
    'second-scorebook': '2年目・4月｜鳳翔の部室',
    'tahara-and-komiya': '2年目・4月｜鳳翔グラウンド',
    'tahara-catching': '2年目・4月｜鳳翔グラウンド',
    'komiya-fielding': '2年目・4月｜鳳翔グラウンド',
    'rookies-teirei': '2年目・5月の連休｜鳳翔グラウンド',
    'teirei-scrimmage-fielding': '2年目・5月の連休｜鳳翔グラウンド',
    'teirei-scrimmage-batting': '2年目・5月の連休｜鳳翔グラウンド',
    'teirei-scrimmage-plain': '2年目・5月の連休｜鳳翔グラウンド',
    'rookies-teirei-after': '2年目・5月の連休｜鳳翔グラウンド',
    'finish-it-this-year': '2年目・夏の県大会前｜鳳翔グラウンド',
    'nohara-reanalysis': '2年目・夏の県大会｜夜の龍成の部室',
    'ryusei-rematch': '2年目・夏の県大会決勝｜龍成戦',
    'ryusei-prepared': '2年目・夏の県大会決勝｜龍成戦',
    'ryusei-unprepared': '2年目・夏の県大会決勝｜龍成戦',
    'ryusei-middle': '2年目・夏の県大会決勝｜龍成戦',
    'ryusei-recovery-choice': '2年目・夏の県大会決勝｜龍成戦',
    'ryusei-recovered': '2年目・夏の県大会決勝｜龍成戦',
    'ryusei-unrecovered': '2年目・夏の県大会決勝｜龍成戦',
    'ryusei-late': '2年目・夏の県大会決勝｜龍成戦',
    'ryusei-win': '2年目・夏の県大会決勝｜龍成戦',
    'ryusei-loss': '2年目・夏の県大会決勝｜龍成戦',
    'ryusei-summer': '2年目・夏の県大会決勝｜試合のあと',
    'bus-to-koshien': '夏の甲子園へ｜出発の朝・校門前',
    'national-opponents': '夏の甲子園・1回戦｜星浜戦',
    'konan-press': '夏の甲子園・2回戦の前｜宿',
    'konan-prepared': '夏の甲子園・2回戦の前｜宿',
    'konan-unprepared': '夏の甲子園・2回戦の前｜宿',
    'konan-recovery-choice': '夏の甲子園・2回戦｜港南戦',
    'konan-recovered': '夏の甲子園・2回戦｜港南戦',
    'konan-unrecovered': '夏の甲子園・2回戦｜港南戦',
    'konan-coach-brief': '夏の甲子園・2回戦｜港南戦',
    'konan-ninth': '夏の甲子園・2回戦｜港南戦',
    'konan-win': '夏の甲子園・2回戦｜港南戦',
    'konan-loss': '夏の甲子園・2回戦｜港南戦',
    'konan-return-bus': '夏の甲子園・2回戦のあと｜帰りのバス',
    'aotake-round-three': '夏の甲子園・3回戦｜南陵戦',
    'aotake-quarterfinal': '夏の甲子園・準々決勝｜西都戦',
    'aotake-prepared': '夏の甲子園・準々決勝の夜｜宿の食堂',
    'aotake-unprepared': '夏の甲子園・準々決勝の夜｜宿の食堂',
    'aotake-game': '夏の甲子園・準決勝｜青岳戦',
    'aotake-recovery-choice': '夏の甲子園・準決勝｜青岳戦',
    'aotake-recovered': '夏の甲子園・準決勝｜青岳戦',
    'aotake-unrecovered': '夏の甲子園・準決勝｜青岳戦',
    'aotake-battery-brief': '夏の甲子園・準決勝｜青岳戦',
    'aotake-eighth': '夏の甲子園・準決勝｜青岳戦',
    'aotake-win': '夏の甲子園・準決勝｜青岳戦',
    'aotake-loss': '夏の甲子園・準決勝｜青岳戦',
    'aotake-no-tomorrow': '夏の甲子園・決勝の日｜スタンド',
    'teirei-final': '夏の甲子園・決勝｜帝嶺学院戦',
    'teirei-prepared': '夏の甲子園・決勝｜帝嶺学院戦',
    'teirei-unprepared': '夏の甲子園・決勝｜帝嶺学院戦',
    'teirei-game': '夏の甲子園・決勝｜帝嶺学院戦',
    'teirei-recovery-choice': '夏の甲子園・決勝｜帝嶺学院戦',
    'teirei-recovered': '夏の甲子園・決勝｜帝嶺学院戦',
    'teirei-unrecovered': '夏の甲子園・決勝｜帝嶺学院戦',
    'teirei-ninth': '夏の甲子園・決勝｜帝嶺学院戦',
    'teirei-battery-brief': '夏の甲子園・決勝｜帝嶺学院戦',
    'teirei-win': '夏の甲子園・決勝｜帝嶺学院戦',
    'teirei-loss': '夏の甲子園・決勝｜帝嶺学院戦',
    'teirei-champion-shinjo': '夏の甲子園・決勝のあと｜球場の通路',
    'last-out': '夏の甲子園・決勝｜帝嶺学院戦',
    'first-koshien-title': '夏の甲子園・決勝｜試合のあと',
    'public-proposal': '夏の甲子園・決勝｜優勝インタビュー',
    'real-promise': '夏の甲子園・決勝｜優勝インタビュー',
  };
  const wrongTitle = Object.keys(G.scenes).filter((k) => G.scenes[k].title !== TITLES[k]);
  check('全 118 場面の表示名（場面の最初の案内）が一覧 TITLES のとおり（方針は docs/04-system.md「4. 場面案内」）', Object.keys(TITLES).length === 118 && wrongTitle.length === 0, wrongTitle.join(','));
  check('場面の数は 118（平野の自主練と出場で 7 場面を追加。既存の場面 ID は変えない）', Object.keys(G.scenes).length === 118);
  // 場面の途中の切り替え：作品側のファイルから読む（ブラウザ以外ではデータだけを置いて戻る）
  const W = { KIT_GAME: G };
  new Function('window', read('game-scene-label.js'))(W);
  const SW = W.GAME_SCENE_SWITCHES || [];
  check('場面の途中の切り替えは 35 か所（本編の30か所と、5つの終了画面。2年目5月の練習試合は1日の場面になり、c26e-001 の切り替えを外した。名簿の日の晩の神条家 csummer-020 を足した）', SW.length === 35, String(SW.length));
  const endSw = SW.filter((w) => ['c29k-005', 'c31k-009', 'c32m-007', 'c33l-010', 'c36-022'].includes(w.at));
  check('終了画面の案内は「後日｜（場所）」で、結末の名前や結果を出さない（敗北系：スーパーのレジ、優勝：神条家の居間）', endSw.length === 5 && endSw.every((w) => w.label === (w.at === 'c36-022' ? '後日｜神条家の居間' : '後日｜スーパーのレジ') && !w.flashback), JSON.stringify(endSw));
  const allLines = Object.keys(G.scenes).flatMap((k) => G.scenes[k].lines.map((l) => l.id));
  const prevLabel = (id) => { const sc = G.scenes[sceneOfLine.get(id)]; const i = sc.lines.findIndex((l) => l.id === id); let lab = sc.title; for (const l of sc.lines.slice(0, i)) { const w = SW.find((s) => s.at === l.id); if (w) lab = w.label; } return i === 0 ? null : lab; };
  const badSw = SW.filter((s) => !allLines.includes(s.at) || !s.label || (prevLabel(s.at) !== null ? prevLabel(s.at) === s.label : !s.flashback));
  check('切り替えの行はすべて実在し、直前の行と違う案内になる（場面の最初の行は回想の色調の指定だけ）', badSw.length === 0, badSw.map((s) => s.at).join(','));
  // 行ごとの案内と回想（ブラウザの処理と同じ規則）
  const swAt = Object.fromEntries(SW.map((s) => [s.at, s]));
  const labelAt = {}, fbAt = {};
  for (const k of Object.keys(G.scenes)) { let lab = G.scenes[k].title, fb = false; for (const l of G.scenes[k].lines) { if (swAt[l.id]) { lab = swAt[l.id].label; fb = !!swAt[l.id].flashback; } labelAt[l.id] = lab; fbAt[l.id] = fb; } }
  const fbLines = allLines.filter((id) => fbAt[id]);
  const range = (a, b) => allLines.slice(allLines.indexOf(a), allLines.indexOf(b) + 1);
  check('回想の色調は c11m-001〜c11m-029・c15-008〜c15-013・c17-002〜c17-006 だけ（区間は前回と同じ）', JSON.stringify(fbLines) === JSON.stringify([...range('c11m-001', 'c11m-029'), ...range('c15-008', 'c15-013'), ...range('c17-002', 'c17-006')]), fbLines.length + '');
  check('回想の区間の案内は「回想｜」で始まり、回想でない行は「回想｜」で始まらない', allLines.every((id) => fbAt[id] === labelAt[id].startsWith('回想｜')));
  check('回想の案内：名簿の回想は「名簿提出の前日」（c15-012「提出は明日ですよ」と一致）、就任初日は経過年数を書かない', labelAt['c15-010'] === '回想｜名簿提出の前日｜校舎の廊下' && /提出は明日/.test(lineById.get('c15-012').text) && !/年前/.test(labelAt['c11m-001']));
  const labels = [...new Set(Object.values(labelAt))];
  const SPOILER = /本塁打|負傷|けが|敗退|敗戦|勝利|決戦|涙|求婚|約束|結婚|初優勝|最後のアウト|優勝したのは|決意|復帰|回復|目撃|再分析|指名|代打|今年こそ|空いた一行|実績では|便利な部員|指導の出所|外周50周|あと10本|美空の登場|斎藤との接触|河本の来校|剛|田原|小宮|準備あり|準備なし|立て直し|経路|ルート/;
  const leaks = labels.filter((t) => SPOILER.test(t));
  check('案内（場面の表示名と途中の切り替え）に、先の結果・見せ場・本心・まだ分からない人物名・経路の区分を示す語を使わない', leaks.length === 0, leaks.join(' '));
  check('抽象的な「地方予選」「全国の相手」をやめ、「夏の県大会」「夏の甲子園」で示す', !labels.some((t) => /地方予選|全国の相手/.test(t)) && labels.some((t) => /夏の県大会/.test(t)) && labels.some((t) => /夏の甲子園/.test(t)));
  check('案内は長すぎない（20字以内。667×375 でも札に収まる）', labels.every((t) => [...t].length <= 20), labels.filter((t) => [...t].length > 20).join(' '));
  // 年次：平野の入学を基準に、2年目の4月（csecond-001）より前は「1年目」、以後は「2年目」か甲子園
  const i2 = allLines.indexOf('csecond-001');
  const yearBad = allLines.filter((id, i) => (i < i2 && /^2年目|甲子園/.test(labelAt[id])) || (i >= i2 && /^1年目/.test(labelAt[id])));
  check('年次（1年目・2年目）は本文の時系列と食い違わない', yearBad.length === 0, yearBad.slice(0, 5).join(','));
  // 本文・背景との照合（代表）
  const bgOf = (id) => V.stateAt(G, id).bg;
  const agree = [
    ['c14-001', /準々決勝/, /準々決勝/], ['c18-001', /準決勝/, /準決勝/], ['c13-001', /5月/, /5月/], ['c26e-001-p1', /5月/, /5月/], ['csecond-001', /4月/, /4月/], ['cwinter-001', /12月/, /12月/],
    ['c32a-001', /3回戦/, /3回戦/], ['c32b-001', /準々決勝/, /準々決勝/], ['c32e-001', /準決勝/, /準決勝/], ['c17-007', /前夜/, /前夜/], ['c23-005', /夜/, /晩/], ['c27-018', /夜/, /晩/],
  ].filter(([id, re, tx]) => !(re.test(labelAt[id]) && tx.test(lineById.get(id).text)));
  check('案内の回戦・月・前夜などは、その行の本文と一致する', agree.length === 0, agree.map((a) => a[0]).join(','));
  const placeBad = allLines.filter((id) => { const t = labelAt[id], b = bgOf(id) || '';
    return (/神条家/.test(t) && !/kamijo|ending-victory-misora-lounging/.test(b)) || (/病院/.test(t) && !/hospital/.test(b)) || (/宿の食堂/.test(t) && !/lodging-dining-hall/.test(b)) || (/バス/.test(t) && !/bus/.test(b)) || (/部室/.test(t) && !/clubroom/.test(b)) || (/大山の家/.test(t) && !/oyama-home/.test(b)) || (/平野の部屋/.test(t) && !/hirano-room/.test(b)); });
  check('案内の場所（神条家・病院・宿の食堂・バス・部室・大山の家・平野の部屋）は、その行の背景と一致する', placeBad.length === 0, placeBad.slice(0, 5).map((id) => id + ':' + labelAt[id] + '/' + bgOf(id)).join(' '));
  const sameName = (keys) => new Set(keys.map((k) => G.scenes[k].title)).size === 1;
  check('同じ試合・同じ時点の場面は、経路（準備・立て直し・勝利・敗退）が違っても同じ案内', sameName(['regional-quarterfinal', 'sasaki-called', 'sasaki-home-run']) && sameName(Object.keys(G.scenes).filter((k) => /^ryusei-(rematch|prepared|unprepared|middle|recovery-choice|recovered|unrecovered|late|win|loss)$/.test(k)))
    && sameName(['konan-press', 'konan-prepared', 'konan-unprepared']) && sameName(Object.keys(G.scenes).filter((k) => /^konan-(recovery-choice|recovered|unrecovered|coach-brief|ninth|win|loss)$/.test(k)))
    && sameName(Object.keys(G.scenes).filter((k) => /^aotake-(game|recovery-choice|recovered|unrecovered|battery-brief|eighth|win|loss)$/.test(k))) && G.scenes['aotake-prepared'].title === labelAt['c32b-007'] && sameName(['aotake-prepared', 'aotake-unprepared'])
    && sameName(Object.keys(G.scenes).filter((k) => /^teirei-(?!champion|scrimmage)/.test(k)).concat('last-out')) && sameName(['teirei-scrimmage-fielding', 'teirei-scrimmage-batting', 'teirei-scrimmage-plain', 'rookies-teirei-after']) && sameName(['summer-extra-practice', 'summer-practice-fielding', 'summer-practice-batting']));
  // CG 鑑賞の題名：場面案内とは別の役割。先の展開を示す語を使わない（未解放は題名を出さない：固定キットの表示）
  const cgLeak = Object.entries(G.assets.cgs).filter(([, c]) => !c.title || SPOILER.test(c.title)).map(([id, c]) => id + ':' + c.title);
  check('CG 鑑賞の題名は、先の展開・結果を示さない', cgLeak.length === 0, cgLeak.join(' '));
  const idxRefs = [...read('index.html').matchAll(/src="([^"]+)"/g)].map((m) => m[1]);
  check('index.html は場面案内 game-scene-label.js を game-ui.js の後に、「次の選択肢まで」game-nextchoice.js をその後に、表示領域に合わせた配置 game-layout.js をその後に、終了画面 game-ending.js をその後に、章から始める game-chapters.js をその後に、登場人物紹介 game-profiles.js を最後に読む（game-flashback.js は読まない）', idxRefs.indexOf('./game-scene-label.js') > idxRefs.indexOf('./game-ui.js') && idxRefs.indexOf('./game-ui.js') >= 0 && idxRefs.indexOf('./game-nextchoice.js') > idxRefs.indexOf('./game-scene-label.js') && idxRefs[idxRefs.length - 4] === './game-layout.js' && idxRefs[idxRefs.length - 3] === './game-ending.js' && idxRefs[idxRefs.length - 2] === './game-chapters.js' && idxRefs[idxRefs.length - 1] === './game-profiles.js' && !idxRefs.includes('./game-flashback.js') && !fs.existsSync(path.join(ROOT, 'game-flashback.js')));
}


// 人物名の変更（docs/02-characters-and-timeline.md「2. 斎藤の内部IDが shinjo であること」）：新庄柔斗 → 斎藤柔斗。表示名・本文・資料・画像ファイル名は斎藤、保存に関わる内部 ID は維持
{
  const OLD = '新' + '庄';
  const shown = [G.title, ...Object.values(G.speakers), ...Object.values(G.scenes).flatMap((sc) => [sc.title, ...sc.lines.map((l) => l.text), ...(sc.choices || []).map((c) => c.text)]), ...Object.values(G.assets.cgs).map((c) => c.title)];
  check('プレイヤー向けの表示（本文・話者・選択肢・場面名・CG 鑑賞の題名）に旧名がない', !shown.some((t) => String(t).includes(OLD)));
  check('話者の表示名は「斎藤」（話者キーは保存・既読に関わる内部 ID の shinjo のまま）', G.speakers.shinjo === '斎藤' && !Object.keys(G.speakers).includes('saito'));
  check('本文の姓は「斎藤」に統一（斉藤・齋藤・齊藤・さいとう・サイトウの表記ゆれがない）', !shown.some((t) => /斉藤|齋藤|齊藤|さいとう|サイトウ/.test(String(t))) && lineById.get('c13-001c').text.includes('斎藤柔斗') && lineById.get('c13-023').text.includes('帝嶺の斎藤です'));
  // 登場・映像・過去の対戦への言及・勝敗の各経路で、同じ名前
  const mention = (keys) => keys.every((k) => G.scenes[k].lines.some((l) => l.text.includes('斎藤') || l.speaker === 'shinjo'));
  check('斎藤の登場（1年目5月の練習試合）・龍成戦での言及・決勝（準備・当日の確認・勝ち・負け）・表彰のあと・優勝インタビューで、名前が「斎藤」', mention(['shinjo-first-meeting', 'ryusei-middle', 'teirei-final', 'teirei-prepared', 'teirei-game', 'teirei-recovered', 'teirei-unrecovered', 'teirei-battery-brief', 'teirei-win', 'teirei-loss', 'teirei-champion-shinjo', 'last-out', 'public-proposal']));
  // 現行のコード・資料・素材一覧に旧名を残さない（旧表記の既読を引き継ぐ処理の対応表だけは理由がある。資料は内部ID shinjo が旧い姓に由来することだけを書く）
  const files = ['game.js', 'game.css', 'index.html', 'README.md', 'assets/portraits/portraits-list.csv', ...fs.readdirSync(ROOT).filter((f) => /^game-.*\.js$/.test(f)), ...DOCS_MD];
  const allowed = { 'game-seen-carry.js': 2 };
  const leftover = files.filter((f) => { const n = read(f).split(OLD).length - 1; return n > (allowed[f] || 0); });
  check('現行のコード・資料・素材一覧に旧名がない（旧い表記は、既読の引き継ぎ game-seen-carry.js の対応表だけ）', leftover.length === 0, leftover.join(','));
  // 画像ファイル名：saito- に変更し、内容は変えない
  const crypto = require('crypto');
  const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, f))).digest('hex');
  check('斎藤の立ち絵は saito-game-uniform-normal.webp・saito-school-winter-normal.webp（リネームのみ。内容のハッシュは変更前と同じ）',
    sha('assets/portraits/saito-game-uniform-normal.webp') === 'f66ddecb62ff1ec4567479799ea1af3ee4e73570190b61926bd659e38d04a09a' && sha('assets/portraits/saito-school-winter-normal.webp') === '6a28655b6ab64560a98ebfdca8cf5d9d32debfcd6e4a8990ae8e1fc56e63fc6a'
    && G.assets.portraits.shinjo['game-uniform-normal'] === 'assets/portraits/saito-game-uniform-normal.webp' && G.assets.portraits.shinjo['school-winter-normal'] === 'assets/portraits/saito-school-winter-normal.webp');
  const assetNames = fs.readdirSync(path.join(ROOT, 'assets'), { recursive: true }).map(String);
  check('現行の素材のファイル名に shinjo を含むものがない', !assetNames.some((f) => /shinjo/i.test(f)), assetNames.filter((f) => /shinjo/i.test(f)).join(','));
  const codeAndCss = ['game.js', 'game.css', 'index.html', 'assets/portraits/portraits-list.csv', ...fs.readdirSync(ROOT).filter((f) => /^game-.*\.js$/.test(f))];
  check('旧画像パス（shinjo-….webp）への参照がコード・CSS・素材一覧にない', !codeAndCss.some((f) => /shinjo-[a-z-]+\.webp/.test(read(f))));
  check('保存に関わる内部 ID は維持（話者・人物キー shinjo、場面 ID shinjo-first-meeting・teirei-champion-shinjo、削除済み一枚絵の ID）', 'shinjo' in G.assets.portraits && !!G.scenes['shinjo-first-meeting'] && !!G.scenes['teirei-champion-shinjo'] && lineById.get('c13-015').speaker === 'shinjo');
  check('index.html は既読の引き継ぎ game-seen-carry.js を、キットの起動の直後に読む', /KitEngine\.start\(window\.KIT_GAME\);<\/script>\n<script src="\.\/game-seen-carry\.js"><\/script>/.test(read('index.html')));
}


// 選択肢の文言の調整（直前の描写と選択後の行動をつなぐ）。表示文言だけを変え、順序・移動先・フラグ・条件は変えない
{
  const EXPECT = {
    'testimony-present': [['自分から河本さんに聞き返す', 'testimony-ask', null], ['大山の反応を待つ', 'testimony-wait', null]],
    'tsuyoshi-sighting': [['先に大山たちへ、監督の弟だと伝える', 'tsuyoshi-tell', null], ['先に監督へ忘れ物を届ける', 'tsuyoshi-return-bag', null]],
    'tahara-and-komiya': [['田原の捕球練習を見に行く', 'tahara-catching', null], ['小宮のいる内野へ行く', 'komiya-fielding', null]],
    'ryusei-rematch': [['去年の記録と今大会の映像を比べる', 'ryusei-prepared', { ryuseiPrep: true }], ['先に先輩たちへ打順表のコピーを届ける', 'ryusei-unprepared', null]],
    'aotake-quarterfinal': [['南陵戦の映像を見直し、球の高さを記録する', 'aotake-prepared', { aotakePrep: true }], ['相手の打順を整理する', 'aotake-unprepared', null]],
    'aotake-recovery-choice': [['ミットが上がっていたことを田原に聞く', 'aotake-recovered', { aotakeRecovery: true }], ['残りの打順を先に確認する', 'aotake-unrecovered', null]],
    'teirei-recovery-choice': [['斎藤の踏み出しについて田原に聞く', 'teirei-recovered', { teireiRecovery: true }], ['日和と帝嶺の走者を確認する', 'teirei-unrecovered', null]],
  };
  const bad = Object.entries(EXPECT).filter(([k, exp]) => { const cs = G.scenes[k].choices || [];
    return cs.length !== exp.length || cs.some((c, i) => c.text !== exp[i][0] || c.to !== exp[i][1] || JSON.stringify(c.set || null) !== JSON.stringify(exp[i][2]) || !!c.when); }).map(([k]) => k);
  check('7場面・9項目の選択肢の文言を調整し、順序・移動先・フラグ・条件は従来どおり', bad.length === 0, bad.join(','));
  const OLD = ['去年の資料を見返す', '先に先輩たちへ打順表の写しを届ける', '投手陣全体の資料を整理する', '平野が聞き返す', '先に選手へ弟だと伝える', '先に美空へ荷物を届ける', '小宮の用事を手伝う', '先に部員の用事を片づける', '前の試合から大山の球の高さを記録する', '田原に捕球位置の変化を聞く', '斎藤の踏み出しを田原と照合する', '残りの走者の傾向をまとめる'];
  const docs = ['game.js', ...DOCS_MD];
  check('変更前の選択肢の文言が、作品データと現行の資料に残らない', !docs.some((f) => OLD.some((t) => read(f).includes(t))));
  check('選択肢は選択前に分からない結論（直球が浮く・肩が開かない など）を先に示さない', !Object.values(EXPECT).flat().some(([t]) => /浮|高くなって|開かない|開いてない|待てる/.test(t)));
}


// 平野の選手としての練習と出場（docs/scenario/02-first-summer.md、docs/scenario/04-second-spring.md）
{
  const xp = G.scenes['summer-extra-practice'];
  const rosterIds = G.scenes['summer-roster'].lines.map((l) => l.id);
  check('1年目の夏の自主練：名簿の場面（csummer-019 で監督を追い、その晩の神条家 csummer-020〜csummer-025 で終わる）のあとに別の日として入り、北陵戦の前で合流する',
    JSON.stringify(rosterIds.slice(rosterIds.indexOf('csummer-019'))) === JSON.stringify(['csummer-019', 'csummer-020', 'csummer-021', 'csummer-022', 'csummer-023', 'csummer-024', 'csummer-025'])
    && /^その晩、神条家。/.test(lineById.get('csummer-020').text) && /名簿を出してから何日か/.test(xp.lines[0].text)
    && ['summer-practice-fielding', 'summer-practice-batting'].every((k) => G.scenes[k].next === 'regional-quarterfinal'));
  {
    // 1年目の夏の大山の起用（docs/01-story-guide.md「1年目の夏の大山の起用」）
    const order = ['summer-roster', 'summer-extra-practice', 'regional-quarterfinal', 'sasaki-called', 'sasaki-home-run', 'newspaper-and-scorebook', 'what-her-face-means', 'oyama-injury'].flatMap((k) => G.scenes[k].lines.map((l) => l.id));
    const night = ['csummer-020', 'csummer-021', 'csummer-022', 'csummer-023', 'csummer-024', 'csummer-025'].map((id) => lineById.get(id));
    const policy = ['csummer-023', 'c14-001b', 'c14-001e', 'cnews-018'].map((id) => lineById.get(id));
    check('1年目の夏の起用：厳の心の声（csummer-023）→ 美空が伝える（c14-001b）→ 先輩の受け取り（c14-001e）→ 平野の理解（cnews-018）の順で、負傷（c18-007）より前',
      ['csummer-023', 'c14-001b', 'c14-001e', 'cnews-018', 'c18-007'].every((id, i, a) => i === 0 || order.indexOf(a[i - 1]) < order.indexOf(id))
      && policy[0].speaker === 'gen' && /^（.*）$/s.test(policy[0].text) && policy[1].speaker === 'misora' && policy[1].text === '大山は、ライト。'
      && policy[2].speaker === 'senpai' && /^（.*）$/s.test(policy[2].text) && policy[3].speaker === 'hirano' && /すごいな、神条監督。）$/.test(policy[3].text));
    check('1年目の夏の起用：厳の場面に美空・平野の台詞はなく、起用の理由に怪我・学年・弱点を持ち出さない',
      night.every((l) => !['misora', 'hirano'].includes(l.speaker)) && /部屋へ上がったあと/.test(night[0].text)
      && !policy.concat(night).some((l) => /怪我|けが|1年だから|制球|体力/.test(l.text)));
  }
  check('自主練の選択肢は2つ（守備・打撃）。どちらも選手として前へ進む選択で、フラグは hiranoFieldWork・hiranoBatWork だけを立てる',
    JSON.stringify(xp.choices.map((c) => [c.text, c.to, c.set])) === JSON.stringify([['先輩のノックで、セカンドに入る', 'summer-practice-fielding', { hiranoFieldWork: true }], ['岡田と交代で、置きティーを打つ', 'summer-practice-batting', { hiranoBatWork: true }]]));
  check('選択前に、両方の行動（先輩のノック・岡田の置きティー）と、記録の仕事が済んでいることを示す', /ノック/.test(lineById.get('cxp-003').text) && /置きティー/.test(lineById.get('cxp-005').text) && /記録の仕事は、もう終わっている/.test(lineById.get('cxp-009').text));
  const usesNew = Object.entries(G.scenes).filter(([k, sc]) => typeof sc.next === 'function' && /hirano(Field|Bat)Work/.test(String(sc.next))).map(([k]) => k);
  const prepUsesNew = Object.values(G.scenes).some((sc) => (sc.choices || []).some((c) => c.when && /hiranoF|hiranoB/.test(String(c.when))));
  check('自主練のフラグは、平野の出場の分かれ道（rookies-teirei）だけで読み、試合の準備・勝敗の判定には使わない', JSON.stringify(usesNew) === '["rookies-teirei"]' && !prepUsesNew);
  check('技術の整合：ベースへ入る足は中学からの反復（冬の投内連係 cwinter-028 と同じ）。高校で磨くのは打球への1歩目／ストレートへの間に合わせ方',
    /ベースへ入る足なら、中学から毎日やってきた/.test(lineById.get('cxf-003').text) && /中学のとき、捕ることばっかり考えて/.test(lineById.get('cwinter-028').text) && /足の運びはずっと練習してた/.test(lineById.get('cwinter-028').text) && /中学では、足を高く上げて/.test(lineById.get('cxb-003').text));
  check('一度で完成させない：守備は浮くのが早すぎる失敗、打撃は最初の詰まりと、最後まで残る足の上がり', /浮くのが早すぎた/.test(lineById.get('cxf-008').text) && /詰まった/.test(lineById.get('cxb-006').text) && /ときどき足が上がっていた/.test(lineById.get('cxb-012').text));
  check('2年目5月の連休の練習試合：起用の理由（後半は控えの2年と1年を順に出す）と、出場中の記録は日和が受け持つ', /控えの2年と1年を順に出す/.test(lineById.get('c26e-002-p1').text) && /^代わるね。記録はつけておくから。$/.test(lineById.get('c26e-002-p5').text) && !/字/.test(lineById.get('c26e-002-p5').text) && /日和の字/.test(lineById.get('c26e-002-z1').text));
  check('出場前の美空とのやり取り：近くにいてほしい美空と、「俺も選手ですよ。試合、出たいです」。出場は取り消さない', lineById.get('c26e-002-p8').speaker === 'misora' && /近くにいてくれたほうが/.test(lineById.get('c26e-002-p8').text) && lineById.get('c26e-002-p9').text === '監督、俺も選手ですよ。試合、出たいです。' && /行ってらっしゃい/.test(lineById.get('c26e-002-p11').text));
  check('成果：守備は1つの打球処理（1塁でアウト）、打撃は1本の中前打。得点は動かさず、旧い保存の共通描写は選択を前提にしない',
    /1塁手の胸に収まった/.test(lineById.get('c26f-005').text) && /中前/.test(lineById.get('c26g-007').text) && /その回は終わった/.test(lineById.get('c26g-006').text)
    && !G.scenes['teirei-scrimmage-plain'].lines.some((l) => /去年の夏|ノックのたび|置きティー|岡田|浮かせ|すり足/.test(l.text)));
  const newLines = ['summer-extra-practice', 'summer-practice-fielding', 'summer-practice-batting', 'teirei-scrimmage-fielding', 'teirei-scrimmage-batting', 'teirei-scrimmage-plain'].flatMap((k) => G.scenes[k].lines.map((l) => l.id));
  check('平野の立ち絵は出さない。プレー中（出場の3場面）と自主練の場面は、立ち絵を出さない', newLines.every((id) => shownAt(id) === '-') && !G.cues.some((c) => c.portrait && c.portrait.char === 'hirano' && /^(cx|c26[fgh]|c26e-002-)/.test(c.at)));
  check('既存の見せ場を維持：大山の先発と田原の捕球・岡田の声掛け・小宮の中継。試合後は記録の受け取りと確認だけ（斎藤との挨拶は削除）', ['c26e-001', 'c26e-001-p31', 'c26e-002'].every((id) => lineById.has(id)) && G.scenes['rookies-teirei-after'].lines.map((l) => l.id).join(',') === 'c26e-002-z1,c26e-002-z2,c26e-010');
  // バント守備に足した笑い（c06-009a-j1〜j4）は作者の判断で削除した（版 2026.12-2、docs/01-story-guide.md）
  const cs = G.scenes['coaching-start'].lines.map((l) => l.id);
  check('バント守備の追加の笑い（c06-009a-j1〜j4）は削除し、c06-009a のあとは c06-009b へ続く。選択肢と分岐は変えない',
    !cs.some((id) => /^c06-009a-j/.test(id)) && cs[cs.indexOf('c06-009a') + 1] === 'c06-009b' && !SCENARIO_TEXT.includes('にやけてる')
    && JSON.stringify(G.scenes['coaching-start'].choices.map((c) => c.to)) === '["coaching-ask","coaching-notes"]');
  const xpDoc = docSections(['summer-extra-practice', 'summer-practice-fielding', 'summer-practice-batting']).map((sec) => sec.trim().split(/\n\n+/).filter((p) => !p.startsWith('**')));
  const xpAct = ['summer-extra-practice', 'summer-practice-fielding', 'summer-practice-batting'].map((k) => G.scenes[k].lines.map((l) => (l.speaker ? G.speakers[l.speaker] + '｜' : '') + l.text));
  check('本文と話者がシナリオ資料（docs/scenario/）と一致する：summer-extra-practice', JSON.stringify(xpDoc) === JSON.stringify(xpAct));
  // 旧い保存（2026.11-5）からの移行：位置・既存のフラグ・既読・CG 解放は保ち、自主練は「未選択」（両方 false）
  const prevGame = { ...G, dataVersion: '2026.11-5', flags: Object.fromEntries(Object.entries(G.flags).filter(([k]) => !/^hirano/.test(k))) };
  const prevFlags = { ryuseiPrep: true, ryuseiRecovery: false, konanPrep: false, konanRecovery: true, aotakePrep: false, aotakeRecovery: false, teireiPrep: false, teireiRecovery: false };
  const prevRec = { v: 1, game: G.id, dataVersion: '2026.11-5', flagSchema: saves.flagSchema(prevGame), auto: { at: 'c26e-001-p20', flags: prevFlags, dataVersion: '2026.11-5' }, // c26e-001-p20 は版 2026.12-5 で削除（c26e-001-p1 へ移る）
    slots: [{ at: 'csummer-018', flags: prevFlags, dataVersion: '2026.11-5' }, { at: 'c31a-003', flags: prevFlags, dataVersion: '2026.11-5' }, null],
    seen: ['c26e-001-p1#' + V.hashLine(lineById.get('c26e-001-p1')), 'c13-002#' + V.hashLine(lineById.get('c13-002'))], gallery: { 'c04-misora-arrival': true } };
  const mig = saves.assess(G, prevRec, JSON.stringify(prevRec));
  const want = { ...prevFlags, hiranoFieldWork: false, hiranoBatWork: false };
  check('旧版 2026.11-5 の保存は移行され、位置・既存のフラグ・既読・CG 解放を保ち、自主練は未選択（両方 false）になる',
    mig.mode === 'migrated' && mig.record.auto.at === 'c26e-001-p1' && JSON.stringify(mig.record.auto.flags) === JSON.stringify(want)
    && mig.record.slots[0].at === 'csummer-018' && mig.record.slots[1].at === 'c31a-003' && mig.record.slots.slice(0, 2).every((p) => JSON.stringify(p.flags) === JSON.stringify(want))
    && mig.record.seen.length === 2 && mig.record.gallery['c04-misora-arrival'] === true, JSON.stringify(mig.record && mig.record.auto));
  check('それより前の各版（2026.10-1〜2026.11-4）からの移行も、自主練は未選択になる', ['2026.10-1', '2026.11-1', '2026.11-2', '2026.11-3', '2026.11-4'].every((v) => { const f = G.migrations[v].flags({ ryuseiPrep: true, ryuseiRecovery: false, konanPrep: false, konanRecovery: false, aotakePrep: false, aotakeRecovery: false, teireiPrep: false, teireiRecovery: false }, {}); return f.hiranoFieldWork === false && f.hiranoBatWork === false; }));
}


// 野球の表現の考査（docs/01-story-guide.md）。自然さは通読と根拠で確かめる。ここでは、直した状況の整合（表裏・打順・保存の移し先）を確かめる
{
  // 版 2026.12-1 の保存：削除した行の位置は c06-009b へ。フラグ（自主練の選択を含む）・手動保存・既読・CG 解放は保つ
  const prev = { ...G, dataVersion: '2026.12-1' };
  const f = { ryuseiPrep: true, ryuseiRecovery: false, konanPrep: false, konanRecovery: true, aotakePrep: false, aotakeRecovery: false, teireiPrep: false, teireiRecovery: false, hiranoFieldWork: false, hiranoBatWork: true };
  const rec = { v: 1, game: G.id, dataVersion: '2026.12-1', flagSchema: saves.flagSchema(prev), auto: { at: 'c06-009a-j3', flags: f, dataVersion: '2026.12-1' },
    slots: [{ at: 'c06-009a-j1', flags: f, dataVersion: '2026.12-1' }, { at: 'c29a-001-p14', flags: f, dataVersion: '2026.12-1' }, null],
    seen: ['c06-009a#' + V.hashLine(lineById.get('c06-009a')), 'c06-009a-j2#00000000'], gallery: { 'c04-misora-arrival': true } };
  const m = saves.assess(G, rec, JSON.stringify(rec));
  check('版 2026.12-1 の保存は移行され、削除した行（c06-009a-j1〜j4）の位置は c06-009b から再開する。フラグ・自主練の選択・手動保存・既読・CG 解放は保つ',
    m.mode === 'migrated' && m.record.auto.at === 'c06-009b' && m.record.slots[0].at === 'c06-009b' && m.record.slots[1].at === 'c29a-001-p14'
    && JSON.stringify(m.record.auto.flags) === JSON.stringify(f) && m.record.seen.length === 1 && m.record.gallery['c04-misora-arrival'] === true, JSON.stringify(m.record && m.record.auto));
  // 表裏：鳳翔が後攻の試合で、7回表が終わって次が鳳翔の攻撃
  check('龍成戦（2年目）：7回表が終わって鳳翔の攻撃の前（大山がヘルメット、田原が次の攻撃を待つ）。立て直しの根拠は「前の回」', /^7回表が終わっても/.test(lineById.get('c29d-008').text) && /ヘルメット/.test(lineById.get('c29d-008-p3').text) && /次の攻撃/.test(lineById.get('c29e-001').text) && /^前の回、走者がいたときも/.test(lineById.get('c29f-002-p1').text));
  check('青岳戦：7回表が終わって2対2、そのあと鳳翔の7回裏', /^7回表が終わって2対2/.test(lineById.get('c32e-004').text) && /鳳翔の7回裏が始まった/.test(lineById.get('c32h-001').text));
  check('武藤を語る先輩（c29a-001-p15）：詰まっても飛ばされた経験を、外野への警戒と「捕るまで打ち取ったと思わない」につなげる', /詰まっても持ってく/.test(lineById.get('c29a-001-p15').text) && /頭越されんな/.test(lineById.get('c29a-001-p15').text) && !/ちゃんと捕る/.test(lineById.get('c29a-001-p15').text) && /挙げた手のずっと上を越えてった/.test(lineById.get('c29a-001-p11').text));
}


// 河本の報告（kawamoto-results）：美空の2行。河本をよく知る相手への言い方にしない（認識は「見たことがある」程度。説明は足さない）
check('c12-009 は「……それだけ？」、c12-018 は「……あの人、何の用だったの？」（話者は美空、行IDと前後は変えない）',
  lineById.get('c12-009').speaker === 'misora' && lineById.get('c12-009').text === '……それだけ？'
  && lineById.get('c12-018').speaker === 'misora' && lineById.get('c12-018').text === '……あの人、何の用だったの？'
  && G.scenes['kawamoto-results'].lines.map((l) => l.id).join(',') === ['c12-001', 'c12-002', 'c12-003', 'c12-004', 'c12-005', 'c12-006', 'c12-007', 'c12-008', 'c12-009', 'c12-010', 'c12-011', 'c12-012', 'c12-013', 'c12-014', 'c12-015', 'c12-016', 'c12-017', 'c12-018', 'c12-019', 'c12-020'].join(','));


// 第8便：就任初日の美空（docs/03-assets-and-staging.md）。河本の記憶に焼き付いた初対面の美空。c11m-001k の1行だけ、台詞と同時に出す
{
  const crypto = require('crypto');
  const id = 'c11m-misora-first-impression';
  const f = path.join(ROOT, 'assets', 'cg', id + '.webp');
  check('第8便の一枚絵は納品ファイルのまま（SHA-256 一致、1920×1080 の不透明 WebP）', crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex') === 'a4390e06d55f528eaa4121ddd6f06ac303ef7adaeb0ff94ddbf6e1af7f05a456');
  check('CG 鑑賞の題名は「就任初日」', G.assets.cgs[id].title === '就任初日');
  const lines = allIds.filter((l) => V.stateAt(G, l).cg === id);
  check('表示は c11m-001k（河本「……う、美しい……。」）の1行だけ。前後（c11m-001j・c11m-002）は通常の回想の画面', JSON.stringify(lines) === '["c11m-001k"]' && lineById.get('c11m-001k').text === '……う、美しい……。' && !V.stateAt(G, 'c11m-001j').cg && !V.stateAt(G, 'c11m-002').cg);
  check('表示中は立ち絵を重ねず、解除の行（c11m-002）でその行本来の美空（就任初日のスーツ、右）へ戻る。背景は回想のグラウンドのまま', shownAt('c11m-001k') === '-' && shownAt('c11m-001j') === 'misora/pantsuit-first-day' && shownAt('c11m-002') === 'misora/pantsuit-first-day' && shownAt('c11m-003') === 'misora/pantsuit-first-day' && ['c11m-001j', 'c11m-001k', 'c11m-002'].every((l) => V.stateAt(G, l).bg === 'hosho-field-afternoon'));
  check('一枚絵の導入で本文枠を隠す行（game-reveal.js）には加えない（台詞と同時に出す）', !read('game-reveal.js').includes('c11m-001k'));
  check('素材一覧・ZIP・管理IDの一覧を assets/cg に置かない', !fs.readdirSync(path.join(ROOT, 'assets', 'cg')).some((n) => /\.(csv|zip|png)$/i.test(n)));
}


// 第14便：大山のマウンド姿（5-3 c03-041）と甲子園初戦の開始前（星浜戦 c30-001-p8）。どちらも1行だけ出す（docs/03-assets-and-staging.md）
{
  const crypto = require('crypto');
  const HASH = { 'oyama-mound-set': 'b53653dd602f97810d10521bedb448df04781df8ad9ae70972e084f97bbfaf4d', 'c30-koshien-before-first-game': 'd4172f800418754b7a1db2ac0ef80f3466094f07689028326dddd5b24afba97f' };
  check('第14便の一枚絵2枚は納品ファイルのまま（SHA-256 一致）', Object.entries(HASH).every(([id, h]) => crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, 'assets', 'cg', id + '.webp'))).digest('hex') === h));
  check('CG 鑑賞の題名は「マウンドの大山」「甲子園初戦」で、それより前の一枚絵のあとに並ぶ（その後ろは第15便の最後の打席だけ）', G.assets.cgs['oyama-mound-set'].title === 'マウンドの大山' && G.assets.cgs['c30-koshien-before-first-game'].title === '甲子園初戦'
    && JSON.stringify(Object.keys(G.assets.cgs).slice(-3)) === JSON.stringify(['oyama-mound-set', 'c30-koshien-before-first-game', 'saito-final-at-bat']));
  const sc = G.scenes['scorer-first'].lines.map((l) => l.id);
  check('大山のマウンド姿：c03-041（投球前）の1行だけ。直前の c03-040-p1 は投げる前の手元の挿絵のまま、c03-042 でベンチの通常画面へ戻る。表示中は立ち絵を重ねない',
    lineById.get('c03-041').text === '最初の打者がバットを構えた。\n大山は1塁側を一度見てから、足を上げた。' && V.stateAt(G, 'c03-040-p1').bg === 'insert-pitch-grip' && !V.stateAt(G, 'c03-040-p1').cg
    && shownAt('c03-041') === '-' && shownAt('c03-042') === '-' && sc.indexOf('c03-042') === sc.indexOf('c03-041') + 1 && sc.indexOf('c03-042-p1') === sc.indexOf('c03-042') + 1);
  const no = G.scenes['national-opponents'].lines.map((l) => l.id);
  const p8 = lineById.get('c30-001-p8');
  check('甲子園初戦：c30-001-p7 と c30-002 のあいだに話者なしの c30-001-p8 を1行だけ足す（確定本文）',
    no.indexOf('c30-001-p8') === no.indexOf('c30-001-p7') + 1 && no.indexOf('c30-002') === no.indexOf('c30-001-p8') + 1 && !p8.speaker
    && p8.text === 'スタンドの歓声が、すぐそこに聞こえる。\nここで負ければ、俺たちの夏は終わる。');
  check('甲子園初戦：表示中は日和の立ち絵を重ねず、c30-002 から既存の指定（小宮、右）に戻る', shownAt('c30-001-p7').includes('hiyori/') && shownAt('c30-001-p8') === '-' && shownAt('c30-002') === 'komiya/game-uniform-normal');
  check('第14便の2行は、本文枠を先に隠す行（game-reveal.js）に加えない', !/c03-041|c30-001-p8/.test(read('game-reveal.js')));
  check('第14便の素材一覧・ZIP・管理IDを assets/cg に置かない', !fs.readdirSync(path.join(ROOT, 'assets', 'cg')).some((n) => /\.(csv|zip|png)$/i.test(n)));
}

// 第15便：決勝9回裏、斎藤の最後の打席（teirei-ninth c33h-002-s2〜c33h-002-s4）と、決勝の斎藤を補強する本文（docs/03-assets-and-staging.md、docs/scenario/06-koshien.md）
{
  const crypto = require('crypto');
  check('第15便の一枚絵は納品ファイルのまま（SHA-256 一致）', crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, 'assets', 'cg', 'saito-final-at-bat.webp'))).digest('hex') === '9c154618cdbb30dbeda4ff82fbb7f94e1be49e05fa2e756e81eb1a56e567bd35');
  check('CG 鑑賞の題名は「最後の打席」で、一覧の末尾（それまで最後だった甲子園初戦のあと）に並ぶ', G.assets.cgs['saito-final-at-bat'].title === '最後の打席' && Object.keys(G.assets.cgs).at(-1) === 'saito-final-at-bat' && Object.keys(G.assets.cgs).at(-2) === 'c30-koshien-before-first-game');
  check('最後の打席の表示指定は1つだけ（c33h-002-s2〜c33h-002-s4）', G.cues.filter((c) => c.cg && c.cg.id === 'saito-final-at-bat').map((c) => c.at + '〜' + c.cg.until).join(',') === 'c33h-002-s2〜c33h-002-s4');
  const ids = (key) => G.scenes[key].lines.map((l) => l.id);
  const seq = (key, list) => { const a = ids(key); const i = a.indexOf(list[0]); return i >= 0 && JSON.stringify(a.slice(i, i + list.length)) === JSON.stringify(list); };
  const sp = (id) => lineById.get(id).speaker || '';
  check('初回：c33d-001（先頭の斎藤が打席に入る）→ 構えの描写と平野の心の声・先輩の対戦経験（s1〜s5）→ センター前の安打（s6）→ 守備の声（p1・p2）→ 出塁後の圧力（s7・s8）→ 先制（c33d-001a）の順',
    seq('teirei-game', ['c33d-001', 'c33d-001-s1', 'c33d-001-s2', 'c33d-001-s3', 'c33d-001-s4', 'c33d-001-s5', 'c33d-001-s6', 'c33d-001-p1', 'c33d-001-p2', 'c33d-001-s7', 'c33d-001-s8', 'c33d-001a'])
    && ids('teirei-game')[0] === 'c33d-001' && /センター前/.test(lineById.get('c33d-001-s6').text) && !/センター前/.test(lineById.get('c33d-001').text));
  check('初回の話者：平野の心の声（s1）、先輩（s3・s5）、平野（s4）、平野の心の声（s8）。新しい話者キーを足さない',
    sp('c33d-001-s1') === 'hirano' && sp('c33d-001-s3') === 'senpai' && sp('c33d-001-s4') === 'hirano' && sp('c33d-001-s5') === 'senpai' && sp('c33d-001-s8') === 'hirano' && !sp('c33d-001-s2') && !sp('c33d-001-s6') && !sp('c33d-001-s7')
    && /^（.*）$/s.test(lineById.get('c33d-001-s1').text) && /^（.*）$/s.test(lineById.get('c33d-001-s8').text));
  check('6回：勝ち越しの c33d-001l のあと、斎藤の声掛け（s9〜s11）を挟んで日和と平野のやり取り（c33d-001m）へ',
    seq('teirei-game', ['c33d-001l', 'c33d-001-s9', 'c33d-001-s10', 'c33d-001-s11', 'c33d-001m']) && sp('c33d-001-s10') === 'shinjo');
  check('8回：同点（c33d-002 は「3対3。」まで）→ 平野の心の声と記録の線（s1・s2）→ 9回の準備（s3）で場面を終え、分岐の行き先は変えない',
    seq('teirei-game', ['c33d-002', 'c33d-002-s1', 'c33d-002-s2', 'c33d-002-s3']) && ids('teirei-game').at(-1) === 'c33d-002-s3' && /3対3。$/.test(lineById.get('c33d-002').text)
    && /9回の先頭打者/.test(lineById.get('c33d-002-s3').text) && sp('c33d-002-s1') === 'hirano' && String(G.scenes['teirei-game'].next).includes("f.teireiPrep ? 'teirei-ninth' : 'teirei-recovery-choice'"));
  check('9回裏：c33h-002 → s1 → 既存の c33h-002a〜002d → 打席の斎藤（s2）・先輩（s3・s4）→ 平野の心の声（s5）・大山（s6）→ 日和の「2アウト。あと1つ。」（c33h-002e）と手の震え（c33h-002f）で場面を終える',
    seq('teirei-ninth', ['c33h-002', 'c33h-002-s1', 'c33h-002a', 'c33h-002b', 'c33h-002c', 'c33h-002d', 'c33h-002-s2', 'c33h-002-s3', 'c33h-002-s4', 'c33h-002-s5', 'c33h-002-s6', 'c33h-002e', 'c33h-002f'])
    && ids('teirei-ninth').at(-1) === 'c33h-002f' && sp('c33h-002-s3') === 'senpai' && sp('c33h-002-s4') === 'senpai' && sp('c33h-002-s5') === 'hirano' && lineById.get('c33h-002e').text === '2アウト。あと1つ。'
    && String(G.scenes['teirei-ninth'].next).includes("(f.teireiPrep || f.teireiRecovery) ? 'teirei-battery-brief' : 'teirei-loss'"));
  check('最後の打席：表示中は立ち絵を重ねず、背景は甲子園のベンチのまま。直前（c33h-002d）と解除の行（s5・s6）も立ち絵なし',
    ['c33h-002d', 'c33h-002-s2', 'c33h-002-s3', 'c33h-002-s4', 'c33h-002-s5', 'c33h-002-s6', 'c33h-002e'].every((l) => shownAt(l) === '-' && V.stateAt(G, l).bg === 'koshien-dugout') && !V.stateAt(G, 'c33h-002d').cg);
  check('最後の打席：勝敗の分岐の前（teirei-ninth の中）で解除し、勝利（c33i-001・c33j-001）・敗北（c33k-001）のどちらにも残らない',
    ['c33h-002-s5', 'c33h-002-s6', 'c33h-002e', 'c33h-002f', 'c33i-001', 'c33j-001', 'c33k-001'].every((l) => !V.stateAt(G, l).cg) && sceneOfLine.get('c33h-002-s4') === 'teirei-ninth');
  check('最後の打席は本文枠を先に隠す行（game-reveal.js）に加えず、専用の配置・倍率の指定（game.css）も持たない', !/c33h-002|saito-final/.test(read('game-reveal.js')) && !read('game.css').includes('saito-final-at-bat'));
  check('本文の球種の表記：追加した行に「真っすぐ／まっすぐ」を使わない', allIds.filter((id) => /^c33[dh]-00[12]-s\d+$/.test(id)).every((id) => !/真っすぐ|まっすぐ/.test(lineById.get(id).text)));
  check('第15便の素材一覧・ZIP・管理IDを assets/cg に置かない', !fs.readdirSync(path.join(ROOT, 'assets', 'cg')).some((n) => /\.(csv|zip|png)$/i.test(n)));
}

// 決勝：田原・小宮から見た斎藤（心の声。docs/02-characters-and-timeline.md の 6）と、左打ちとの整合（c33j-001）
{
  const ids = G.scenes['teirei-game'].lines.map((l) => l.id);
  const seq = (list) => { const i = ids.indexOf(list[0]); return i >= 0 && JSON.stringify(ids.slice(i, i + list.length)) === JSON.stringify(list); };
  const L = (id) => lineById.get(id);
  check('3回表：斎藤の好返球（c33d-001b）のあと、ベンチの前の小宮を地の文で示してから小宮の心の声（k2・k3）、帝嶺のベンチ（c33d-001c）へ',
    seq(['c33d-001b', 'c33d-001b-k1', 'c33d-001b-k2', 'c33d-001b-k3', 'c33d-001c']) && !L('c33d-001b-k1').speaker && /小宮/.test(L('c33d-001b-k1').text)
    && ['c33d-001b-k2', 'c33d-001b-k3'].every((id) => L(id).speaker === 'komiya' && /^（[\s\S]*）$/.test(L(id).text)));
  check('8回裏：斎藤の心の声（c33d-001r）のあと、田原を地の文で示してから田原の心の声（t2・t3）、左前の安打（c33d-002）へ。カウントを書かないので「追い込んでも」は使わない',
    seq(['c33d-001q', 'c33d-001r', 'c33d-001r-t1', 'c33d-001r-t2', 'c33d-001r-t3', 'c33d-002']) && !L('c33d-001r-t1').speaker && /田原/.test(L('c33d-001r-t1').text)
    && ['c33d-001r-t2', 'c33d-001r-t3'].every((id) => L(id).speaker === 'tahara' && /^（[\s\S]*）$/.test(L(id).text)) && !/追い込/.test(L('c33d-001r-t3').text));
  check('田原・小宮の行は立ち絵・一枚絵を出さず、背景は甲子園のベンチ（3回表）・前後と同じ（8回裏）', ['c33d-001b-k1', 'c33d-001b-k2', 'c33d-001b-k3', 'c33d-001r-t1', 'c33d-001r-t2', 'c33d-001r-t3'].every((id) => shownAt(id) === '-' && !V.stateAt(G, id).cg && V.stateAt(G, id).bg === 'koshien-dugout'));
  check('左打ち：c33j-001 は内寄りの直球を、肩を開かずにバットを内から出して3塁側へファウル（「引っ張って」は使わない）。帝嶺の選手の「合ってるぞ」はそのまま',
    L('c33j-001').text === '1球目。田原が内寄りに構え、大山が膝の高さに直球を投げた。\n斎藤は肩を開かずにバットを内から出し、3塁側へ鋭いファウルを打った。' && L('c33j-001a').text === '合ってるぞ、斎藤！　今のタイミングだ！');
}

// 河本の証言・平野が聞き返す分岐の末尾（c11a-007）：先輩の同調を、大山の一言に置き換えた（行IDは維持）
check('c11a-007 は大山「平野、お前モテねえだろ。」。直前の河本の台詞と平野の地の文は維持し、先輩のうなずきは残さない',
  lineById.get('c11a-007').speaker === 'oyama' && lineById.get('c11a-007').text === '平野、お前モテねえだろ。'
  && lineById.get('c11a-005').speaker === 'kawamoto' && lineById.get('c11a-006').text === 'むしろ俺のほうが気の利かないことを言ったみたいな顔をされた。'
  && G.scenes['testimony-ask'].lines.at(-1).id === 'c11a-007' && !G.scenes['testimony-ask'].lines.some((l) => /うなずいた/.test(l.text)) && G.scenes['testimony-ask'].next === 'testimony-end');


// 第9便：田原と武藤の立ち絵を差し替え（作者判断。docs/03-assets-and-staging.md）。納品ファイルのまま、同名で置く
{
  const crypto = require('crypto');
  const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, 'assets', 'portraits', f + '.webp'))).digest('hex');
  check('第9便の3枚（田原の練習着・試合用、武藤の試合用）は納品ファイルのまま（SHA-256 一致）',
    sha('tahara-practice-normal') === '68a3df3441adf18b13ecf9efc50ff650580bd78733de40cae00786a9db9eaff3'
    && sha('tahara-game-uniform-normal') === '68ba254a206c445eeace64f4a9b8b15e038811a1ad067a975dbf7844670110bb'
    && sha('muto-game-uniform-normal') === '5f453b29829ce6c657af17c0a5c23cb0154f422badfb91c78893d055a1e2864a');
  check('本文は変えない：csecond-012 の大山の呼び方と、c26-001 の肩幅の記述', /あのデブ、使えそうだな/.test(lineById.get('csecond-012').text) && /大山より肩幅があった/.test(lineById.get('c26-001').text));
  // 田原は練習着・試合用の2枚に共通の倍率（通常の92%）を当てる（docs/03-assets-and-staging.md「5.5」）。武藤は既定のまま
  const css = read('game.css');
  const taharaRules = css.match(/[^{}]*tahara[^{}]*\{[^}]*\}/g) || [];
  check('武藤の立ち絵に専用の倍率・位置の指定を足していない（既定の規則のまま）', !/muto/.test(css));
  check('田原の2枚（練習着・試合用）は同じ規則で、高さのある画面 71.8%（通常 78% の92%）、高さの小さい画面 152（165 の92%）・4 下げる。衣装で尺度が変わらない',
    taharaRules.length === 2
    && /\.kit-portrait-img\[src\$="tahara-practice-normal\.webp"\],\s*\.kit-portrait-img\[src\$="tahara-game-uniform-normal\.webp"\]\s*\{\s*height: 71\.8%;\s*\}/.test(taharaRules[0])
    && /game-compact \.kit-portrait-img\[src\$="tahara-practice-normal\.webp"\],\s*\.kit-root\.game-compact \.kit-portrait-img\[src\$="tahara-game-uniform-normal\.webp"\]\s*\{\s*height: calc\(152 \* var\(--ph\)\); max-width: none; margin-top: calc\(4 \* var\(--ph\)\);\s*\}/.test(taharaRules[1]),
    taharaRules.map((r) => r.replace(/\s+/g, ' ').slice(-200)).join(' / '));
}

// 佐々木の本塁打から翌朝・北陵戦の回想まで（2026年12月の作者指示。docs/scenario/02-first-summer.md ほか）
{
  const order = Object.values(G.scenes).flatMap((sc) => sc.lines.map((l) => l.id));
  const t = (id) => lineById.get(id).text;
  check('c16-004（花嫁の一枚絵）は「花嫁姿の美空が、佐々木に微笑んでいた。／……佐々木には、そう見えていた。」に変え、一枚絵の表示・解除（c16-004〜c16-004a）と前後の心の声は維持',
    t('c16-004') === '花嫁姿の美空が、佐々木に微笑んでいた。\n……佐々木には、そう見えていた。' && V.stateAt(G, 'c16-004').cg === 'c16-sasaki-daydream-bride' && !V.stateAt(G, 'c16-004a').cg
    && /この打席のためだったんだね/.test(t('c16-002')) && /俺の嫁に/.test(t('c16-004a')));
  check('翌朝の二言（cnews-013a 佐々木・cnews-013b 大山）は、大山の退出（cnews-014）の直前に置き、映像の声とスコアブック（cnews-014〜cnews-015）へつなぐ',
    lineById.get('cnews-013a').speaker === 'sasaki' && t('cnews-013a') === 'ふふ……大山。俺の勝ちだ……。' && lineById.get('cnews-013b').speaker === 'oyama' && t('cnews-013b') === 'うるせえ！　なんだ、その顔！'
    && order.indexOf('cnews-013a') === order.indexOf('cnews-013') + 1 && order.indexOf('cnews-013b') === order.indexOf('cnews-013a') + 1 && order.indexOf('cnews-014') === order.indexOf('cnews-013b') + 1
    && /^大山は新聞の切れ端に目もくれず、部室を出た。\n廊下の向こうで、再生を少し戻してくれという声が聞こえた。$/.test(t('cnews-014')) && /大山のマスから佐々木先輩のマスまで/.test(t('cnews-015'))
    && !/誰だてめえ/.test(t('cnews-013b')));
  check('翌朝の末尾（cnews-016）と回想の入り（c17-001）を、スコアブックを見返す流れにつなぐ。回想の本文（c17-002〜）は維持',
    t('cnews-016') === '新聞の切れ端を重ねて机の端に寄せ、\nもう一度、昨日のスコアに目を落とした。' && t('c17-001') === '昨日のスコアを見返しているうちに、\n監督の妙な笑顔を思い出した。'
    && /^まだ負けていた。/.test(t('c17-002')) && G.scenes['newspaper-and-scorebook'].next === 'what-her-face-means');
  check('c16-015（生還して監督を探す）の本文は変えない', t('c16-015') === 'ホームを踏むと、ベンチの部員が一斉に先輩の名前を叫んだ。\n佐々木先輩は何人もの腕の間から、監督の顔を探していた。');
}

// 龍成戦（2年目）：美空の小遣いの一文と、分岐の前の大山の心の声（2026年12月の作者指示。docs/scenario/05-second-summer-regional.md）
{
  const order = Object.values(G.scenes).flatMap((sc) => sc.lines.map((l) => l.id));
  const late = G.scenes['ryusei-late'];
  check('c29h-011 は「この試合に勝てば、また小遣いがもらえる。」「口元を少し緩めた」に変える（行 ID は維持）',
    lineById.get('c29h-011').text === '鳳翔ベンチ。\n美空は予約控えを鞄へしまった。\nこの試合に勝てば、また小遣いがもらえる。\n発売日に店へ行くところを思い浮かべ、口元を少し緩めた。');
  const o = lineById.get('c29h-013a');
  check('野原の内心（c29h-013）の直後、勝敗の分岐の前の共通部分の最後に、大山の心の声 c29h-013a を置く。追加の落ち・平野の突っ込みは足さない',
    o && o.speaker === 'oyama' && o.text === '（ふっ……俺に決めさせるためかよ。\nまったく、初めての共同作業ってわけか。）' && order.indexOf('c29h-013a') === order.indexOf('c29h-013') + 1
    && late.lines.at(-1).id === 'c29h-013a' && typeof late.next === 'function' && late.next({ ryuseiPrep: true }) === 'ryusei-win' && late.next({}) === 'ryusei-loss'
    && G.scenes['ryusei-win'].lines[0].id === 'c29i-001' && G.scenes['ryusei-loss'].lines[0].id === 'c29j-001');
  check('c29h-013a は一枚絵を外した通常画面（ベンチ）で、右に大山の試合用。勝利の経路は大山が続き（c29i-001）、敗北の経路（c29j-001）では消える',
    shownAt('c29h-013a') === 'oyama/game-uniform-normal' && !V.stateAt(G, 'c29h-013a').cg && V.stateAt(G, 'c29h-013').cg === 'c29h-misora-shadowed-smile' && shownAt('c29h-013') === '-'
    && shownAt('c29i-001') === 'oyama/game-uniform-normal' && shownAt('c29j-001') === '-');
}

// 本文の点検（docs/01-story-guide.md）：確定修正7行
{
  const t = (id) => lineById.get(id).text;
  check('点検の確定修正（c06-009b・c08-024・c09t-009・csecond-009・c19-001・c30-010e・c33j-003）が入っている',
    /1つ取って、もう列の後ろへ戻る/.test(t('c06-009b')) && /^質問の続きを急いで書いた。\n書いたところを/.test(t('c08-024')) && /振り返った先輩に、それも手渡した/.test(t('c09t-009'))
    && /邪魔にならないようにか、/.test(t('csecond-009')) && /ライトの欄には、昨日代わりに入った先輩/.test(t('c19-001')) && /ランナーがいても低めに投げ切れる/.test(t('c30-010e'))
    && /代走のほうが先だった。\n小宮は球をつかむと、/.test(t('c33j-003')));
  check('保留の候補（c15-008 など）は本文を変えていない', /候補の表と名簿/.test(t('c15-008')));
}

// 第10便：中田の泣く後ろ姿（docs/03-assets-and-staging.md）と、駅前の平野の心の声
{
  const crypto = require('crypto');
  const order = Object.values(G.scenes).flatMap((sc) => sc.lines.map((l) => l.id));
  check('中田の後ろ姿は第11便（背番号5入り）の納品ファイルのまま（SHA-256 一致）。立ち絵の差分として登録し、一枚絵・CG 鑑賞には登録しない',
    crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, 'assets', 'portraits', 'nakata-game-uniform-crying-back.webp'))).digest('hex') === '119e800f91f3d2cbdba0ed09b08d8365033684729ad0a8076c63764729f3322d'
    && G.assets.portraits.nakata['game-uniform-crying-back'] === 'assets/portraits/nakata-game-uniform-crying-back.webp' && !JSON.stringify(G.assets.cgs).includes('crying-back') && G.assets.portraits.nakata['game-uniform-normal']);
  check('中田の後ろ姿は c20-009〜c20-010 の右だけに出し、c20-011（控えの先輩）で消す。美空の涙の一枚絵（c20-004〜c20-005a）には重ねず、ほかの人物も出さない',
    JSON.stringify(allIds.filter((id) => shownAt(id).includes('crying-back'))) === JSON.stringify(['c20-009', 'c20-010']) && ['c20-009', 'c20-010'].every((id) => shownAt(id) === 'nakata/game-uniform-crying-back' && !V.stateAt(G, id).cg)
    && ['c20-008', 'c20-011', 'c20-014', 'c20-018'].every((id) => !shownAt(id).includes('nakata')) && V.stateAt(G, 'c20-005a').cg === 'c20-misora-tears' && !shownAt('c20-005a').includes('nakata'));
  check('中田の後ろ姿に専用の倍率・位置・揺れの指定を足していない（通常の立ち絵と同じ規則）', !/crying-back/.test(read('game.css')) && !/crying-back/.test(['game-reveal.js', 'game-layout.js', 'game-stage.js'].map(read).join('')));
  check('c20-009・c20-010 の本文は変えない', lineById.get('c20-009').text === '声のした方を向きかけて、中田先輩の肩が揺れているのに気づいた。' && lineById.get('c20-010').text === '美空監督は……今年こそ、俺と結婚したかったはずなのに……。');
  const h = lineById.get('c24-007b-p1');
  check('駅前：美空の紹介（c24-007b）の直後、平野の挨拶（c24-007c）の前に、平野の心の声 c24-007b-p1「（全然似てない……遺伝子どうなってるんだ。）」を置く（分岐の前の共通部分）',
    h && h.speaker === 'hirano' && h.text === '（全然似てない……遺伝子どうなってるんだ。）' && order.indexOf('c24-007b-p1') === order.indexOf('c24-007b') + 1 && order.indexOf('c24-007c') === order.indexOf('c24-007b-p1') + 1
    && lineById.get('c24-007c').text === 'はじめまして。野球部の平野です。' && G.scenes['tsuyoshi-sighting'].lines.some((l) => l.id === 'c24-007b-p1') && (G.scenes['tsuyoshi-sighting'].choices || []).length > 0);
}

// 剛の困り顔と、弟への「ぐだぐだ言わないの」（5-24 tsuyoshi-sighting。docs/03-assets-and-staging.md「5.3」、docs/02-characters-and-timeline.md「3. 神条美空」）
{
  const crypto = require('crypto');
  const order = allIds;
  const troubled = allIds.filter((id) => shownAt(id).includes('tsuyoshi/formal-suit-troubled'));
  const want = order.slice(order.indexOf('c24-005'), order.indexOf('c24-007d'));
  check('剛の困り顔は納品ファイルのまま（SHA-256 一致）。立ち絵の差分として登録し、一枚絵・CG 鑑賞には登録しない',
    crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, 'assets', 'portraits', 'tsuyoshi-formal-suit-troubled.webp'))).digest('hex') === '800aaa8878c33c4dbcd700b7bad9275f4124adefffad27da085877d51509a352'
    && G.assets.portraits.tsuyoshi['formal-suit-troubled'] === 'assets/portraits/tsuyoshi-formal-suit-troubled.webp' && G.assets.portraits.tsuyoshi['formal-suit-normal'] === 'assets/portraits/tsuyoshi-formal-suit-normal.webp'
    && !/troubled/.test(JSON.stringify(G.assets.cgs)) && !fs.existsSync(path.join(ROOT, 'assets', 'cg', 'tsuyoshi-formal-suit-troubled.webp')));
  check('剛の困り顔は c24-005（「荷物があるんだって」）〜c24-007c（平野の挨拶）の右だけ。登場（c24-001〜c24-003）と平野への挨拶 c24-007d 以降は通常の顔、ほかの行・分岐には出さない',
    JSON.stringify(troubled) === JSON.stringify(want) && want.length === 7 && want.every((id) => shownAt(id) === 'misora/outing-normal,tsuyoshi/formal-suit-troubled')
    && ['c24-001', 'c24-002', 'c24-003', 'c24-007d', 'c24-007e'].every((id) => shownAt(id) === 'misora/outing-normal,tsuyoshi/formal-suit-normal')
    && shownAt('c24a-007a') === 'tsuyoshi/formal-suit-normal' && shownAt('c24b-003') === 'misora/outing-normal,tsuyoshi/formal-suit-normal', troubled.join(','));
  check('困り顔に専用の倍率・位置の指定を足していない（通常の剛と同じ規則）', !/tsuyoshi/.test(read('game.css')) && !/troubled/.test(['game-reveal.js', 'game-layout.js', 'game-stage.js'].map(read).join('')));
  check('大山の主観の一枚絵（c24-011 だけ）と、c24-013-3 の後の2つの分岐は変えない',
    V.stateAt(G, 'c24-011').cg === 'c24-tsuyoshi-looming' && !V.stateAt(G, 'c24-010').cg && !V.stateAt(G, 'c24-012').cg
    && JSON.stringify(G.scenes['tsuyoshi-sighting'].choices.map((c) => c.to)) === JSON.stringify(['tsuyoshi-tell', 'tsuyoshi-return-bag']));
  const T = (id) => lineById.get(id);
  check('駅前の会話：美空「剛、もう1軒だけ付き合って。」→ 剛「姉ちゃん、俺、結婚式の帰りだから荷物があるんだって。」→ 美空「ぐだぐだ言わないの。……」（弟には自分の口調で言う。野球部の c06e-006・厳の c17-018 は変えない）',
    T('c24-003').speaker === 'misora' && T('c24-003').text === '剛、もう1軒だけ付き合って。'
    && T('c24-005').speaker === 'tsuyoshi' && T('c24-005').text === '姉ちゃん、俺、結婚式の帰りだから荷物があるんだって。'
    && T('c24-006').speaker === 'misora' && T('c24-006').text === 'ぐだぐだ言わないの。あの店だけ。\nあんたが帰ってるときくらいしかできないんだから。'
    && order.indexOf('c24-005') === order.indexOf('c24-003') + 1 && order.indexOf('c24-006') === order.indexOf('c24-005') + 1
    && T('c06e-006').text === '……ぐだぐだ言うな。余計なことを考えるな。' && T('c17-018').text === 'ぐだぐだ言うな。店なんだから客は来る。');
}

// 美空の確認と口止め→父への質問（5-8。docs/scenario/01-first-spring.md）。PR #52 の組み替えを、2026年12月の作者指示で簡潔にした（版 2026.12-3）
{
  const sc = G.scenes['convenient-scorer'];
  const ids = sc.lines.map((l) => l.id);
  const at = (id) => ids.indexOf(id);
  const t = (id) => lineById.get(id).text;
  const sp = (id) => lineById.get(id).speaker || '';
  check('バント守備の両経路（指示の意味を聞く・去年の資料を見返す）は同じ共通場面（給水→外周50周→ベンチ）を通って 5-8 へ合流する。新しいフラグ・選択肢は足していない',
    G.scenes['coaching-ask'].next === 'coaching-end' && G.scenes['coaching-notes'].next === 'coaching-end' && G.scenes['coaching-end'].next === 'fifty-laps' && G.scenes['fifty-laps'].next === 'convenient-scorer'
    && !sc.choices && JSON.stringify(Object.keys(G.flags).sort()) === JSON.stringify(['aotakePrep', 'aotakeRecovery', 'hiranoBatWork', 'hiranoFieldWork', 'konanPrep', 'konanRecovery', 'ryuseiPrep', 'ryuseiRecovery', 'teireiPrep', 'teireiRecovery']));
  check('順序：気づき（c08-001a〜c08-001b）→ 父の関与（c08-001d）と前の監督との結びつき（c08-001e）→ 口止めと理由（c08-015〜c08-018）→ 質問を書かせる（c08-002〜c08-005）→ 書く（c08-006〜c08-024）→ 翌日の回答（c08-027）',
    ['c08-001', 'c08-014', 'c08-001a', 'c08-001b', 'c08-010', 'c08-001d', 'c08-001e', 'c08-013', 'c08-015', 'c08-016', 'c08-017', 'c08-017a', 'c08-017b', 'c08-018', 'c08-002', 'c08-003', 'c08-004', 'c08-005', 'c08-006', 'c08-007', 'c08-009', 'c08-019', 'c08-020', 'c08-021', 'c08-024', 'c08-027', 'c08-031', 'c08-033', 'c08-035', 'c08-039', 'c08-042']
      .every((id, i, a) => i === 0 || at(a[i - 1]) < at(id)) && ids[0] === 'c08-001' && ids.at(-1) === 'c08-043' && ids.length === 46);
  check('重複した確認（「今日の指示も、お父さんに聞いたんですか？」「うん。昨日。」）と、両経路を共通化するための説明（c08-001c）、c08-008 を削除した',
    ['c08-001c', 'c08-011', 'c08-012', 'c08-008'].every((id) => !lineById.has(id)) && !ids.some((id) => /お父さんに聞いたんですか|うん。昨日。|そのまま言ってるのかと思って/.test(t(id))));
  check('会話の核：美空「……なんでわかったの？」→ 平野「部室にあった、守備のファイルです。／さっきと同じ言葉が書いてあったので。」→ 美空「……父さんに教わったの。」→ 平野の心の声（前の監督・神条厳と結びつく）→ 美空「他の人には言わないで。」',
    sp('c08-001a') === 'misora' && t('c08-001a') === '……なんでわかったの？'
    && sp('c08-001b') === 'hirano' && t('c08-001b') === '部室にあった、守備のファイルです。\nさっきと同じ言葉が書いてあったので。'
    && sp('c08-001d') === 'misora' && t('c08-001d') === '……父さんに教わったの。'
    && sp('c08-001e') === 'hirano' && t('c08-001e') === '（父さんって……あのファイルの古いページに名前があった、\n神条厳監督か。）'
    && sp('c08-015') === 'misora' && t('c08-015') === '他の人には言わないで。' && t('c08-017') === 'ちょ、声。');
  check('隠す理由は2行のまま（解雇・理由は知らない・学校に聞かれるのが面倒／話すのが苦手）。平野の突っ込みは足さない',
    t('c08-017a') === '父さん、ここを解雇されたから。理由は知らないけど。\n学校に知られて、いろいろ聞かれるの、面倒だもん。' && t('c08-017b') === '私、話すの苦手だし……。'
    && t('c08-018') === '……はい。' && !ids.some((id) => /だもんって|そんな理由/.test(t(id))));
  check('前の監督のページは、両経路で「部室の守備のファイル」にある（c06-002a・c06a-007・c06b-001・c06b-002）。「去年の守備の記録を見返す」経路では平野は質問していない（c08 に質問済みの前提がない）',
    /^部室に、守備の動きをまとめたファイルがあった。/.test(t('c06-002a')) && /部室で守備のファイルを見返していたとき/.test(t('c06a-007')) && /前の監督の名前が入った古いページ/.test(t('c06a-007'))
    && /部室から借りてきた守備のファイル/.test(t('c06b-001')) && /去年の練習の記録も綴じてあって/.test(t('c06b-001')) && /前の監督の名前が入っている/.test(t('c06b-002')) && t('c06e-008') === 'でも、前の監督のページにも同じことが――'
    && !ids.some((id) => /聞いたとき|さっきの質問/.test(t(id))));
  check('口止めのあとで質問を書かせ、父へ渡す（c08-003〜c08-005）。手が止まる理由は、あの一行を書いた人が読むこと（c08-007）',
    t('c08-003') === 'バント守備で聞きたかったこと、ここに書いて。' && t('c08-005') === 'そう。それ、父さんに渡すから。' && t('c08-006') === '「2塁」と書いたところで、手が止まった。'
    && t('c08-007') === '「2つ欲しがって、ゼロにするな」。\nあの一行を書いた人が、この続きを読むことになる。' && at('c08-018') < at('c08-002'));
  check('質問のメモの受け渡しは一度だけ：c08-002 でメモ帳から切り取ったメモを置き、c08-024 で書いたメモを取られる。それより前にメモを渡す・取られる文がない。翌日の回答と、美空が名前を覚えるくだりは変えない',
    t('c08-024') === '質問の続きを急いで書いた。\n書いたところを監督に見せるつもりで持ち上げたら、\nもう端をつまんで取られていた。'
    && t('c08-002') === '監督はメモ帳から1枚切り取り、俺の前に置いた。' && ids.slice(0, at('c08-024')).every((id) => !/紙を渡し|メモを渡し|取られ|受け取/.test(t(id)))
    && t('c08-027') === '翌日、同じメモが返ってきた。\n「2塁」の字は俺のままで、その下だけ、別の人の角ばった字が並んでいた。' && t('c08-031') === '聞いたの、そっちでしょ。読んでおいて。'
    && t('c08-035') === '平野って、これ、君？' && t('c08-039') === '平野くん。この前の記録、ある？' && t('c08-042') === '……今、平野くんって言ったよな。');
  check('美空の立ち絵は会話のあいだ通常（右）。中田の激怒（c08-021〜c08-023）と美空に戻る c08-024 は変えない',
    ['c08-014', 'c08-001a', 'c08-001b', 'c08-001d', 'c08-001e', 'c08-017a', 'c08-017b', 'c08-018', 'c08-003', 'c08-020'].every((id) => shownAt(id) === 'misora/game-uniform-normal')
    && shownAt('c08-021') === 'nakata/practice-rage' && shownAt('c08-024') === 'misora/game-uniform-normal');
  check('父の退任は、本文で「解雇」と書かれている箇所（河本の回想 c11m-001a）と一致する', lineById.get('c11m-001a').text === '神条監督、解雇だってよ。');
  check('c26-006-p3 は「ブルペンへ向かう大山と、その後ろを歩く田原を追っていた。」（PR #52）',
    /ブルペンへ向かう大山と、その後ろを歩く田原を追っていた。/.test(lineById.get('c26-006-p3').text) && !allIds.some((id) => /ブルペンへ入っていく大山/.test(lineById.get(id).text)));
  // 版 2026.12-2 の保存：削除した4行の位置は流れの続きへ。フラグ・手動保存・既読・CG 解放は保つ
  const prev = { ...G, dataVersion: '2026.12-2' };
  const f = { ryuseiPrep: true, ryuseiRecovery: false, konanPrep: false, konanRecovery: true, aotakePrep: false, aotakeRecovery: false, teireiPrep: false, teireiRecovery: false, hiranoFieldWork: true, hiranoBatWork: false };
  const rec = { v: 1, game: G.id, dataVersion: '2026.12-2', flagSchema: saves.flagSchema(prev), auto: { at: 'c08-011', flags: f, dataVersion: '2026.12-2' },
    slots: [{ at: 'c08-001c', flags: f, dataVersion: '2026.12-2' }, { at: 'c08-008', flags: f, dataVersion: '2026.12-2' }, { at: 'c29a-001-p14', flags: f, dataVersion: '2026.12-2' }],
    seen: ['c08-001#' + V.hashLine(lineById.get('c08-001')), 'c08-012#00000000'], gallery: { 'c04-misora-arrival': true } };
  const m = saves.assess(G, rec, JSON.stringify(rec));
  check('版 2026.12-2 の保存は移行され、削除した行の位置は続きの行（c08-011→c08-013、c08-001c→c08-010、c08-008→c08-009）から再開する。ほかの位置・フラグ・既読・CG 解放は保つ',
    m.mode === 'migrated' && m.record.auto.at === 'c08-013' && m.record.slots[0].at === 'c08-010' && m.record.slots[1].at === 'c08-009' && m.record.slots[2].at === 'c29a-001-p14'
    && JSON.stringify(m.record.auto.flags) === JSON.stringify(f) && m.record.seen.length === 1 && m.record.gallery['c04-misora-arrival'] === true, JSON.stringify(m.record && m.record.auto));
}

// 道具と情報の表現の点検（docs/01-story-guide.md）：確定修正の代表
{
  const t = (id) => lineById.get(id).text;
  check('スコアブックは回ごとのページではなく欄（c26e-002-z1・c32f-002・c33e-001）。守った回の「4-3」と打った回の「4ゴロ」を区別する（c26h-004）',
    /8回からの欄は、日和の字だった/.test(t('c26e-002-z1')) && /^俺は7回の欄を見直した。/.test(t('c32f-002')) && /^俺は8回の欄を見ながら/.test(t('c33e-001'))
    && /守った回の「4-3」と、打った回の「4ゴロ」/.test(t('c26h-004')) && !allIds.some((id) => /回のページ|記録帳/.test(t(id))));
  check('物の名前：切り抜き（c11e-002・c12-011・c12-020）、名簿（c15-011）、紙面（cnews-006）、貼った打順表（c19-007）、組分け表と練習のノート（cwinter-002・cwinter-019）',
    /さっきの切り抜きの角/.test(t('c11e-002')) && /監督の膝からのぞく切り抜きの角/.test(t('c12-011')) && /その指には、河本さんの切り抜き/.test(t('c12-020'))
    && /俺の手から名簿を受け取った/.test(t('c15-011')) && /紙面をのぞき込んだ/.test(t('cnews-006')) && /貼られた打順表で守備位置を確かめると、日和にうなずいた/.test(t('c19-007'))
    && /組分け表の空いた枠/.test(t('cwinter-002')) && /練習のノートを棚に戻し/.test(t('cwinter-019')));
  check('複製した物は「コピー」、手で書き写すときは「書き写す」。複製物を「写し」と呼ぶ文が本文・選択肢にない（美空が名簿へ書き写し損ねた c15-010 などの、写す動作は残す）',
    !allIds.some((id) => /写し(?!た|て|損|間違)|写しを|写しの|写しと/.test(t(id).replace(/書き写/g, ''))) && !Object.values(G.scenes).some((sc) => (sc.choices || []).some((c) => /写し/.test(c.text))));
  check('質問のメモ・書き写した記録・組分け表・練習の記録・選手交代の表の呼び方（c08-033・c08-034・c08b-001・cwinter-001・c26e-002-p1・p3・p10）',
    /書き写した記録や、\n質問のメモ/.test(t('c08-033')) && /^何度目かに、書き写した記録を渡すと/.test(t('c08-034')) && /監督に渡す記録を書き写すため/.test(t('c08b-001'))
    && /明日の組分け表を広げていた/.test(t('cwinter-001')) && /^練習の記録、監督に渡しておいたよ。\n平野くんがセカンドに入ってたときのも。$/.test(t('c26e-002-p3'))
    // 日和が監督に渡したのは実際の練習の記録で、監督が練習試合で読み上げるのは選手交代の表（組分け表＝練習の予定とは呼び分ける）
    && /膝の上の選手交代の表を開いた/.test(t('c26e-002-p1')) && /^監督は手元の表と俺の顔を/.test(t('c26e-002-p10')) && !/組分け/.test(t('c26e-002-p1') + t('c26e-002-p3') + t('c26e-002-p10')));
  check('打順表のメモは両経路で打順表の裏に書き、勝利の経路で大山に差し出す（c29b-002・c29f-003・c29i-001）',
    /打順表の裏に/.test(t('c29b-002')) && /^俺は打順表の裏に、あとで大山に見せられるよう書いた。/.test(t('c29f-003')) && /打順表を差し出した/.test(t('c29i-001')));
  const pencil = allIds.filter((id) => /鉛筆/.test(t(id)));
  check('鉛筆の定型の動作を減らした（c06-005・c06e-005・c08-006・c18-006・cblank-004・c30-007・c31i-004・c34-010 から外す）。残すのは意味のある13行',
    ['c06-005', 'c06e-005', 'c08-006', 'c18-006', 'cblank-004', 'c30-007', 'c31i-004', 'c34-010'].every((id) => !/鉛筆/.test(t(id))) && pencil.length === 13, pencil.join(','));
}

// 秋の取材場面（5-25。docs/scenario/03-first-autumn-and-winter.md、docs/01-story-guide.md）
{
  const sc = G.scenes['parents-and-press'];
  const ids = sc.lines.map((l) => l.id);
  const t = (id) => lineById.get(id).text;
  const sp = (id) => lineById.get(id).speaker;
  check('c08-013 は「監督はもう一度、給水台のほうを見た。」（行IDは同じ）', t('c08-013') === '監督はもう一度、給水台のほうを見た。');
  check('5-25 の順：導入 → 記者の質問 → 美空「……あの……。」→ 母親2人 → 記者のまとめ → 書き留める記者と出口を見る監督 → 「もう帰っていい？」→ 記者が書き続ける',
    JSON.stringify(ids) === JSON.stringify(['c25-001', 'c25-002', 'c25-012', 'c25-014', 'c25-003', 'c25-004', 'c25-004a', 'c25-005', 'c25-018', 'c25-019']), ids.join(','));
  check('会話の核（作者指示）', sp('c25-012') === 'reporter' && t('c25-012') === '決勝のあと、選手にはどんな言葉を？'
    && sp('c25-014') === 'misora' && t('c25-014') === '……あの……。'
    && sp('c25-003') === 'hosho_mother' && t('c25-003') === 'うちの子、帰ってきても何も言わなかったんですよ。\nでも翌朝には、もう練習に行って。'
    && sp('c25-004') === 'other_hosho_mother' && t('c25-004') === '監督があんなに泣いてくださったでしょう。\nあの子たちにも伝わったんだと思います。'
    && sp('c25-004a') === 'reporter' && t('c25-004a') === 'なるほど。\n監督の思いに、選手たちも応えようとしているんですね。'
    && t('c25-018') === '平野くん。もう帰っていい？');
  check('写真の男たち・父親たち・紙コップ・日程表を削除し、話者の定義にも残さない。美空の「そうなんですか」や笑いの仕組みを説明する地の文はない',
    !ids.some((id) => /写真|スマホ|父親|紙コップ|日程表|そうなんですか|何も答えて/.test(t(id))) && !('visitor' in G.speakers) && !('hosho_father' in G.speakers)
    && !Object.values(G.scenes).some((s2) => s2.lines.some((l) => l.speaker === 'visitor' || l.speaker === 'hosho_father')));
  check('背景は球場の通路のまま、美空はウインドブレーカーの立ち絵（右）。母親・記者の立ち絵は出さない',
    bgAt('c25-001') === 'regional-stadium-concourse' && bgAt('c25-019') === 'regional-stadium-concourse'
    && ids.every((id) => shownAt(id) === 'misora/windbreaker-normal'));
  // 版 2026.12-3 の保存：削除した行の位置は流れの続きへ。フラグ・手動保存・既読・CG 解放は保つ
  const prev = { ...G, dataVersion: '2026.12-3' };
  const f = { ryuseiPrep: true, ryuseiRecovery: false, konanPrep: false, konanRecovery: true, aotakePrep: false, aotakeRecovery: false, teireiPrep: false, teireiRecovery: false, hiranoFieldWork: true, hiranoBatWork: false };
  const rec = { v: 1, game: G.id, dataVersion: '2026.12-3', flagSchema: saves.flagSchema(prev), auto: { at: 'c25-008', flags: f, dataVersion: '2026.12-3' },
    slots: [{ at: 'c25-013', flags: f, dataVersion: '2026.12-3' }, { at: 'c25-015', flags: f, dataVersion: '2026.12-3' }, { at: 'c25-017', flags: f, dataVersion: '2026.12-3' }],
    seen: ['c25-019#' + V.hashLine(lineById.get('c25-019')), 'c25-016#00000000'], gallery: { 'c04-misora-arrival': true } };
  const m = saves.assess(G, rec, JSON.stringify(rec));
  check('版 2026.12-3 の保存は移行され、削除した行の位置は続きの行（c25-008→c25-004a、c25-013→c25-014、c25-015→c25-005、c25-017→c25-018）から再開する。ほかの位置・フラグ・既読・CG 解放は保つ',
    m.mode === 'migrated' && m.record.auto.at === 'c25-004a' && m.record.slots[0].at === 'c25-014' && m.record.slots[1].at === 'c25-005' && m.record.slots[2].at === 'c25-018'
    && JSON.stringify(m.record.auto.flags) === JSON.stringify(f) && m.record.seen.length === 1 && m.record.gallery['c04-misora-arrival'] === true, JSON.stringify(m.record && m.record.auto));
}

// 2年目5月の練習試合の組み替え（docs/01-story-guide.md）：連休に県内の3校が鳳翔のグラウンドに集まり、各校が自校のチームで試合をする。描くのは北陵との1試合
{
  const t = (id) => lineById.get(id).text;
  const mayKeys = ['rookies-teirei', 'teirei-scrimmage-fielding', 'teirei-scrimmage-batting', 'teirei-scrimmage-plain', 'rookies-teirei-after'];
  const mayText = mayKeys.flatMap((k) => [G.scenes[k].title, ...G.scenes[k].lines.map((l) => (l.speaker ? G.speakers[l.speaker] : '') + l.text)]).join('\n');
  check('2年目5月：連休に県内の3校が鳳翔のグラウンドに集まり、描く1試合の相手は北陵（各校が自校のチームで試合をする）',
    /5月の連休/.test(t('c26e-001-p1')) && /3校/.test(t('c26e-001-p1')) && /北陵/.test(t('c26e-001-q1')) && /新しい投手を順番に/.test(t('c26e-001-q1')) && /準々決勝/.test(t('c26e-001-q2')) && /卒業/.test(t('c26e-001-q2')));
  check('2年目5月の場面に、帝嶺・斎藤・前夜の映像確認・挨拶が出ない（斎藤の話者も使わない）',
    !/帝嶺|斎藤|映像|タブレット|お父様|前日/.test(mayText) && !mayKeys.some((k) => G.scenes[k].lines.some((l) => l.speaker === 'shinjo')));
  check('場面名は「2年目・5月の連休｜鳳翔グラウンド」（内部の場面キー rookies-teirei・teirei-scrimmage-* は保存のため維持）', mayKeys.every((k) => G.scenes[k].title === '2年目・5月の連休｜鳳翔グラウンド'));
  check('残した見せ場：田原が大山を受ける・岡田の声・小宮の中継・平野の出場（3経路）・出場中は日和が記録し、試合後に平野が確かめる',
    /田原のミット/.test(t('c26e-001')) && /打たせていいぞ/.test(t('c26e-001-p31')) && /小宮/.test(t('c26e-002')) && /3塁へ投げた/.test(t('c26e-002'))
    && /日和の字/.test(t('c26e-002-z1')) && /もう一度見た/.test(t('c26e-002-z2')) && /小宮の名前を確かめた/.test(t('c26e-010')));
  check('相手も投手を試している（打席の経路・旧い保存の経路で北陵が投手を替える）', /北陵は投手を替えていた/.test(t('c26g-001')) && /北陵は投手を替えていた/.test(t('c26h-003')));
  check('1年目5月の帝嶺との練習試合（斎藤の初登場）は残す', G.scenes['shinjo-first-meeting'].title === '1年目・5月｜帝嶺との練習試合' && /帝嶺の斎藤です/.test(t('c13-023')));
  check('決勝前の「春」の情報は、1年目の春の対戦（去年の春）として示し、選択肢の意味は変えない',
    G.scenes['teirei-final'].choices.map((c) => c.text)[0] === '去年の春と今大会の斎藤の打席を比べる' && JSON.stringify(G.scenes['teirei-final'].choices.map((c) => [c.to, c.set || null])) === JSON.stringify([['teirei-prepared', { teireiPrep: true }], ['teirei-unprepared', null]])
    && ['c33a-002', 'c33a-003', 'c33b-001', 'c33f-003', 'c33g-001-p1', 'c33i-002'].every((id) => /去年の春/.test(t(id)))
    && !G.scenes['teirei-final'].lines.some((l) => /^c33a-001-p[5-9]$/.test(l.id)));
  check('決勝前は、去年の映像だけで斎藤の今を決めない（昨日の映像・今大会と比べる／田原の今日の観察と合わせる）', /昨日の映像/.test(t('c33a-003')) && /昨日の映像/.test(t('c33b-001')) && /引きつけてる/.test(t('c33f-003')));
  check('斎藤の立ち絵の出番（c26e-003・c26e-009・c33a-001-p5・c33a-001-p7 の指定）を解除した', !G.cues.some((c) => ['c26e-003', 'c26e-009', 'c33a-001-p5', 'c33a-001-p7'].includes(c.at)));
  // 版 2026.12-4 の保存：削除した行の位置は流れの続きへ。フラグ・手動保存・既読・CG 解放は保ち、本文を変えた行は既読にしない
  const prev = { ...G, dataVersion: '2026.12-4' };
  const f = { ryuseiPrep: false, ryuseiRecovery: true, konanPrep: true, konanRecovery: false, aotakePrep: false, aotakeRecovery: true, teireiPrep: true, teireiRecovery: false, hiranoFieldWork: false, hiranoBatWork: true };
  const rec = { v: 1, game: G.id, dataVersion: '2026.12-4', flagSchema: saves.flagSchema(prev), auto: { at: 'c26e-001-p15', flags: f, dataVersion: '2026.12-4' },
    slots: [{ at: 'c26e-005', flags: f, dataVersion: '2026.12-4' }, { at: 'c33a-001-p7', flags: f, dataVersion: '2026.12-4' }, { at: 'c26e-002-p8', flags: f, dataVersion: '2026.12-4' }],
    seen: ['c13-002#' + V.hashLine(lineById.get('c13-002')), 'c26e-005#00000000', 'c26e-001-p1#00000000'], gallery: { 'c04-misora-arrival': true } };
  const m = saves.assess(G, rec, JSON.stringify(rec));
  check('版 2026.12-4 の保存は移行され、削除した行の位置は続きの行（c26e-001-p15→c26e-001-p1、c26e-005→c26e-010、c33a-001-p7→c33a-001-p10）から再開する。ほかの位置・フラグ・CG 解放は保つ',
    m.mode === 'migrated' && m.record.auto.at === 'c26e-001-p1' && m.record.slots[0].at === 'c26e-010' && m.record.slots[1].at === 'c33a-001-p10' && m.record.slots[2].at === 'c26e-002-p8'
    && JSON.stringify(m.record.auto.flags) === JSON.stringify(f) && m.record.slots.every((x) => JSON.stringify(x.flags) === JSON.stringify(f)) && m.record.gallery['c04-misora-arrival'] === true, JSON.stringify(m.record && m.record.auto));
  check('移行後の既読：変えていない行の既読は残し、削除した行は落とし、本文を変えた行（c26e-001-p1 など）は既読にしない',
    m.record.seen.includes('c13-002#' + V.hashLine(lineById.get('c13-002'))) && !m.record.seen.some((x) => x.startsWith('c26e-005#'))
    && !['c26e-001-p1', 'c26e-001-q1', 'c26e-001-q2', 'c26e-001-p30', 'c26e-001', 'c26e-002-z2', 'c26e-010', 'c33a-002', 'c33a-003'].some((id) => m.record.seen.includes(id + '#' + V.hashLine(lineById.get(id)))));
  check('過去の移行（2026.10-1〜2026.12-3）も、削除した行を続きの行へ移す', ['2026.11-5', '2026.12-1', '2026.12-3'].every((v) => G.migrations[v].lines['c26e-006'] === 'c26e-010' && G.migrations[v].lines['c33a-001-p9'] === 'c33a-001-p10'));
}

// PR #53 の保留候補の確認（docs/01-story-guide.md）：作品内で判断できたものの最小修正
{
  const t = (id) => lineById.get(id).text;
  check('ノックの記録はスコアブックの余白（c04-024）、夏からは練習のノート（csummer-017）', /^ノックの記録は、どこから書こう。/.test(t('c04-024')) && /余白/.test(t('c04-024')) && /練習のノートには書く/.test(t('csummer-017')));
  check('名簿と候補の表を一緒に渡し、「コピー取っておいて」（csummer-015）。控えの欄（csummer-017）と語が重ならない。候補の表と名簿を並べる（c15-008）',
    t('csummer-015') === '平野くん。大会の名簿と、候補の表。\nスコアに使うなら、コピー取っておいて。' && /控えの欄/.test(t('csummer-017')) && /候補の表と名簿を並べ/.test(t('c15-008')));
  check('立つ位置（c23-006）、部室で眺めて閉じた図（c23-009）、交代を確かめる（c26e-010）、練習試合の記録をめくる（c27-024）、相手監督は手元の打順表に書く（c30-010g-p4）',
    /立つ位置は下に書いてある/.test(t('c23-006')) && /部室で眺めて閉じた図/.test(t('c23-009')) && /名前を確かめた/.test(t('c26e-010'))
    && /練習試合の記録をめくった/.test(t('c27-024')) && /手元の打順表の、鳳翔の捕手の名前の横/.test(t('c30-010g-p4')));
}

// 呼称・敬語・口調の点検（docs/01-story-guide.md）
{
  const t = (id) => lineById.get(id).text;
  const all = Object.values(G.scenes).flatMap((sc) => sc.lines);
  check('美空は名前を覚えたあと平野を「平野くん」と呼ぶ（c08-039 以降）。呼び捨ての「平野。」で呼びかける美空の台詞はない',
    t('c08-039') === '平野くん。この前の記録、ある？' && !all.some((l) => l.speaker === 'misora' && /(^|。)平野[。、！？]/.test(l.text)));
  check('大山は中田を「先輩」と呼ばない（c18-pre-d は「お前」）。大山の台詞に「先輩」「さん」の敬称がない',
    t('c18-pre-d') === '俺がお前と同じとこでバテると思ってんのか。' && !all.some((l) => l.speaker === 'oyama' && /先輩|さん/.test(l.text)));
  check('表記：「大山くん」（c01-015）。人名に「君」を付けない', /大山くん？/.test(t('c01-015')) && !all.some((l) => /[一-龥]君/.test(l.text)));
  check('中田の「見てたか」は日和への問い（c14-010「監督は、」）。日和は先輩の問いに丁寧語で答える（c33a-001-p3）',
    t('c14-010') === '……監督は、今の打球、見てたか？' && /^2番手の左です。/.test(t('c33a-001-p3')) && /落としてません。$/.test(t('c33a-001-p3')));
}

// 終了画面（docs/04-system.md「2.11 終了画面」）
section('終了画面');
{
  const W1 = {};
  new Function('window', read('game-ending.js'))(W1);
  const ENDS = W1.GAME_ENDING_LINES || {};
  const ENDING_SCENES = { E1: 'ryusei-summer', E2: 'konan-return-bus', E3: 'aotake-no-tomorrow', E4: 'teirei-champion-shinjo', E5: 'real-promise' };
  check('終了画面の操作（game-ending.js）の締めの行は、5つの結末の場面の最後の行と一致する',
    Object.keys(ENDS).length === 5 && Object.entries(ENDS).every(([id, e]) => ENDING_SCENES[e.ending] === e.scene && G.scenes[e.scene].lines.at(-1).id === id), JSON.stringify(ENDS));
  // 以前の確認用の入口（URL の ending の指定で終盤から始め、保存先を差し替える処理）は撤去した。通常の入口だけで起動する
  const html = read('index.html');
  const pageScripts = [...html.matchAll(/<script src="\.\/(game[^"]*\.js)"><\/script>/g)].map((m) => m[1]);
  check('撤去した確認用の入口（game-ending-check.js）のファイルと読み込みがなく、キットは game.js の直後に起動する',
    !fs.existsSync(path.join(ROOT, 'game-ending-check.js')) && !/game-ending-check/.test(html)
    && /<script src="\.\/game\.js"><\/script>\n<script>window\.KIT = KitEngine\.start\(window\.KIT_GAME\);<\/script>/.test(html));
  check('作品側のスクリプトは URL の ending の指定を読まず、保存先（localStorage）を差し替えない',
    pageScripts.every((f) => !/[?&]?ending=|GAME_ENDING_CHECK|defineProperty\(\s*window\s*,\s*['"]localStorage/.test(read(f))), pageScripts.join(','));
}

// 章から始める（docs/04-system.md「2.12」・「6.7」）：章の定義（game.js の chapters）と資料の一致、選択をやり直せる位置、既読から引き継ぐ章の条件
{
  const CH = G.chapters;
  const sceneKeys = Object.keys(G.scenes);
  check('章は9つで、id・表示名・開始行が重ならない', Array.isArray(CH) && CH.length === 9 && new Set(CH.map((c) => c.id)).size === 9 && new Set(CH.map((c) => c.title)).size === 9 && new Set(CH.map((c) => c.line)).size === 9);
  check('各章の開始行は、その場面の最初の行で、章は物語の順に並ぶ', CH.every((c) => G.scenes[c.scene] && G.scenes[c.scene].lines[0].id === c.line)
    && CH.every((c, i) => i === 0 || sceneKeys.indexOf(c.scene) > sceneKeys.indexOf(CH[i - 1].scene)));
  check('最初の章は作品の冒頭（c01-001）', CH[0].line === G.start.line);
  const choiceTargets = new Set(sceneKeys.flatMap((k) => (G.scenes[k].choices || []).map((c) => c.to)));
  const fnTargets = new Set();
  for (const k of sceneKeys) { const src = typeof G.scenes[k].next === 'function' ? G.scenes[k].next.toString() : ''; for (const m of src.matchAll(/'([a-z0-9-]+)'/g)) fnTargets.add(m[1]); }
  check('章の入口は、選択肢や勝敗で決まる分岐の片側の場面ではない（その区間の選択をやり直せる）', CH.every((c) => !choiceTargets.has(c.scene) && !fnTargets.has(c.scene)), CH.filter((c) => choiceTargets.has(c.scene) || fnTargets.has(c.scene)).map((c) => c.scene).join(','));
  const setBefore = (scene) => sceneKeys.slice(0, sceneKeys.indexOf(scene)).some((k) => (G.scenes[k].choices || []).some((c) => c.set && Object.keys(c.set).length));
  check('既読から引き継ぐ章（fromSeen）は、それより前にフラグを決める選択肢がない（開始状態が既定のフラグに決まる）', CH.filter((c) => c.fromSeen).every((c) => !setBefore(c.scene)) && CH.filter((c) => !c.fromSeen).every((c) => setBefore(c.scene)),
    CH.map((c) => c.id + ':' + !!c.fromSeen + '/' + setBefore(c.scene)).join(' '));
  const doc = read('docs/04-system.md');
  const rows = [...doc.matchAll(/^\| ([^|]+) \| `([a-z0-9-]+)` \| `([a-z0-9-]+)` \| (する|しない) \|$/gm)].map((m) => [m[1], m[2], m[3], m[4]]);
  check('docs/04-system.md「2.12」の章の表が game.js の chapters と一致する（表示名・開始場面ID・開始行ID・既読からの引き継ぎ、並び）',
    JSON.stringify(rows) === JSON.stringify(CH.map((c) => [c.title, c.scene, c.line, c.fromSeen ? 'する' : 'しない'])), JSON.stringify(rows));
  const js = read('game-chapters.js');
  check('章の記録は通常の保存とは別のキー（kit:<作品ID>:v1:chapters）に置き、通常の保存のキー・形式は変えない', /MAIN_KEY \+ ':chapters'/.test(js) && /var MAIN_KEY = 'kit:' \+ game\.id \+ ':v1'/.test(js) && G.id === 'novelgame02-koshien');
  check('章から始める画面に、場面ID・行ID・フラグ名を出さない（表示する文言に ID を含めない）', CH.every((c) => !/[a-z]/i.test(c.title)));
}

section('登場人物紹介（E5 の特典）');
{
  const PR = G.profiles;
  const NAMES = ['平野知樹', '神条美空', '大山翔', '中田', '佐々木', '日和', '河本', '斎藤柔斗', '神条厳'];
  check('紹介は指定の9人で、並びと名前が固定どおり（フルネームのない人物に名前を足さない）', Array.isArray(PR) && JSON.stringify(PR.map((p) => p.name)) === JSON.stringify(NAMES), PR && PR.map((p) => p.name).join(','));
  check('掲載しない人物（田原・小宮・武藤・剛・岡田・三浦・野原・名前のない先輩）は紹介に入れない', !PR.some((p) => /田原|小宮|武藤|剛|岡田|三浦|野原|先輩/.test(p.name)));
  check('id は重ならず、紹介文は1段落（改行なし）で空でない', new Set(PR.map((p) => p.id)).size === PR.length && PR.every((p) => typeof p.text === 'string' && p.text.length > 40 && !/\n/.test(p.text)));
  const NORMAL = ['game-uniform-normal', 'game-uniform-normal', 'game-uniform-normal', 'game-uniform-normal', 'game-uniform-normal', 'jersey-normal', 'casual-normal', 'game-uniform-normal', 'casual-normal'];
  check('立ち絵は登録済みの通常の絵（妄想・負傷・涙・怒りなどの差分を使わない）', PR.every((p, i) => p.portrait && G.assets.portraits[p.portrait.char] && typeof G.assets.portraits[p.portrait.char][p.portrait.expr] === 'string' && p.portrait.expr === NORMAL[i])
    && PR.every((p) => fs.existsSync(path.join(ROOT, G.assets.portraits[p.portrait.char][p.portrait.expr]))), PR.map((p) => p.portrait.char + ':' + p.portrait.expr).join(','));
  check('平野を記録係・スコアラーとして定義しない（主人公で野球選手）', /^本作の主人公。/.test(PR[0].text) && !/スコアラー|記録係/.test(PR[0].text));
  check('佐々木の紹介は、選ばれる未来に現実味がなかったところから代打指名で覚醒する', /現実味を持てずにいた/.test(PR[4].text) && /代打指名/.test(PR[4].text) && /覚醒/.test(PR[4].text));
  check('厳の紹介は、解雇の理由（厳しすぎるとされる練習方法）と、娘を監督に据えた事情を含む', /厳しすぎるとされる練習方法が問題視され、解雇された/.test(PR[8].text) && /娘を監督に据える/.test(PR[8].text) && !/暴力|体罰|不祥事/.test(PR[8].text));
  const doc = read('docs/04-system.md');
  const rows = [...doc.matchAll(/^\| ([1-9]) \| ([^|`]+) \| `([a-z]+)`（`([a-z-]+)`） \|$/gm)].map((m) => [Number(m[1]), m[2], m[3], m[4]]);
  check('docs/04-system.md「2.13」の掲載人物の表が game.js の profiles と一致する（並び・名前・立ち絵）', JSON.stringify(rows) === JSON.stringify(PR.map((p, i) => [i + 1, p.name, p.portrait.char, p.portrait.expr])), JSON.stringify(rows));
  const js = read('game-profiles.js');
  check('解放は E5 の終了画面の行の既読（現在の本文のハッシュ）だけで判定し、専用の保存キーを作らない', /ending === 'E5'/.test(js) && /kit\.s\.seen\.has\(E5_LINE \+ '#' \+ V\.hashLine/.test(js) && !/localStorage/.test(js) && !/persist\(/.test(js) && !/gallery/.test(js.replace(/^\s*\/\/.*$/gm, '')));
  const W2 = {};
  new Function('window', read('game-ending.js'))(W2);
  const e5 = Object.entries(W2.GAME_ENDING_LINES || {}).find(([, v]) => v.ending === 'E5');
  check('E5 の締めの行は c36-022（優勝の結末 real-promise の最後の行）', e5 && e5[0] === 'c36-022' && G.scenes['real-promise'].lines.slice(-1)[0].id === 'c36-022');
  check('index.html は game-profiles.js を game-ending.js より後に読む', (() => { const h = read('index.html'); return h.indexOf('game-profiles.js') > h.indexOf('game-ending.js') && h.indexOf('game-ending.js') > 0; })());
}

section('日和と部員の関係・先輩の心の声');
{
  const L = (id) => lineById.get(id);
  const order = Object.values(G.scenes).flatMap((sc) => sc.lines.map((l) => l.id));
  const after = (a, b) => order.indexOf(b) === order.indexOf(a) + 1;
  check('北陵戦の朝の先輩の心の声（c14-001e）は起用の安堵で、後半の c15-015「ちゃんと見てたんだな」とは言い回しを重ねない',
    L('c14-001e').speaker === 'senpai' && L('c14-001e').text === '（大山が来たからって、\n俺たちの出番がなくなるわけじゃないんだな……。）'
    && L('c15-015').speaker === 'senpai' && L('c15-015').text === '監督、佐々木が普段どれだけやってるか、ちゃんと見てたんだな……。' && !/見て/.test(L('c14-001e').text));
  check('日和の気遣いへの短い返礼・信頼の返答（c08b-008・c26e-002-p5a・c30-025-p13）が、それぞれの行の直後にある',
    L('c08b-008').speaker === 'hirano' && after('c08b-007', 'c08b-008') && L('c26e-002-p5a').speaker === 'hirano' && after('c26e-002-p5', 'c26e-002-p5a')
    && L('c30-025-p13').speaker === 'okada' && after('c30-025-p12', 'c30-025-p13'));
  check('平野の心の声（採用文）は2年目4月の部室（csecond-007a・csecond-007b）に一度だけある',
    L('csecond-007a').speaker === 'hirano' && L('csecond-007a').text.replace(/\n/g, '') === '（日和って、けっこうかわいいし、気も利くよな。普通にモテそうだけど。）'
    && L('csecond-007b').speaker === 'hirano' && L('csecond-007b').text === '（……まあ、うちの野球部はアレだからな。）' && after('csecond-007', 'csecond-007a') && after('csecond-007a', 'csecond-007b')
    && order.filter((id) => /モテそう|うちの野球部はアレ/.test(L(id).text)).length === 2);
}

process.exitCode = summary() ? 1 : 0;
