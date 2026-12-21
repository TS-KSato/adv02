// 『きみのための甲子園』の冒頭から龍成戦の敗退または優勝エンドまでの試験（ブラウザ）。
// 公開先と同じ /adv02/ の下から配信し、クリックとキーだけで動かして確かめる。
// 配信するのはリポジトリ全体ではなく、GitHub Pages と同じ配信物（tools/pages/ の一覧から一時フォルダに作ったもの）。
// 配信物にないファイルを作品が読めば 404 として「実行中のエラー」で失敗する。
// 本文は作品データ（game.js）から読み、画面の DOM と照らす。API で行位置を飛ばして合格にはしない。
// 文字の表示速度を 0 にするのは、一行ずつの確認を速くするための試験の設定だけ（行の進みはクリックで行う）。
// GAME_SHOTS に保存先のフォルダを指定すると、画面キャプチャを残す（任意）。
'use strict';
const fs = require('fs');
const path = require('path');
const { check, section, summary } = require('../lib/check');
const { captured, onFail, current } = require('../lib/capture');
const { serve } = require('../lib/serve');
const { launch } = require('../lib/launch');
const { build: buildSite } = require('../../tools/pages/build');
const os = require('os');
const PROFILE = require('../lib/profile');

const ROOT = path.join(__dirname, '..', '..');
const PREFIX = '/adv02';
const SAVE_KEY = 'kit:novelgame02-koshien:v1';
const SHOT_DIR = process.env.GAME_SHOTS || '';
// GAME_FAIL_SHOTS に保存先を指定すると、確認が失敗した時点の画面（その項目で最後に開いた画面）を残す（CI の成果物）
const FAIL_DIR = process.env.GAME_FAIL_SHOTS || '';
let failShots = 0;
onFail((st, name) => {
  if (!FAIL_DIR || !st || failShots >= 40) return;
  const page = st.pages.filter((p) => !p.isClosed()).at(-1);
  if (!page) return;
  failShots += 1;
  fs.mkdirSync(FAIL_DIR, { recursive: true });
  const file = path.join(FAIL_DIR, String(failShots).padStart(2, '0') + '-' + name.split('  → ')[0].replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 80) + '.png');
  st.pending.push(page.screenshot({ path: file }).catch(() => {}));
});

const LANDSCAPE = { width: 844, height: 390 };
const DESKTOP = { width: 1280, height: 720 };
const SMALL_LANDSCAPE = { width: 667, height: 375 };
const WIDE_LANDSCAPE = { width: 956, height: 440 }; // 横長のスマホ（画像より横長なので上下が切れる）
const PORTRAIT = { width: 390, height: 844 };

const G = (() => {
  const w = {};
  new Function('window', fs.readFileSync(path.join(ROOT, 'game.js'), 'utf8'))(w);
  return w.KIT_GAME;
})();
const LINES = G.scenes['opening-ground'].lines;
const LAST = LINES.length - 1;
const expectOf = (i) => {
  const l = LINES[i];
  return { id: l.id, speaker: l.speaker ? G.speakers[l.speaker] : '', text: l.text, page: (i + 1) + ' / ' + LINES.length };
};

const ERRORS = []; // ページの例外・console error・HTTP 4xx/5xx・公開先の外への参照
const OK_URLS = new Set(); // 200 で読み込めた URL
let BASE = ''; // http://127.0.0.1:<port>/adv02/

// ----- 画面の読み取り（DOM と KIT の状態。操作はしない） -----
// 画像の切り替え（game-stage.js）は、次の画像を読み込んでから表示を変える。画面を読む前に、切り替えの完了を待つ
const CG_HIDDEN = new Set(); // 本文枠に重なる一枚絵の重要部分（報告用）
const settled = (page) => page.waitForFunction(() => !window.KIT_STAGE || !window.KIT_STAGE.pending, null, { timeout: 10000 }).catch(() => {});
const show = (page) => settled(page).then(() => page.evaluate(() => {
  const sp = document.querySelector('.kit-speaker');
  return {
    screen: KIT.s.screen,
    lineId: KIT.s.lineId,
    scene: KIT.s.scene,
    speaker: sp.hidden ? '' : sp.textContent,
    prose: document.querySelector('.kit-prose').textContent,
    page: document.querySelector('.kit-page').textContent,
    bg: document.querySelector('.kit-bg').style.backgroundImage,
    choices: KIT.s.choicesVisible,
    skip: KIT.s.skip_on,
    auto: KIT.s.auto_on,
    rotated: KIT.s.rotated,
  };
}));

// 見切れ：本文・話者・ボタンが画面の内側に収まり、横スクロールが出ていないか
const layout = (page) => settled(page).then(() => page.evaluate(() => {
  const inside = (b) => b.left >= -0.5 && b.top >= -0.5 && b.right <= innerWidth + 0.5 && b.bottom <= innerHeight + 0.5;
  const d = document.querySelector('.kit-dialogue');
  const p = document.querySelector('.kit-prose');
  const sp = document.querySelector('.kit-speaker');
  const box = d.getBoundingClientRect();
  const pr = p.getBoundingClientRect();
  return {
    noHScroll: document.documentElement.scrollWidth <= innerWidth,
    dialogueInside: inside(box),
    proseInside: inside(pr) && pr.bottom <= box.bottom + 0.5,
    speakerInside: sp.hidden || inside(sp.getBoundingClientRect()),
    dialogueFits: d.scrollHeight <= d.clientHeight + 1 && d.scrollWidth <= d.clientWidth + 1,
  };
}));
const fits = (f) => f.noHScroll && f.dialogueInside && f.proseInside && f.speakerInside && f.dialogueFits;

// ----- 操作（実際のクリック・キー） -----
// 一枚絵の導入で本文枠を隠している行（game-reveal.js）では、プレイヤーと同じく、まず1回の入力で本文枠を戻してから送る
const advance = async (page) => {
  await page.waitForFunction(() => !window.GAME_REVEAL || GAME_REVEAL.phase !== 'waiting', null, { timeout: 10000 }).catch(() => {});
  if (await page.evaluate(() => !!window.GAME_REVEAL && GAME_REVEAL.phase === 'hidden')) await page.evaluate(() => KIT.next());
  // 終了画面（game-ending.js）では、表示から 500ms の間に始まった送りでタイトルへ戻らない。プレイヤーと同じく、その間を待ってから送る
  // （待たずに押したときに戻らないことは endingScreenFlow が直接のクリックで確かめる）
  await page.waitForFunction(() => !window.GAME_ENDING || !GAME_ENDING.lineId || KIT.s.typing || performance.now() >= GAME_ENDING.readyAt + 20, null, { timeout: 5000 }).catch(() => {});
  // 選択待ちの本文枠は押せない表示（aria-disabled）。押しても何も起きないことを確かめる試験もあるので、そのまま押す
  const waiting = await page.evaluate(() => !!(window.KIT && KIT.s.choicesVisible));
  return page.click('.kit-dialogue', waiting ? { force: true } : {});
};
// 高さの小さい表示領域では、「次の選択肢まで」・セーブ・タイトル・音はメニューの中にある（game-layout.js）。閉じたメニューの中なら、プレイヤーと同じくメニューを開いてから押す
const reveal = (page, name) => page.evaluate((name) => {
  const panel = document.querySelector('.game-menu-panel');
  if (!panel || !panel.hidden) return;
  const inside = [...panel.querySelectorAll('button')].some((b) => (b.getAttribute('aria-label') || b.textContent).trim() === name);
  if (inside) document.querySelector('.game-menu-btn').click();
}, name);
const clickText = async (page, name) => { await reveal(page, name); return page.getByRole('button', { name, exact: true }).click(); };
const waitFull = (page, text) => page.waitForFunction((t) => document.querySelector('.kit-prose').textContent === t, text, { timeout: 8000 });
// 同じ名前を別の項目が使っても上書きしない（並行実行でも同じファイルへ同時に書かない）
const SHOT_NAMES = new Map();
const snap = async (page, name) => {
  if (!SHOT_DIR) return;
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  const k = (SHOT_NAMES.get(name) || 0) + 1; SHOT_NAMES.set(name, k);
  await page.screenshot({ path: path.join(SHOT_DIR, name + (k > 1 ? '~' + k : '') + '.png') });
};

async function openGame(ctx, { speedZero = false } = {}) {
  const page = await ctx.newPage();
  if (current()) current().pages.push(page);
  page.on('dialog', (d) => d.accept());
  page.on('pageerror', (e) => ERRORS.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') ERRORS.push('console: ' + m.text()); });
  page.on('response', (r) => {
    if (r.status() >= 400) ERRORS.push('HTTP ' + r.status() + ' ' + r.url());
    else OK_URLS.add(r.url());
  });
  page.on('request', (r) => {
    const u = r.url();
    if (!u.startsWith(BASE) && !u.startsWith('data:')) ERRORS.push('公開先の外への参照: ' + u);
  });
  await page.goto(BASE + 'index.html');
  await page.waitForFunction(() => window.KIT && window.KIT.s);
  if (speedZero) await page.evaluate(() => { KIT.s.speed = 0; });
  return page;
}

// 最初から最後まで、一行ずつ本文・話者・行位置を確かめながら読む（文字は通常の速さで流れる）
async function playthrough(ctx, label, viewport, withShots) {
  const page = await openGame(ctx);
  section(label + '：タイトルから冒頭一場面を、クリックだけで最後まで読む');
  check(label + '：タイトルに作品名が出る', (await page.textContent('.kit-title h1')) === G.title);
  check(label + '：ブラウザのタイトルが作品名', (await page.title()) === G.title, await page.title());
  check(label + '：保存がない最初は「つづきから」が押せない', await page.getByRole('button', { name: 'つづきから', exact: true }).isDisabled());
  await clickText(page, 'はじめから');

  let linesOk = true;
  let fitsOk = true;
  const details = [];
  for (let i = 0; i <= LAST; i++) {
    const want = expectOf(i);
    await waitFull(page, want.text);
    const s = await show(page);
    const ok = s.lineId === want.id && s.scene === 'opening-ground' && s.speaker === want.speaker && s.prose === want.text && s.page === want.page;
    if (!ok) { linesOk = false; details.push(want.id + ' ' + JSON.stringify(s)); }
    const f = await layout(page);
    if (!fits(f)) { fitsOk = false; details.push(want.id + ' 見切れ ' + JSON.stringify(f)); }
    if (withShots && (i === 0 || i === 14 || i === LAST)) await snap(page, 'play-' + viewport.width + 'x' + viewport.height + '-' + want.id);
    if (i < LAST) await advance(page);
  }
  check(label + '：23 行すべてで、行ID・話者・本文・行位置が docs と一致', linesOk, details.slice(0, 3).join(' | '));
  check(label + '：23 行すべてで、見切れ・横スクロールがない', fitsOk, details.slice(0, 3).join(' | '));

  await advance(page);
  await waitFull(page, G.scenes['practice-start'].lines[0].text);
  check(label + '：二十三行のあとに放課後の練習へ進む', (await show(page)).lineId === 'c02-001');
  return page;
}

// 既読SKIPは冒頭から放課後へ進み、未読の行では止まる
async function skipIntoPractice(page) {
  section('既読SKIP：冒頭を越え、練習の未読行で止まる');
  await clickText(page, 'タイトル');
  await clickText(page, 'はじめから');
  await clickText(page, '既読SKIP');
  await page.waitForFunction(() => KIT.s.lineId === 'c02-002' && !KIT.s.skip_on, null, { timeout: 20000 });
  const s = await show(page);
  check('冒頭から既読の続きへ進み、最初の未読行で止まる', s.scene === 'practice-start' && s.lineId === 'c02-002' && !s.skip);
}

async function practicePlaythrough(browser, choiceIndex) {
  const ctx = await browser.newContext({ viewport: SMALL_LANDSCAPE });
  try {
    const page = await openGame(ctx, { speedZero: true });
    await clickText(page, 'はじめから');
    const start = G.scenes['practice-start'];
    for (let i = 0; i < LINES.length; i++) await advance(page);
    const choice = start.choices[choiceIndex];
    section('最初の選択肢：' + choice.text);
    async function readScene(sceneKey, { reloadAfterFirst = false } = {}) {
      const lines = G.scenes[sceneKey].lines;
      const issues = [];
      for (const [index, line] of lines.entries()) {
        // 一枚絵の導入で本文枠を隠している行（game-reveal.js）は、プレイヤーと同じく1回の入力で本文枠を戻してから読む
        await page.waitForFunction(() => !window.GAME_REVEAL || GAME_REVEAL.phase !== 'waiting', null, { timeout: 10000 }).catch(() => {});
        if (await page.evaluate(() => !!window.GAME_REVEAL && GAME_REVEAL.phase === 'hidden')) {
          if ((await page.evaluate(() => KIT.s.lineId)) !== line.id || (await page.evaluate(() => document.querySelector('.kit-prose').textContent)) === line.text) issues.push(line.id + ' 本文枠を隠している間に本文が出ている');
          await page.evaluate(() => KIT.next());
        }
        const s = await show(page);
        const speaker = line.speaker ? G.speakers[line.speaker] : '';
        if (s.scene !== sceneKey || s.lineId !== line.id || s.prose !== line.text || s.speaker !== speaker) issues.push(line.id + ' 本文');
        if (!fits(await layout(page))) issues.push(line.id + ' 見切れ');
        if (reloadAfterFirst && index === 0) {
          await page.reload();
          await page.waitForFunction(() => window.KIT && window.KIT.s);
          await clickText(page, 'つづきから');
          const back = await show(page);
          check('選んだ練習の途中でリロードして同じ行に戻る', back.scene === sceneKey && back.lineId === line.id && back.prose === line.text);
        }
        await advance(page);
      }
      check(sceneKey + ' の本文・話者が正しく表示され、横向き 667×375 で収まる', issues.length === 0, issues.slice(0, 4).join(' | '));
    }
    await readScene('practice-start');
    check('内野と外野の二つの選択肢が表示される', await page.getByRole('button', { name: start.choices[0].text, exact: true }).isVisible() && await page.getByRole('button', { name: start.choices[1].text, exact: true }).isVisible());
    await clickText(page, choice.text);
    await readScene(choice.to, { reloadAfterFirst: choiceIndex === 0 });
    await readScene('practice-end');
    await readScene('scorer-first');
    await readScene('coach-arrival');
    await readScene('marriage-start');
    const marriageChoices = G.scenes['marriage-start'].choices;
    check('大山と先輩の二つの選択肢が表示される', await page.getByRole('button', { name: marriageChoices[0].text, exact: true }).isVisible() && await page.getByRole('button', { name: marriageChoices[1].text, exact: true }).isVisible());
    const marriageChoice = marriageChoices[choiceIndex];
    await clickText(page, marriageChoice.text);
    await readScene(marriageChoice.to);
    await readScene('marriage-end');
    await readScene('after-ten-more');
    await readScene('coaching-start');
    const coachingChoices = G.scenes['coaching-start'].choices;
    check('指示を聞くか去年の守備の記録を見返すか選べる', await page.getByRole('button', { name: coachingChoices[0].text, exact: true }).isVisible() && await page.getByRole('button', { name: coachingChoices[1].text, exact: true }).isVisible());
    const coachingChoice = coachingChoices[choiceIndex];
    await clickText(page, coachingChoice.text);
    await readScene(coachingChoice.to);
    await readScene('coaching-end');
    await readScene('fifty-laps');
    await readScene('convenient-scorer');
    await readScene('desk-corner');
    await readScene('hiyori-start');
    const hiyoriChoices = G.scenes['hiyori-start'].choices;
    check('飲み物か用具の片づけを選べる', await page.getByRole('button', { name: hiyoriChoices[0].text, exact: true }).isVisible() && await page.getByRole('button', { name: hiyoriChoices[1].text, exact: true }).isVisible());
    const hiyoriChoice = hiyoriChoices[choiceIndex];
    await clickText(page, hiyoriChoice.text);
    await readScene(hiyoriChoice.to);
    await readScene('hiyori-end');
    await readScene('kawamoto-visit');
    await readScene('testimony-start');
    await readScene('testimony-memory');
    await readScene('testimony-present');
    const testimonyChoices = G.scenes['testimony-present'].choices;
    check('回想のあと、平野と大山のどちらの反応を見るか選べる', await page.getByRole('button', { name: testimonyChoices[0].text, exact: true }).isVisible() && await page.getByRole('button', { name: testimonyChoices[1].text, exact: true }).isVisible());
    const testimonyChoice = testimonyChoices[choiceIndex];
    await clickText(page, testimonyChoice.text);
    await readScene(testimonyChoice.to);
    await readScene('testimony-end');
    await readScene('kawamoto-results');
    await readScene('shinjo-first-meeting');
    await readScene('summer-roster');
    await readScene('summer-extra-practice');
    const practiceChoice = G.scenes['summer-extra-practice'].choices[choiceIndex];
    check('夏の自主練：守備（先輩のノック）と打撃（岡田の置きティー）の二つの選択肢が表示される', await page.getByRole('button', { name: G.scenes['summer-extra-practice'].choices[0].text, exact: true }).isVisible() && await page.getByRole('button', { name: G.scenes['summer-extra-practice'].choices[1].text, exact: true }).isVisible());
    await clickText(page, practiceChoice.text);
    await readScene(practiceChoice.to);
    await readScene('regional-quarterfinal');
    await readScene('sasaki-called');
    await readScene('sasaki-home-run');
    await readScene('newspaper-and-scorebook');
    await readScene('what-her-face-means');
    await readScene('oyama-injury');
    await readScene('ryusei-defeat');
    await readScene('tears-after-the-final');
    await readScene('blank-line');
    await readScene('oyama-return');
    await readScene('nakata-handover');
    await readScene('gen-reads-the-records');
    await readScene('tsuyoshi-sighting');
    const sightingChoice = G.scenes['tsuyoshi-sighting'].choices[choiceIndex];
    await clickText(page, sightingChoice.text);
    await readScene(sightingChoice.to);
    await readScene('tsuyoshi-end');
    await readScene('parents-and-press');
    await readScene('winter-records');
    await readScene('second-scorebook');
    await readScene('tahara-and-komiya');
    const rookieChoice = G.scenes['tahara-and-komiya'].choices[choiceIndex];
    await clickText(page, rookieChoice.text);
    await readScene(rookieChoice.to);
    await readScene('rookies-teirei');
    await readScene(choiceIndex === 0 ? 'teirei-scrimmage-fielding' : 'teirei-scrimmage-batting'); // 1年目の夏の自主練の選択で、出場の内容が分かれる
    await readScene('rookies-teirei-after');
    await readScene('finish-it-this-year');
    await readScene('nohara-reanalysis');
    await readScene('ryusei-rematch');
    const prep = G.scenes['ryusei-rematch'].choices[choiceIndex];
    await clickText(page, prep.text);
    await readScene(prep.to);
    await readScene('ryusei-middle');
    if (choiceIndex === 1) {
      await readScene('ryusei-recovery-choice');
      const miss = G.scenes['ryusei-recovery-choice'].choices[1];
      await clickText(page, miss.text);
      await readScene(miss.to);
    }
    await readScene('ryusei-late');
    await readScene(choiceIndex === 0 ? 'ryusei-win' : 'ryusei-loss');
    await readScene(choiceIndex === 0 ? 'bus-to-koshien' : 'ryusei-summer');
    if (choiceIndex === 0) {
      await readScene('national-opponents');
      await readScene('konan-press');
      const pressChoice = G.scenes['konan-press'].choices[0];
      await clickText(page, pressChoice.text);
      await readScene(pressChoice.to);
      await readScene('konan-coach-brief');
      await readScene('konan-ninth');
      await readScene('konan-win');
      await readScene('aotake-round-three');
      await readScene('aotake-quarterfinal');
      const heightChoice = G.scenes['aotake-quarterfinal'].choices[0];
      await clickText(page, heightChoice.text);
      await readScene(heightChoice.to);
      await readScene('aotake-game');
      await readScene('aotake-battery-brief');
      await readScene('aotake-eighth');
      await readScene('aotake-win');
      await readScene('teirei-final');
      const shinjoChoice = G.scenes['teirei-final'].choices[0];
      await clickText(page, shinjoChoice.text);
      await readScene(shinjoChoice.to);
      await readScene('teirei-game');
      await readScene('teirei-ninth');
      await readScene('teirei-battery-brief');
      await readScene('teirei-win');
      await readScene('last-out');
      await readScene('first-koshien-title');
      await readScene('public-proposal');
      await readScene('real-promise');
    }
    await page.waitForFunction(() => KIT.s.screen === 'title', null, { timeout: 5000 });
    check('勝利側・敗退側それぞれの末尾を読み終えるとタイトルへ戻る', (await show(page)).screen === 'title');
    check('試遊を読み終えると自動保存位置が消える', (await page.evaluate(k => JSON.parse(localStorage.getItem(k)), SAVE_KEY)).auto === null);
  } finally {
    await ctx.close();
  }
}

// 文字の流れ中の一回目のクリックは全文を出し、行は進まない。次のクリックで進む。キーでも進む。
async function clickAndKey(browser) {
  const ctx = await browser.newContext({ viewport: LANDSCAPE });
  section('入力：クリックは全文表示、キーは Space・Enter で進む');
  const page = await openGame(ctx);
  await clickText(page, 'はじめから');
  await page.click('.kit-dialogue');
  const first = await show(page);
  check('文字の流れ中の一回目のクリックで、全文が出る（行は進まない）', first.lineId === 'c01-001' && first.prose === LINES[0].text, JSON.stringify(first));
  await page.click('.kit-dialogue');
  check('次のクリックで二行目へ進む', (await show(page)).lineId === 'c01-002');
  await waitFull(page, LINES[1].text);
  await page.keyboard.press('Space');
  check('Space で三行目へ進む', (await show(page)).lineId === 'c01-003');
  await waitFull(page, LINES[2].text);
  await page.keyboard.press('Enter');
  check('Enter で四行目へ進む', (await show(page)).lineId === 'c01-004');
  await ctx.close();
}

// AUTO は次の行へ自分で進み、停止を押すと止まる（選択肢はない行なので、ここでは停止の確認のみ）
async function autoStartStop(browser) {
  const ctx = await browser.newContext({ viewport: LANDSCAPE });
  section('AUTO：開始で進み、停止で止まる');
  const page = await openGame(ctx);
  await clickText(page, 'はじめから');
  await clickText(page, 'AUTO');
  await page.waitForFunction(() => KIT.s.lineId === 'c01-002', null, { timeout: 12000 }).catch(() => {});
  check('AUTO を押すと、次の行へ自分で進む', (await show(page)).lineId === 'c01-002', JSON.stringify(await show(page)));
  check('AUTO の表示は「入」', (await show(page)).auto === true);
  await clickText(page, 'AUTO');
  const stopped = (await show(page)).lineId;
  await page.waitForTimeout(4000);
  const later = await show(page);
  check('AUTO を止めると、行は進まない', later.lineId === stopped && later.auto === false, stopped + ' → ' + later.lineId);
  await ctx.close();
}

// 既読SKIP：未読の行では止まる。読んだ行は飛ばし、最初の未読の行で止まる。
async function skipUnreadAndRead(browser) {
  section('既読SKIP：未読で止まる・既読を飛ばして未読で止まる');
  const ctx = await browser.newContext({ viewport: LANDSCAPE });
  const page = await openGame(ctx);
  await clickText(page, 'はじめから');
  await clickText(page, '既読SKIP');
  await page.waitForTimeout(1200);
  const s1 = await show(page);
  check('未読の一行目では既読SKIPが進まず止まる', s1.lineId === 'c01-001' && !s1.skip, JSON.stringify(s1));

  // 一行目から五行目までを読んで既読にする（文字の速さ 0 は、確認の速さのための試験の設定）
  await page.evaluate(() => { KIT.s.speed = 0; });
  await clickText(page, 'タイトル');
  await clickText(page, 'はじめから');
  for (let i = 0; i < 4; i++) await advance(page);
  check('一行目から五行目まで既読になった（c01-005 にいる）', (await show(page)).lineId === 'c01-005');
  await clickText(page, 'タイトル');
  await clickText(page, 'はじめから');
  await clickText(page, '既読SKIP');
  await page.waitForFunction(() => KIT.s.lineId === 'c01-006' && !KIT.s.skip_on, null, { timeout: 10000 }).catch(() => {});
  const s2 = await show(page);
  check('既読の五行を飛ばし、未読の六行目（c01-006）で止まる', s2.lineId === 'c01-006' && !s2.skip, JSON.stringify(s2));
  await ctx.close();
}

// 立ち絵：登場の行で出て、退場の行で消える。途中でリロードしても、つづきからでその行の立ち絵が戻る。
// 横向きの小さな画面（667×375）では上半身寄り、PC（1280×720）では全身で、頭の上が切れない。
const portraitNow = (page) => settled(page).then(() => page.evaluate(() => [...document.querySelectorAll('.kit-portrait img')].map((img) => {
  const r = img.getBoundingClientRect();
  return { file: img.getAttribute('src'), loaded: img.complete && img.naturalWidth === 859 && img.naturalHeight === 1280, top: r.top, height: r.height, bottom: r.bottom };
})));
const waitPortraitLoaded = (page) => page.waitForFunction(() => [...document.querySelectorAll('.kit-portrait img')].every((i) => i.complete), null, { timeout: 8000 });
// 選択肢があれば一つ目を選び、なければクリックで進めて、目的の行まで行く
async function advanceTo(page, lineId) {
  for (let i = 0; i < 400; i++) {
    const s = await show(page);
    if (s.lineId === lineId && !s.choices) return true;
    if (s.choices) await page.locator('.kit-choice').first().click();
    else await advance(page);
  }
  return false;
}
async function resumeHere(page) {
  await page.reload();
  await page.waitForFunction(() => window.KIT && window.KIT.s);
  await clickText(page, 'つづきから');
  await page.waitForFunction(() => KIT.s.screen === 'play', null, { timeout: 5000 });
  await settled(page);
  await page.evaluate(() => { KIT.s.speed = 0; });
  await waitPortraitLoaded(page);
}
async function portraitsInPlay(browser, viewport, label) {
  const ctx = await browser.newContext({ viewport });
  const page = await openGame(ctx, { speedZero: true });
  section('立ち絵（' + label + '）：登場・退場・つづきから');
  await clickText(page, 'はじめから');
  await advanceTo(page, 'c01-013');
  check('c01-013：大山の声だけの行では、まだ立ち絵がない', (await portraitNow(page)).length === 0);
  await advance(page);
  await waitPortraitLoaded(page);
  let p = await portraitNow(page);
  check('c01-014：振り向いた行で、大山（冬の学校制服）が出る', p.length === 1 && p[0].file === 'assets/portraits/oyama-school-winter-normal.webp' && p[0].loaded, JSON.stringify(p));
  check('立ち絵の頭の上が画面の上で切れない', p.length === 1 && p[0].top >= 0, JSON.stringify(p));
  if (viewport.height <= 500) check('小さな横向きでは上半身寄り（画像が画面の高さより大きい）', p[0].height > viewport.height, JSON.stringify(p));
  else check('PC では全身（画像の下端が画面の下端、高さは画面の78%）', Math.abs(p[0].bottom - viewport.height) < 2 && Math.abs(p[0].height - viewport.height * 0.78) < 2, JSON.stringify(p));
  await advanceTo(page, 'c01-016');
  await resumeHere(page);
  p = await portraitNow(page);
  check('c01-016 でリロードし、つづきからで大山の立ち絵が戻る', (await show(page)).lineId === 'c01-016' && p.length === 1 && p[0].file.endsWith('oyama-school-winter-normal.webp') && p[0].loaded, JSON.stringify(p));
  await advanceTo(page, 'c01-020');
  check('c01-020：去り際の台詞まで大山が出ている', (await portraitNow(page)).length === 1);
  await advance(page);
  check('c01-021：入口へ歩いていく行で、大山が消える', (await show(page)).lineId === 'c01-021' && (await portraitNow(page)).length === 0);
  check('練習へ進むまで、立ち絵は出ない', await advanceTo(page, 'c04-004') && (await portraitNow(page)).length === 0);
  await advance(page);
  await page.waitForFunction(() => GAME_REVEAL.phase === 'hidden', null, { timeout: 10000 }).catch(() => {});
  check('c04-005：入口から歩いてくる行は、美空の登場の一枚絵（立ち絵は重ねない）。最初は本文枠を隠して絵を見せる', (await show(page)).lineId === 'c04-005' && (await portraitNow(page)).length === 0 && (await page.evaluate(() => GAME_REVEAL.phase)) === 'hidden');
  await advanceTo(page, 'c04-008');
  await waitPortraitLoaded(page);
  p = await portraitNow(page);
  check('c04-008：一枚絵のあと、美空（帽子のあるユニフォーム）の通常の立ち絵に戻る', (await show(page)).lineId === 'c04-008' && p.length === 1 && p[0].file === 'assets/portraits/misora-game-uniform-normal.webp' && p[0].loaded, JSON.stringify(p));
  await advanceTo(page, 'c04-025');
  await resumeHere(page);
  p = await portraitNow(page);
  check('c04-025 でリロードし、つづきからで美空の立ち絵が戻る', (await show(page)).lineId === 'c04-025' && p.length === 1 && p[0].file.endsWith('misora-game-uniform-normal.webp') && p[0].loaded, JSON.stringify(p));
  await advanceTo(page, 'c04-037');
  p = await portraitNow(page);
  check('c04-037：場面の最後の行まで美空が出ていて、平野を見ている大山が左に並ぶ', p.length === 2 && p.some((x) => x.file.endsWith('misora-game-uniform-normal.webp')) && p.some((x) => x.file.endsWith('oyama-practice-normal.webp')), JSON.stringify(p));
  await advance(page);
  check('c05-001：次の場面へ移ると、美空が消える', (await show(page)).lineId === 'c05-001' && (await portraitNow(page)).length === 0);
  await snap(page, 'portraits-' + viewport.width);
  await ctx.close();
}

// 背景：冒頭の朝のフェンス、5-2で放課後のグラウンドへ入る行、最初の二択の両側と合流、場面転換直後の保存・つづきから。
// 画面いっぱいに覆い（cover）、画像が読み込まれていることも確かめる。
const bgNow = (page) => settled(page).then(() => page.evaluate(() => {
  const el = document.querySelector('.kit-bg');
  const m = (el.style.backgroundImage || '').match(/url\("(.+)"\)/);
  const r = el.getBoundingClientRect();
  return { file: m ? m[1] : '', size: getComputedStyle(el).backgroundSize, fills: r.left <= 0 && r.top <= 0 && r.right >= innerWidth && r.bottom >= innerHeight };
}));
const waitBgLoaded = (page) => page.waitForFunction(() => {
  const m = (document.querySelector('.kit-bg').style.backgroundImage || '').match(/url\("(.+)"\)/);
  if (!m) return false;
  const img = new Image(); img.src = m[1];
  return img.complete && img.naturalWidth > 0;
}, null, { timeout: 8000 });
const bgIs = async (page, key) => {
  await waitBgLoaded(page);
  const b = await bgNow(page);
  const want = G.assets.backgrounds[key];
  return { ok: b.file === want && b.size === 'cover' && b.fills, got: b };
};
async function advanceToPicking(page, lineId, pick) {
  for (let i = 0; i < 400; i++) {
    const s = await show(page);
    if (s.lineId === lineId && !s.choices) return true;
    if (s.choices) await page.locator('.kit-choice').nth(pick).click();
    else await advance(page);
  }
  return false;
}
async function backgroundsInPlay(browser, viewport, label, pick) {
  const ctx = await browser.newContext({ viewport });
  const page = await openGame(ctx, { speedZero: true });
  const branch = pick === 0 ? 'practice-infield' : 'practice-outfield';
  section('背景（' + label + '・最初の二択は' + (pick === 0 ? '内野' : '外野') + '）：切り替えと、場面転換直後のつづきから');
  await clickText(page, 'はじめから');
  let r = await bgIs(page, 'hosho-field-fence-morning');
  check('c01-001：冒頭は朝のフェンスの外（hosho-field-fence-morning）が画面いっぱいに出る', r.ok, JSON.stringify(r.got));
  await advanceTo(page, 'c01-023');
  await advance(page);
  r = await bgIs(page, 'hosho-classroom');
  check('c02-001：5-2冒頭は教室（グラウンドの絵は残らない）', (await show(page)).lineId === 'c02-001' && r.ok, JSON.stringify(r.got));
  await advanceTo(page, 'c02-005');
  check('c02-005：放課後、グラブを出すところまでは教室のまま', (await bgIs(page, 'hosho-classroom')).ok);
  await advance(page);
  r = await bgIs(page, 'hosho-field-afternoon');
  check('c02-006：練習着でグラウンドへ入る行で、放課後のグラウンドに切り替わる', (await show(page)).lineId === 'c02-006' && r.ok, JSON.stringify(r.got));
  await advanceToPicking(page, G.scenes[branch].lines[0].id, pick);
  r = await bgIs(page, 'hosho-field-afternoon');
  check(branch + ' の最初の行：選んだ側でも放課後のグラウンド', r.ok, JSON.stringify(r.got));
  await advanceToPicking(page, 'c02e-001', pick);
  check('合流（c02e-001）：放課後のグラウンド', (await bgIs(page, 'hosho-field-afternoon')).ok);
  await resumeHere(page);
  r = await bgIs(page, 'hosho-field-afternoon');
  check('合流の直後にリロードし、つづきからで同じ背景に戻る', (await show(page)).lineId === 'c02e-001' && r.ok, JSON.stringify(r.got));
  await advanceToPicking(page, 'c03-001', pick);
  await resumeHere(page);
  check('場面が変わった直後（c03-001）に保存して、つづきからで放課後のグラウンド', (await show(page)).lineId === 'c03-001' && (await bgIs(page, 'hosho-field-afternoon')).ok);
  await advanceToPicking(page, 'c03-012', pick);
  check('c03-012：ベンチでスコアブックを任される行で、ベンチ付近に切り替わる', (await bgIs(page, 'hosho-field-bench')).ok);

  // 後半の場面。実際に保存された自動セーブの位置だけを書き換え、リロードして「つづきから」で戻す
  const resumeAt = async (lineId, flags) => {
    await page.evaluate(([key, at, fl]) => {
      const raw = JSON.parse(localStorage.getItem(key));
      raw.auto = { ...raw.auto, at, flags: { ...raw.auto.flags, ...fl } };
      localStorage.setItem(key, JSON.stringify(raw));
    }, [SAVE_KEY, lineId, flags]);
    await resumeHere(page);
    return (await show(page)).lineId === lineId;
  };
  const late = [
    ['c20-001', {}, 'regional-stadium-dugout-sunset', '5-20：敗戦直後のベンチは夕日'],
    ['c31a-001', { ryuseiPrep: true }, 'lodging-dining-hallway', '5-31：宿舎の食堂前の廊下（前の場面の甲子園のベンチが残らない）'],
    ['c31k-001', { ryuseiPrep: true }, 'bus-interior-sunset', 'E2：帰りのバスは西日'],
    ['c32a-001', { ryuseiPrep: true, konanPrep: true }, 'koshien-dugout', '5-32：並び順で直前にあるE2のバスが残らず、甲子園のベンチ'],
    ['c32m-002', { ryuseiPrep: true, konanPrep: true }, 'koshien-field', 'E3：観客席から決勝を見る'],
    ['clastout-001', { ryuseiPrep: true, konanPrep: true, aotakePrep: true, teireiPrep: true }, 'koshien-dugout', '最後のアウト：並び順で直前にあるE4の帰りのバスが残らず、甲子園のベンチ'],
  ];
  for (const [lineId, flags, key, name] of late) {
    const at = await resumeAt(lineId, flags);
    r = await bgIs(page, key);
    check(name + '（' + lineId + ' でつづきから）', at && r.ok, JSON.stringify(r.got));
  }
  await advance(page);
  check('最後のアウトの次の行でも甲子園のベンチのまま', (await bgIs(page, 'koshien-dugout')).ok);
  await snap(page, 'backgrounds-' + viewport.width + '-' + pick);
  await ctx.close();
}

// 第2便の背景：5-28の龍成の部室、5-31の宿舎（最初の二択の両側）と球場へ移ったあと、5-32の夜の食堂と準決勝。
// 追加した背景の区間で保存し、リロード後の「つづきから」で同じ背景が戻ることも確かめる。
async function lodgingInPlay(browser, viewport, label, pick) {
  const ctx = await browser.newContext({ viewport });
  const page = await openGame(ctx, { speedZero: true });
  const side = pick === 0 ? '取材を分担して映像を見直す' : '一人で取材を受ける';
  section('第2便の背景（' + label + '・5-31は「' + side + '」）');
  await clickText(page, 'はじめから');
  // 実際に保存された自動セーブの位置だけを書き換え、リロードして「つづきから」で戻す
  const resumeAt = async (lineId, flags) => {
    await page.evaluate(([key, at, fl]) => {
      const raw = JSON.parse(localStorage.getItem(key));
      raw.auto = { ...raw.auto, at, flags: { ...raw.auto.flags, ...fl } };
      localStorage.setItem(key, JSON.stringify(raw));
    }, [SAVE_KEY, lineId, flags]);
    await resumeHere(page);
    return (await show(page)).lineId === lineId;
  };
  let at = await resumeAt('c28-001', {});
  let r = await bgIs(page, 'ryusei-clubroom-night');
  check('5-28 の最初の行（c28-001）でつづきから：夜の龍成の部室', at && r.ok, JSON.stringify(r.got));
  await advanceToPicking(page, 'c28-017', pick);
  check('5-28 の最後の行（c28-017）まで龍成の部室のまま', (await bgIs(page, 'ryusei-clubroom-night')).ok);
  await advance(page);
  check('5-29 へ進むと（c29a-001）地方球場の通路に戻る', (await show(page)).lineId === 'c29a-001' && (await bgIs(page, 'regional-stadium-concourse')).ok);

  at = await resumeAt('c31a-001', { ryuseiPrep: true });
  r = await bgIs(page, 'lodging-dining-hallway');
  check('5-31 冒頭（c31a-001）でつづきから：食堂前の廊下', at && r.ok, JSON.stringify(r.got));
  await advanceToPicking(page, 'c31a-008', pick);
  check('最初の選択肢の直前（c31a-008）まで廊下のまま', (await bgIs(page, 'lodging-dining-hallway')).ok);
  const branchLine = pick === 0 ? 'c31b-001' : 'c31c-001';
  const branchBg = pick === 0 ? 'lodging-dining-hall' : 'lodging-dining-hallway';
  await advanceToPicking(page, branchLine, pick);
  r = await bgIs(page, branchBg);
  check(branchLine + '：「' + side + '」の側は ' + branchBg, r.ok, JSON.stringify(r.got));
  await resumeHere(page);
  r = await bgIs(page, branchBg);
  check(branchLine + ' でリロードし、つづきからで同じ背景（' + branchBg + '）に戻る', (await show(page)).lineId === branchLine && r.ok, JSON.stringify(r.got));
  if (pick === 0) {
    // 分担した側は、宿舎から試合前の3塁コーチへの伝達（c31g-001）へ進む
    await advanceToPicking(page, 'c31g-001', 0);
    r = await bgIs(page, 'koshien-dugout');
    check('宿舎のあと、試合前の伝達（c31g-001）で甲子園のベンチに移り、食堂の絵が残らない', r.ok, JSON.stringify(r.got));
  } else {
    // 一人で受けた側は、試合当日のスタンド下の通路（c31d-001）へ進む
    await advanceToPicking(page, 'c31d-001', 0);
    r = await bgIs(page, 'koshien-concourse');
    check('宿舎のあと、試合当日（c31d-001）で甲子園の通路に移り、廊下の絵が残らない', r.ok, JSON.stringify(r.got));
    await advanceToPicking(page, 'c31e-001', 0);
    check('グラウンドへ出る（c31e-001）と甲子園のベンチ', (await bgIs(page, 'koshien-dugout')).ok);
  }

  at = await resumeAt('c32b-007', { ryuseiPrep: true, konanPrep: true });
  r = await bgIs(page, 'lodging-dining-hall-night');
  check('5-32「その晩、宿の食堂で」（c32b-007）でつづきから：夜の食堂', at && r.ok, JSON.stringify(r.got));
  const nightLine = pick === 0 ? 'c32c-001' : 'c32d-001';
  await advanceToPicking(page, nightLine, pick);
  r = await bgIs(page, 'lodging-dining-hall-night');
  check(nightLine + '：選んだ側でも夜の食堂', r.ok, JSON.stringify(r.got));
  await resumeHere(page);
  check(nightLine + ' でリロードし、つづきからで夜の食堂に戻る', (await show(page)).lineId === nightLine && (await bgIs(page, 'lodging-dining-hall-night')).ok);
  await advanceToPicking(page, 'c32e-001', pick);
  r = await bgIs(page, 'koshien-dugout');
  check('準決勝（c32e-001）へ進むと甲子園のベンチに戻り、夜の食堂が残らない', r.ok, JSON.stringify(r.got));
  await snap(page, 'lodging-' + viewport.width + '-' + pick);
  await ctx.close();
}

// 5-5〜5-12 の立ち絵：代表的な会話、5-9の両分岐、河本の来校、5-11の回想と現在への復帰、5-13で残らないこと。
// 各区間の行で保存し、リロード後の「つづきから」でその行の人物が戻ることも確かめる。
const portraitSet = (page) => settled(page).then(() => page.evaluate(() => ['left', 'right'].map((slot) => {
  const img = document.querySelector('.kit-portrait-' + slot + ' img');
  if (!img) return '-';
  const m = img.getAttribute('src').match(/([a-z]+)-(.+)\.webp$/);
  return (img.complete && img.naturalWidth === 859 ? '' : '(未読込)') + m[1] + '/' + m[2];
}).join(',')));
async function portraitsLater(browser, viewport, label, pick) {
  const ctx = await browser.newContext({ viewport });
  const page = await openGame(ctx, { speedZero: true });
  section('立ち絵 5-5〜5-12（' + label + '・分岐は' + (pick === 0 ? '一つ目' : '二つ目') + '）');
  await clickText(page, 'はじめから');
  const resumeAt = async (lineId) => {
    await page.evaluate(([key, at]) => {
      const raw = JSON.parse(localStorage.getItem(key));
      raw.auto = { ...raw.auto, at };
      localStorage.setItem(key, JSON.stringify(raw));
    }, [SAVE_KEY, lineId]);
    await resumeHere(page);
    return (await show(page)).lineId === lineId;
  };
  const expectAt = async (lineId, want, name) => {
    await advanceToPicking(page, lineId, pick);
    await waitPortraitLoaded(page);
    const got = await portraitSet(page);
    check(name + '（' + lineId + '）', (await show(page)).lineId === lineId && got === want, got);
  };
  const O = 'oyama/practice-normal', M = 'misora/game-uniform-normal', H = 'hiyori/jersey-normal', HC = 'hiyori/jersey-cap-normal', S = 'sasaki/practice-normal';
  const K = 'kawamoto/casual-normal', F = 'misora/pantsuit-first-day';

  // 5-5：大山との会話。分岐（大山に聞く／先輩に聞く）と合流
  check('5-5 の大山の宣言（c05-014）でつづきから：大山', await resumeAt('c05-014') && await portraitSet(page) === '-,' + O, await portraitSet(page));
  if (pick === 0) await expectAt('c05o-001', '-,' + O, '分岐「大山に聞く」：大山');
  else await expectAt('c05s-001', '-,-', '分岐「先輩に聞く」：名前のない先輩なので立ち絵なし（大山も残らない）');
  await expectAt('c05e-001', '-,' + O, '合流：先輩に呼ばれる大山');
  await expectAt('c05e-012', '-,-', 'ベンチに平野が残る');

  // 5-9：日和の両分岐と合流
  check('5-9 の最初の行（c09-001）でつづきから：まだ誰もいない', await resumeAt('c09-001') && await portraitSet(page) === '-,-', await portraitSet(page));
  await expectAt('c09-002', '-,' + HC, 'ベンチの前の日和（屋外なのでジャージ＋帽子）');
  const side = pick === 0 ? 'c09d-002' : 'c09t-004';
  await expectAt(side, S + ',' + HC, pick === 0 ? '分岐「飲み物」：佐々木にいちご牛乳を差し出す' : '分岐「用具」：佐々木が戻ってくる');
  await resumeHere(page);
  check('分岐の途中でリロードし、つづきからで日和と佐々木が戻る', (await show(page)).lineId === side && await portraitSet(page) === S + ',' + HC, await portraitSet(page));
  await expectAt('c09e-001', '-,' + S, '合流：翌日、自販機の前の佐々木（日和は残らない）');
  await expectAt('c09e-007', M + ',' + H, '部室で日和の隣に座る監督');
  await expectAt('c09e-014', '-,-', '平野が部室を出る');

  // 5-10：河本の来校
  check('5-10 の最初の行（c10-001）でつづきから：まだ誰もいない', await resumeAt('c10-001') && await portraitSet(page) === '-,-', await portraitSet(page));
  await expectAt('c10-002', '-,' + K, 'グラウンドの入口に立つ河本（私服）');
  await expectAt('c10-012', M + ',' + K, '監督に8勝を報告する河本');
  await resumeHere(page);
  check('c10-012 でリロードし、つづきからで監督と河本が戻る', await portraitSet(page) === M + ',' + K, await portraitSet(page));
  await expectAt('c10-020', M + ',kawamoto/casual-shock', '河本の口が開いたまま止まる行で驚き差分');
  await expectAt('c10-021', '-,kawamoto/casual-shock', '美空を外し、驚いた河本は残す');
  await expectAt('c10-031', '-,' + K, '大山に向き直る河本');

  // 5-11：回想の開始と終了、現在への復帰
  await expectAt('c11s-005', O + ',' + K, '5-11：大山と河本');
  await expectAt('c11m-001', '-,-', '回想の始まり：現在の大山・河本は残らない');
  await expectAt('c11m-001d', '-,' + F, '回想：長い黒髪の女が歩いてくる（就任初日のスーツ）');
  await resumeHere(page);
  check('回想の途中でリロードし、つづきからで就任初日の美空が戻る', (await show(page)).lineId === 'c11m-001d' && await portraitSet(page) === '-,' + F, await portraitSet(page));
  await expectAt('c11m-021', '-,-', '回想：外周を走る');
  await expectAt('c11m-029', '-,' + F, '回想：1周して美空の前に戻る');
  await expectAt('c11p-001', '-,' + K, '現在へ戻る：就任初日の美空は残らず、話し終えた河本');
  if (pick === 0) await expectAt('c11a-001', '-,' + K, '分岐「平野が聞く」：河本');
  else await expectAt('c11w-001', O + ',' + K, '分岐「大山を待つ」：大山と河本');
  await expectAt('c11e-001', '-,' + K, '合流：襟を直す河本（大山は残らない）');

  // 5-12 から 5-13 へ
  await expectAt('c12-002', M + ',' + K, '5-12：ベンチの奥の監督と河本');
  await expectAt('c12-016', M + ',-', '河本がベンチを出たあと');
  await expectAt('c13-001', '-,-', '5-13 へ進むと、監督も河本も残らない');
  await snap(page, 'portraits-later-' + viewport.width + '-' + pick);
  await ctx.close();
}

// 第3便の背景：7つの区間の入口でつづきから、区間の途中でリロードして同じ背景、区間の終わりで既存の背景へ戻る。
async function batch3InPlay(browser, viewport, label, pick) {
  const ctx = await browser.newContext({ viewport });
  const page = await openGame(ctx, { speedZero: true });
  section('第3便の背景（' + label + '・分岐は' + (pick === 0 ? '一つ目' : '二つ目') + '）');
  await clickText(page, 'はじめから');
  const resumeAt = async (lineId) => {
    await page.evaluate(([key, at]) => {
      const raw = JSON.parse(localStorage.getItem(key));
      raw.auto = { ...raw.auto, at };
      localStorage.setItem(key, JSON.stringify(raw));
    }, [SAVE_KEY, lineId]);
    await resumeHere(page);
    return (await show(page)).lineId === lineId;
  };
  const spans = [
    // [入口, 途中, 終わりの行, 終わりの背景, 新しい背景, 名前]
    ['c02-001', 'c02-003', 'c02-006', 'hosho-field-afternoon', 'hosho-classroom', '5-2 教室 → 練習着でグラウンドへ'],
    ['c09e-001', 'c09e-003', 'c09e-006', 'hosho-clubroom', 'hosho-vending-area', '5-9 自販機の前 → 部室'],
    ['c11m-021', 'c11m-025', 'c11m-029', 'hosho-field-afternoon', 'hosho-school-exterior', '5-11 回想：外周と校舎の角 → 1周してグラウンド'],
    ['c15-008', 'c15-010', 'c15-014', 'regional-stadium-dugout', 'hosho-school-corridor', '5-15 回想：廊下 → 試合中のベンチ'],
    ['c18-pre-f', 'c18-pre-h', 'c18-pre-k', 'oyama-home-entry', 'oyama-home-exterior-night', '5-18 大山家の前 → 玄関'],
    ['c18-017', 'c18-017', 'c18-018', 'hospital-exam-room', 'hospital-waiting-room', '5-18 病院の待合室 → 診察室'],
    ['cbus-001', 'cbus-001', 'cbus-002', 'bus-interior', 'hosho-gate-bus-morning', '幕間 校門前のバス → 車内'],
  ];
  for (const [entry, mid, back, backBg, bg, name] of spans) {
    let at = await resumeAt(entry);
    let r = await bgIs(page, bg);
    check(name + '：入口（' + entry + '）でつづきから ' + bg, at && r.ok, JSON.stringify(r.got));
    await advanceToPicking(page, mid, pick);
    await resumeHere(page);
    r = await bgIs(page, bg);
    check(name + '：途中（' + mid + '）でリロードし、つづきからで同じ背景', (await show(page)).lineId === mid && r.ok, JSON.stringify(r.got));
    await advanceToPicking(page, back, pick);
    r = await bgIs(page, backBg);
    check(name + '：' + back + ' で既存の ' + backBg + ' に戻り、第3便の絵が残らない', (await show(page)).lineId === back && r.ok, JSON.stringify(r.got));
  }
  // 回想から現在への復帰（5-11・5-15）
  await resumeAt('c11m-029');
  await advanceToPicking(page, 'c11p-001', pick);
  check('5-11 回想が終わって現在へ戻る（c11p-001）：ベンチ', (await bgIs(page, 'hosho-field-bench')).ok);
  await resumeAt('c15-013');
  await advanceToPicking(page, 'c15-014', pick);
  check('5-15 回想が終わって試合へ戻る（c15-014）：地方球場のベンチ', (await bgIs(page, 'regional-stadium-dugout')).ok);
  await snap(page, 'batch3-' + viewport.width + '-' + pick);
  await ctx.close();
}

// 第4便の背景：駅までの道、平野の部屋、病院の廊下。区間の前後の切り替えと、つづきからでの復元。
// 平野の部屋は、再開しても左右の立ち絵が出ず、机が隠れないことも確かめる。
async function batch4InPlay(browser, viewport, label) {
  const ctx = await browser.newContext({ viewport });
  const page = await openGame(ctx, { speedZero: true });
  section('第4便の背景（' + label + '）');
  await clickText(page, 'はじめから');
  const resumeAt = async (lineId) => {
    await page.evaluate(([key, at]) => {
      const raw = JSON.parse(localStorage.getItem(key));
      raw.auto = { ...raw.auto, at };
      localStorage.setItem(key, JSON.stringify(raw));
    }, [SAVE_KEY, lineId]);
    await resumeHere(page);
    return (await show(page)).lineId === lineId;
  };
  const noPortraits = async () => (await portraitNow(page)).length === 0;
  const spans = [
    // [前の行, 前の背景, 入口, 途中, 終わりの行, 終わりの背景, 新しい背景, 名前]
    ['c02e-017', 'hosho-field-sunset', 'c02e-018', 'c02e-019', 'c03-001', 'hosho-field-afternoon', 'school-station-road-evening', '5-2 駅までの道'],
    ['cblank-010', 'hosho-clubroom', 'cblank-011', 'cblank-012', 'c21-001', 'hosho-field-afternoon', 'hirano-room', '幕間「空いた一行」平野の部屋'],
    ['c21-016', 'hospital-exam-room', 'c21-017', 'c21-017', 'c21-018', 'hosho-field-afternoon', 'hospital-corridor', '5-21 病院の廊下'],
  ];
  for (const [before, beforeBg, entry, mid, back, backBg, bg, name] of spans) {
    let at = await resumeAt(before);
    check(name + '：直前（' + before + '）は ' + beforeBg, at && (await bgIs(page, beforeBg)).ok);
    await advance(page);
    let r = await bgIs(page, bg);
    check(name + '：' + entry + ' で ' + bg + ' に切り替わる', (await show(page)).lineId === entry && r.ok, JSON.stringify(r.got));
    await advanceTo(page, mid);
    await resumeHere(page);
    r = await bgIs(page, bg);
    check(name + '：' + mid + ' でリロードし、つづきからで同じ背景', (await show(page)).lineId === mid && r.ok, JSON.stringify(r.got));
    if (bg === 'hirano-room') {
      check(name + '：つづきからのあとも左右の立ち絵が出ない（机が隠れない）', await noPortraits(), JSON.stringify(await portraitNow(page)));
      await snap(page, 'hirano-room-' + viewport.width);
    }
    await advanceTo(page, back);
    r = await bgIs(page, backBg);
    check(name + '：' + back + ' で既存の ' + backBg + ' に戻る', (await show(page)).lineId === back && r.ok, JSON.stringify(r.got));
  }
  for (const id of ['cblank-011', 'cblank-013']) {
    await resumeAt(id);
    check('平野の部屋（' + id + '）でつづきから：大山のメッセージの行も含め、左右とも立ち絵なし', await noPortraits() && (await bgIs(page, 'hirano-room')).ok, JSON.stringify(await portraitNow(page)));
  }
  await ctx.close();
}

// 5-26の連休の練習試合（対北陵・鳳翔のグラウンド）：両分岐の終わりから合流へ、つづきからでの復元、5-27へ。
async function rookiesHomeGround(browser, viewport, label, pick) {
  const ctx = await browser.newContext({ viewport });
  const page = await openGame(ctx, { speedZero: true });
  const branchEnd = pick === 0 ? 'c26a-010' : 'c26b-009';
  section('5-26 連休の練習試合（' + label + '・分岐は' + (pick === 0 ? '田原の捕球' : '小宮の守備') + '）');
  await clickText(page, 'はじめから');
  await page.evaluate(([key, at]) => {
    const raw = JSON.parse(localStorage.getItem(key));
    raw.auto = { ...raw.auto, at };
    localStorage.setItem(key, JSON.stringify(raw));
  }, [SAVE_KEY, 'c26-009']);
  await resumeHere(page);
  await advanceToPicking(page, branchEnd, pick);
  check('分岐の終わり（' + branchEnd + '）は放課後のグラウンド', (await bgIs(page, 'hosho-field-afternoon')).ok);
  await advance(page);
  let r = await bgIs(page, 'hosho-field-bench');
  check('合流（' + G.scenes['rookies-teirei'].lines[0].id + '）で鳳翔のベンチに切り替わる', (await show(page)).lineId === G.scenes['rookies-teirei'].lines[0].id && r.ok, JSON.stringify(r.got));
  await waitPortraitLoaded(page);
  const merged = (await portraitNow(page)).map((p) => p.file || p).join(',');
  check('合流（連休の練習試合の朝）では日和（ジャージ＋帽子）だけを出し、分岐の大山・田原・小宮・美空を残さない', /hiyori-jersey-cap-normal/.test(merged) && (await portraitNow(page)).length === 1 && !/oyama|tahara|komiya|misora/.test(merged), merged);
  await advanceToPicking(page, 'c26e-002-p8', pick);
  await resumeHere(page);
  r = await bgIs(page, 'hosho-field-bench');
  check('c26e-002-p8 でリロードし、つづきからで鳳翔のベンチに戻る', (await show(page)).lineId === 'c26e-002-p8' && r.ok, JSON.stringify(r.got));
  await advanceToPicking(page, 'c27-001', pick);
  check('5-27（c27-001）も鳳翔のベンチ', (await bgIs(page, 'hosho-field-bench')).ok);
  await ctx.close();
}

// 中田の表情差分：通常画面→差分→通常画面を実際に送り、差分の途中で保存・リロードして専用レイアウトが戻ること、区間の後で解除されることを確かめる。
const layoutNow = (page) => settled(page).then(() => page.evaluate(() => {
  const d = document.querySelector('.kit-dialogue').getBoundingClientRect();
  const sc = document.querySelector('.kit-scene').getBoundingClientRect();
  return ['left', 'right'].map((slot) => {
    const img = document.querySelector('.kit-portrait-' + slot + ' img');
    if (!img) return null;
    const r = img.getBoundingClientRect();
    const cs = getComputedStyle(img);
    return { slot, file: img.getAttribute('src').split('/').pop(), loaded: img.complete && img.naturalWidth === 859,
      top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height, fit: cs.objectFit,
      dialogueTop: d.top, scene: { left: sc.left, right: sc.right, top: sc.top, bottom: sc.bottom }, vw: innerWidth, vh: innerHeight };
  }).filter(Boolean);
}));
const at = (l, nx, ny) => ({ x: l.left + nx / 859 * l.width, y: l.top + ny / 1280 * l.height }); // 元画像の座標 → 画面の座標（全身表示のとき）

async function expressionsBatch01(browser, viewport) {
  const ctx = await browser.newContext({ viewport });
  const page = await openGame(ctx, { speedZero: true });
  await clickText(page, 'はじめから');
  const resumeAt = async at => {
    await page.evaluate(([key, at]) => {
      const raw = JSON.parse(localStorage.getItem(key));
      raw.auto.at = at;
      localStorage.setItem(key, JSON.stringify(raw));
    }, [SAVE_KEY, at]);
    await resumeHere(page);
  };
  section('表情第1便・一枚絵 (' + viewport.width + ')');
  const spans = [
    ['c06e-004a','c06e-005','c06e-006','misora-game-uniform-pale.webp'],
    ['c06e-006','c06e-007','c06e-008','misora-game-uniform-angry.webp'],
    ['c07-005','c07-005','c07-006','misora-game-uniform-flustered-chibi.webp'],
    ['c07-016','c07-016','c07-017','misora-game-uniform-flustered-chibi.webp'],
    ['c10-020','c10-022','c10-023','kawamoto-casual-shock.webp'],
    ['c10-022','c10-027','c10-028','oyama-practice-angry.webp'],
    ['c10-029','c10-030','c10-031','kawamoto-casual-angry.webp'],
    ['c11w-006','c11w-007','c11e-001','oyama-practice-frustrated.webp'],
  ];
  for (const [first,last,after,file] of spans) {
    await resumeAt(first);
    let l = (await layoutNow(page)).find(x => x.file === file);
    check(first + ': 再開で差分が読み込まれる（描かれた頭は画面内）', l && l.loaded && l.top + (file === 'oyama-practice-angry.webp' ? 94 / 1280 * l.height : 0) >= -1, JSON.stringify(l));
    check(first + ': 本文と操作が画面内に収まる', fits(await layout(page)));
    await snap(page, 'batch01-' + first + '-' + viewport.width);
    await advanceTo(page,last);
    await resumeHere(page);
    check(last + ': 区間末尾でも差分と配置を復元', (await layoutNow(page)).some(x => x.file === file && x.loaded));
    await advance(page);
    check(after + ': 次の行で差分を解除', (await show(page)).lineId === after && !(await layoutNow(page)).some(x => x.file === file));
  }
  await resumeAt('cnews-009');
  check('新聞CG: 直前には出ない', await page.locator('.kit-cg').isHidden());
  await advance(page);
  await page.waitForFunction(() => {const i=document.querySelector('.kit-cg');return !i.hidden && i.complete && i.naturalWidth === 1920;});
  check('cnews-010: 一枚絵に切り替わり、立ち絵は出ない', (await show(page)).lineId === 'cnews-010' && (await portraitNow(page)).length === 0);
  check('CG到達で鑑賞用に解放される', await page.evaluate(() => !!KIT.s.gallery['cnews-oyama-tears-newspaper']));
  await snap(page, 'batch01-cg-' + viewport.width);
  await advanceTo(page,'cnews-011c');
  await resumeHere(page);
  check('cnews-011c: つづきからでCGを復元', await page.locator('.kit-cg').isVisible());
  await advance(page);
  check('cnews-012: 通常の部室に戻る', (await show(page)).lineId === 'cnews-012' && await page.locator('.kit-cg').isHidden() && (await bgIs(page,'hosho-clubroom')).ok);
  await ctx.close();
}

async function expressionsInPlay(browser, viewport, label) {
  const ctx = await browser.newContext({ viewport });
  const page = await openGame(ctx, { speedZero: true });
  section('中田の表情差分（' + label + '）');
  await clickText(page, 'はじめから');
  const resumeAt = async (lineId) => {
    await page.evaluate(([key, a]) => {
      const raw = JSON.parse(localStorage.getItem(key));
      raw.auto = { ...raw.auto, at: a };
      localStorage.setItem(key, JSON.stringify(raw));
    }, [SAVE_KEY, lineId]);
    await resumeHere(page);
    return (await show(page)).lineId === lineId;
  };
  const files = async () => (await layoutNow(page)).map((l) => l.slot + ':' + l.file).join(',');
  const one = async (file) => (await layoutNow(page)).find((l) => l.file === file);

  const geo = () => page.evaluate(() => {
    const btn = [...document.querySelectorAll('.kit-bar .kit-btn, .kit-bar .kit-sound, .kit-page')].map((e) => e.getBoundingClientRect()).map((r) => ({ l: r.left, t: r.top, r: r.right, b: r.bottom }));
    return { btn };
  });
  const underButton = async (p) => (await geo()).btn.some((r) => p.x >= r.l && p.x <= r.r && p.y >= r.t && p.y <= r.b);
  const small = viewport.height <= 500;

  // 激怒：c08-020（美空との会話）→ c08-021〜c08-023（中田の寄り）→ c08-024（美空に戻る）
  // 素材は上半身で、元画像の下端で太ももが切れている。切り口（画像の下端）は必ず画面の下へ出す。
  check('5-8 c08-020 は美空との通常の会話画面', await resumeAt('c08-020') && await files() === 'right:misora-game-uniform-normal.webp', await files());
  await advance(page); await waitPortraitLoaded(page);
  let l = await one('nakata-practice-rage.webp');
  check('c08-021 で中田の激怒に切り替わり、美空は一時的に出ない', (await files()) === 'right:nakata-practice-rage.webp' && l.loaded, await files());
  check('c08-021 の本文は確定文（言いかけて、給水台の中田と目が合う）', (await show(page)).lineId === 'c08-021' && (await show(page)).prose.replace(/\n/g, '') === 'いつからお父さんに聞いてるんですか、と言いかけた。給水台の中田先輩と、目が合った。', (await show(page)).prose);
  check('激怒：身体の切り口（画像の下端）が画面の下へ抜け、画面内に出ない', l && l.bottom >= l.vh - 0.5, JSON.stringify(l));
  check('激怒：湯気の残る頭と吠える顔（元画像の上から約320pxまで）が本文枠の上にある', l && at(l, 430, 60).y >= -40 && at(l, 430, 320).y <= l.dialogueTop, JSON.stringify(l));
  check('激怒（新版）：あごの横の潰れた硬球（元画像の約 300,320）と、握った拳の下端（約480px）が本文枠の上にある', l && at(l, 300, 320).y <= l.dialogueTop && at(l, 300, 480).y <= l.dialogueTop + 2 && at(l, 300, 320).y > 0, JSON.stringify(l));
  check('激怒：通常の全身立ち絵より大きい寄り（画面の高さ以上）で、画面の中央に置く', l && l.height >= l.vh && Math.abs((l.left + l.right) / 2 - l.vw / 2) < 2, JSON.stringify(l));
  await advance(page);
  await resumeHere(page);
  l = await one('nakata-practice-rage.webp');
  check('c08-022 でリロードし、つづきからで激怒の画像と寄りの配置が戻る（切り口は画面外のまま）', (await show(page)).lineId === 'c08-022' && l && l.loaded && Math.abs((l.left + l.right) / 2 - l.vw / 2) < 2 && l.bottom >= l.vh - 0.5, JSON.stringify(l));
  check('c08-022 の本文は確定文（質問を引っ込める）', (await show(page)).prose.replace(/\n/g, '') === '……聞くのは、今度にしよう。');
  await advance(page);
  check('c08-023 は激怒のまま「次は50周じゃ済まない気がした。」', (await show(page)).lineId === 'c08-023' && (await show(page)).prose === '次は50周じゃ済まない気がした。' && (await files()) === 'right:nakata-practice-rage.webp', await files());
  await advance(page); await waitPortraitLoaded(page);
  check('c08-024 で質問をやめた平野の行動（質問の続きを書き、見せようと持ち上げた紙を監督が取る）へつながる', /^質問の続きを急いで書いた。\n書いたところを監督に見せるつもりで持ち上げたら、\nもう端をつまんで取られていた。/.test((await show(page)).prose));
  l = await one('misora-game-uniform-normal.webp');
  check('c08-024 で美空との通常の会話画面に戻り、寄りの配置は解除される', (await show(page)).lineId === 'c08-024' && (await files()) === 'right:misora-game-uniform-normal.webp' && l.right >= l.vw - 1, await files());

  // 驚き：c08-040（美空）→ c08-041〜c08-043（左に中田の驚き）→ c08b-001（部室と日和）
  await resumeAt('c08-040');
  check('5-8 c08-040 は美空だけ', await files() === 'right:misora-game-uniform-normal.webp', await files());
  await advance(page); await waitPortraitLoaded(page);
  l = await one('nakata-practice-shock.webp');
  check('c08-041 で左に中田の驚き、右の美空はそのまま', (await files()) === 'left:nakata-practice-shock.webp,right:misora-game-uniform-normal.webp' && l.loaded, await files());
  const ball = l && at(l, 745, 1230), feet = l && at(l, 400, 1256), jaw = l && at(l, 800, 560);
  const inScene = (p) => p.x >= l.scene.left && p.x <= l.scene.right && p.y >= l.scene.top && p.y <= l.scene.bottom;
  check('驚き：本文枠の上に浮かせず、足元は本文枠の後ろか画面の下（通常の立ち絵と同じ立ち位置）。頭は画面内', l && feet.y >= l.dialogueTop - 2 && at(l, 500, 169).y >= 0, JSON.stringify(l));
  check('驚き：伸びた顎と開いた口が本文枠の上にあり、場面名の札に隠れない', l && jaw.y < l.dialogueTop && !inScene(jaw), JSON.stringify({ jaw, scene: l && l.scene }));
  check('驚き：転がる球は画面内で、操作ボタンとページ表示に隠れない', l && ball.y < l.vh && ball.x > 0 && !(await underButton(ball)), JSON.stringify(ball));
  check('驚き：顔が読める大きさ（高さの小さい画面では画面の高さいっぱい）', l && (small ? l.height >= l.vh - 1 : l.height >= l.vh * 0.7), JSON.stringify(l));
  check('驚き：画面の左側に置く（左右反転しない）', l && l.left < l.vw / 2 && l.right < l.vw * 0.62, JSON.stringify(l));
  await advance(page);
  await resumeHere(page);
  l = await one('nakata-practice-shock.webp');
  check('c08-042 でリロードし、つづきからで驚きの画像と配置が戻る', (await show(page)).lineId === 'c08-042' && l && l.loaded && at(l, 400, 1256).y >= l.dialogueTop - 2, JSON.stringify(l));
  await advance(page); await advance(page); await waitPortraitLoaded(page);
  check('c08b-001 で中田は消え、部室と日和の画面へ移る', (await show(page)).lineId === 'c08b-001' && (await files()) === 'right:hiyori-jersey-normal.webp' && (await bgIs(page, 'hosho-clubroom')).ok, await files());

  // 照れ笑い（5-4）：c04-019 → c04-022 → c04-023（中田を消す）。隣の美空や、5-7 の通常の中田と同じ尺度で並べる（座った姿勢を上下位置で再現しない）。
  await resumeAt('c04-019');
  await advanceTo(page, 'c04-022'); await waitPortraitLoaded(page);
  l = await one('nakata-practice-bashful.webp');
  let m = await one('misora-game-uniform-normal.webp');
  check('5-4 c04-022 で照れ笑いの中田が左に出る（右に美空）', (await files()) === 'left:nakata-practice-bashful.webp,right:misora-game-uniform-normal.webp' && l.loaded, await files());
  check('5-4 の照れ笑いは切り抜かない（画像の縦横比のまま。身体の切り口が画面に出ない）', l && l.fit !== 'cover' && Math.abs(l.width / l.height - 859 / 1280) < 0.02, JSON.stringify(l));
  check('5-4 の照れ笑い：隣の美空と同じ尺度（画像の高さと上端が同じ。中田だけ低い・大きいことがない）', l && m && Math.abs(l.height - m.height) < 1 && Math.abs(l.top - m.top) < 1, JSON.stringify({ nakata: l && [l.top, l.height], misora: m && [m.top, m.height] }));
  check('5-4 の照れ笑い：頭は画面内、顎（元画像の上から約230px）は本文枠の上', l && at(l, 430, 40).y >= 0 && at(l, 430, 230).y <= l.dialogueTop + 2, JSON.stringify(l));
  await resumeHere(page);
  const l2 = await one('nakata-practice-bashful.webp');
  check('c04-022 でリロードし、つづきからで同じ尺度と位置が戻る', l2 && l && Math.abs(l2.height - l.height) < 1 && Math.abs(l2.top - l.top) < 1, JSON.stringify(l2));
  await advance(page);
  check('c04-023 で中田を消し、美空だけに戻る', (await show(page)).lineId === 'c04-023' && (await files()) === 'right:misora-game-uniform-normal.webp', await files());

  // 5-7：c07-005〜c07-006（美空の動揺。中田は給水台から叫んで突っ込んでくる）→ c07-006a（美空が手を引いて通常の顔）
  // → c07-007〜c07-015（中田が2人のあいだに立つ）→ c07-016（美空の動揺、中田は残る）→ c07-017〜c07-018（照れ笑い・立ち姿の全身）
  check('5-7 c07-005 は美空の動揺（半デフォルメ版。中田はまだ給水台から叫んでいる段階）', await resumeAt('c07-005') && await files() === 'right:misora-game-uniform-flustered-chibi.webp', await files());
  let c = await one('misora-game-uniform-flustered-chibi.webp');
  check('動揺（半デフォルメ版）：帽子（元画像の上から約75px）は画面内で、顔と顎（約420pxまで）が本文枠の上にある', c && at(c, 430, 420).y <= c.dialogueTop + 2 && at(c, 430, 75).y >= 0, JSON.stringify(c));
  check('動揺（半デフォルメ版）：浮かせず、足元（約1260px）は本文枠の後ろか画面の下', c && at(c, 430, 1260).y >= c.dialogueTop - 2, JSON.stringify(c));
  await advance(page); await waitPortraitLoaded(page);
  check('c07-006 で美空は通常の顔に戻り、左に中田の突進が出る（動揺 → 突進の順）', (await show(page)).lineId === 'c07-006' && (await files()) === 'left:nakata-practice-confronting.webp,right:misora-game-uniform-normal.webp', await files());
  const mn = await one('misora-game-uniform-normal.webp');
  // 肩幅：半デフォルメ版は元画像で約 360px（x 540〜900 のうち描かれた肩）、通常の美空は約 320px。見かけの肩の大きさをそろえる
  check('動揺（半デフォルメ版）は、通常の美空と肩の見かけの大きさがそろう（比 0.8〜1.25）、同じ右の位置', c && mn && (c.height * 360) / (mn.height * 320) >= 0.8 && (c.height * 360) / (mn.height * 320) <= 1.25 && Math.abs((c.left + c.right) / 2 - (mn.left + mn.right) / 2) < c.vw * 0.15, JSON.stringify({ c: c && c.height, n: mn && mn.height }));
  await advanceTo(page, 'c07-006a'); await waitPortraitLoaded(page);
  m = await one('misora-game-uniform-normal.webp');
  check('c07-006a で美空は通常の顔に戻り、通常の美空と同じ右の位置にいる（左は中田の突進）', (await files()) === 'left:nakata-practice-confronting.webp,right:misora-game-uniform-normal.webp' && c && m && Math.abs((c.left + c.right) / 2 - (m.left + m.right) / 2) < c.vw * 0.15, await files());
  await advance(page); await waitPortraitLoaded(page);
  check('c07-007 で中田が平野の前まで来て、左に出る（右の美空はそのまま）', (await show(page)).lineId === 'c07-007' && (await files()) === 'left:nakata-practice-normal.webp,right:misora-game-uniform-normal.webp', await files());
  await resumeAt('c07-013');
  check('c07-013（「外周50周！」）でつづきからでも、中田と美空が戻る', (await files()) === 'left:nakata-practice-normal.webp,right:misora-game-uniform-normal.webp', await files());
  check('5-7 c07-016（美空が褒める行）は美空の動揺。中田は残り、まだ照れ顔を出さない', await resumeAt('c07-016') && await files() === 'left:nakata-practice-normal.webp,right:misora-game-uniform-flustered-chibi.webp', await files());
  await advance(page); await waitPortraitLoaded(page);
  l = await one('nakata-practice-bashful.webp');
  check('c07-017 で照れ笑いの中田が全身の立ち姿で出る（切り抜かない）', (await files()) === 'left:nakata-practice-bashful.webp' && l.fit !== 'cover' && Math.abs(l.width / l.height - 859 / 1280) < 0.02, JSON.stringify(l));
  await advance(page);
  await resumeHere(page);
  l = await one('nakata-practice-bashful.webp');
  check('c07-018 でリロードし、つづきからで全身の照れ笑いが戻る', (await show(page)).lineId === 'c07-018' && l && l.fit !== 'cover', JSON.stringify(l));
  await advance(page);
  check('c07-019 で中田を消す', (await show(page)).lineId === 'c07-019' && (await files()) === '', await files());
  await advance(page); await waitPortraitLoaded(page);
  check('c07-020 で既存の通常顔に切り替わる', (await files()) === 'left:nakata-practice-normal.webp', await files());
  // 5-10：河本の驚き（c10-020）は、隣の美空・通常の河本と同じ尺度。大山の怒り（c10-022）は、顔と叫ぶ口が本文枠の上
  await resumeAt('c10-019');
  const kn = await one('kawamoto-casual-normal.webp');
  await advance(page); await waitPortraitLoaded(page);
  const ks = await one('kawamoto-casual-shock.webp'), ms = await one('misora-game-uniform-normal.webp');
  check('c10-020：河本の驚きは、通常の河本・隣の美空と同じ尺度（驚いても人物全体が縮まない）', ks && kn && ms && Math.abs(ks.height - kn.height) < 1 && Math.abs(ks.top - kn.top) < 1 && Math.abs(ks.height - ms.height) < 1, JSON.stringify({ normal: kn && [kn.top, kn.height], shock: ks && [ks.top, ks.height], misora: ms && [ms.top, ms.height] }));
  check('c10-020：河本の驚いた顔（元画像の上から顎の約300pxまで）は本文枠の上', ks && at(ks, 430, 300).y <= ks.dialogueTop + 2 && at(ks, 430, 25).y >= -2, JSON.stringify(ks));
  await advanceTo(page, 'c10-022'); await waitPortraitLoaded(page);
  const oa = await one('oyama-practice-angry.webp'), ks2 = await one('kawamoto-casual-shock.webp');
  check('c10-022：大山の怒りは、髪が画面内で、叫ぶ口（元画像の上から約500px）が本文枠の上', oa && at(oa, 300, 94).y >= -2 && at(oa, 300, 500).y <= oa.dialogueTop + 2, JSON.stringify(oa));
  check('c10-022：大山の怒りは、隣の河本より極端に小さくしない（画像の高さが河本の7割以上）', oa && ks2 && oa.height >= ks2.height * 0.7, JSON.stringify({ oyama: oa && oa.height, kawamoto: ks2 && ks2.height }));
  await advance(page); await waitPortraitLoaded(page);
  const kn2 = await one('kawamoto-casual-normal.webp');
  check('c10-023：河本は通常顔に戻り、驚きのときと同じ尺度', kn2 && ks2 && Math.abs(kn2.height - ks2.height) < 1 && Math.abs(kn2.top - ks2.top) < 1, JSON.stringify(kn2));
  await snap(page, 'expressions-' + viewport.width);
  await ctx.close();
}

// 一枚絵第2便：表示開始・維持・解除と通常画面への復帰、区間中のつづきから、重要部分の位置、CG 鑑賞への解放、5-26 の両分岐。
const cgNow = (page) => settled(page).then(() => page.evaluate(() => {
  const cg = document.querySelector('.kit-cg');
  const dEl = document.querySelector('.kit-dialogue');
  const d = dEl.getBoundingClientRect();
  if (cg.hidden || !cg.getAttribute('src')) return null;
  const r = cg.getBoundingClientRect();
  const cs = getComputedStyle(cg);
  const pad = ['Top', 'Right', 'Bottom', 'Left'].reduce((n, k) => n + (parseFloat(cs['padding' + k]) || 0), 0);
  // object-fit: cover の内容（画像が描かれる領域）。object-position の割合で切る位置を決める
  const scale = Math.max(r.width / 1920, r.height / 1080);
  const w = 1920 * scale, h = 1080 * scale;
  const [px, py] = cs.objectPosition.split(' ').map((v) => parseFloat(v) / 100);
  const left = r.left + (r.width - w) * px, top = r.top + (r.height - h) * py;
  const rects = [d, ...[...document.querySelectorAll('.kit-bar .kit-btn, .kit-bar .kit-sound, .kit-page, .kit-scene')].map((e) => e.getBoundingClientRect())]
    .map((b) => ({ l: b.left, t: b.top, r: b.right, b: b.bottom }));
  return { file: cg.getAttribute('src').split('/').pop(), loaded: cg.complete && cg.naturalWidth === 1920, fit: cs.objectFit, pad,
    full: r.left <= 0 && r.top <= 0 && r.right >= innerWidth && r.bottom >= innerHeight && cs.objectFit === 'cover' && pad === 0 &&
      left <= 0.5 && top <= 0.5 && left + w >= innerWidth - 0.5 && top + h >= innerHeight - 0.5,
    img: { left, top, w, h }, rects, dialogueTop: d.top, dialogueMinHeight: getComputedStyle(dEl).minHeight, vw: innerWidth, vh: innerHeight };
}));
// 本文欄・場面名・ページ数・操作ボタンのどれにも重ならず、画面内にある
const cgVisible = (c, pt) => pt && pt.x > 0 && pt.x < c.vw && pt.y > 0 && pt.y < c.vh &&
  c.rects.every((b) => !(pt.x >= b.l - 4 && pt.x <= b.r + 4 && pt.y >= b.t - 4 && pt.y <= b.b + 4));
// 通常画面の本文欄（CG 専用の調整が残っていない）
const plainDialogue = (page) => settled(page).then(() => page.evaluate(() => {
  const d = getComputedStyle(document.querySelector('.kit-dialogue'));
  const r = document.querySelector('.kit-dialogue').getBoundingClientRect();
  return { minHeight: d.minHeight, bg: d.backgroundColor, width: r.width, vh: innerHeight, rect: [r.left, r.top, r.width, r.height].map(Math.round).join(',') };
}));
const cgPoint = (c, fx, fy) => ({ x: c.img.left + fx * c.img.w, y: c.img.top + fy * c.img.h });
async function cgBatch02InPlay(browser, viewport, label, pick) {
  const ctx = await browser.newContext({ viewport });
  const page = await openGame(ctx, { speedZero: true });
  section('一枚絵第2便（' + label + '・5-26は' + (pick === 0 ? '田原の捕球' : '小宮の守備') + '）');
  await clickText(page, 'はじめから');
  const resumeAt = async (lineId) => {
    await page.evaluate(([key, a]) => {
      const raw = JSON.parse(localStorage.getItem(key));
      raw.auto = { ...raw.auto, at: a };
      localStorage.setItem(key, JSON.stringify(raw));
    }, [SAVE_KEY, lineId]);
    await resumeHere(page);
    return (await show(page)).lineId === lineId;
  };
  const waitCg = () => page.waitForFunction(() => { const c = document.querySelector('.kit-cg'); return c.hidden || (c.complete && c.naturalWidth > 0); }, null, { timeout: 8000 });
  const gallery = () => page.evaluate(() => ({ ...KIT.s.gallery }));
  const ALL = ['hirano-field-visit-vision', 'cbus-oyama-daydream-bride'];
  check('はじめの時点で、第2便の一枚絵はどれも未解放', Object.keys(await gallery()).filter((k) => ALL.includes(k)).length === 0, JSON.stringify(await gallery()));
  // [直前の行, 開始, 途中, 末尾, 解除の行, 画像, 解除後の立ち絵, 重要部分（画像内の割合）, 名前]
  const spans = [
    ['c01-008', 'c01-009', 'c01-010', 'c01-011', 'c01-012', 'hirano-field-visit-vision.webp', '', [[0.93, 0.8, 'グラブと球']], '平野の朝練見学'],
    ['cbus-003', 'cbus-003a', 'cbus-003a', 'cbus-003a', 'cbus-004', 'cbus-oyama-daydream-bride.webp', '', [[0.48, 0.33, '美空の顔'], [0.33, 0.2, '綿帽子']], '大山'],
    // 第14便：投げる前の手元の挿絵（c03-040-p1）→ 大山のマウンド姿（c03-041）→ ベンチ（c03-042）。甲子園初戦は日和の立ち絵（c30-001-p7）→ 一枚絵 → 小宮（c30-002）
    ['c03-040-p1', 'c03-041', 'c03-041', 'c03-041', 'c03-042', 'oyama-mound-set.webp', '', [[0.61, 0.2, '大山の目'], [0.62, 0.33, '大山の口元']], 'マウンドの大山'],
    ['c30-001-p7', 'c30-001-p8', 'c30-001-p8', 'c30-001-p8', 'c30-002', 'c30-koshien-before-first-game.webp', 'right:komiya-game-uniform-normal.webp',
      [[0.31, 0.28, '小宮の顔'], [0.63, 0.25, '美空の顔'], [0.855, 0.14, '大山の顔'], [0.54, 0.39, '田原の顔'], [0.69, 0.36, '日和の顔']], '甲子園初戦'],
    // 第15便：決勝9回裏。既存の守備の行（c33h-002d、立ち絵なし）→ 打席の斎藤（c33h-002-s2）〜先輩の台詞（s4）→ 平野の心の声（s5）で甲子園のベンチへ
    ['c33h-002d', 'c33h-002-s2', 'c33h-002-s3', 'c33h-002-s4', 'c33h-002-s5', 'saito-final-at-bat.webp', '', [[0.41, 0.33, '斎藤の目'], [0.41, 0.42, '斎藤の口元'], [0.55, 0.6, '斎藤の手']], '最後の打席'],
  ];
  for (const [before, start, mid, end, release, file, after, points, name] of spans) {
    await resumeAt(before);
    check(name + '：直前（' + before + '）は一枚絵なし', (await cgNow(page)) === null);
    const frameBefore = (await plainDialogue(page)).rect;
    await advance(page); await waitCg();
    let c = await cgNow(page);
    const frameDuring = (await plainDialogue(page)).rect;
    check(name + '：一枚絵の表示中も、本文枠の下地は通常と同じ', (await plainDialogue(page)).bg === 'rgba(12, 12, 18, 0.82)');
    check(name + '：' + start + ' で一枚絵が表示され、縮小・余白なしで画面全体を覆う（cover）', (await show(page)).lineId === start && c && c.file === file && c.loaded && c.full, JSON.stringify(c));
    check(name + '：一枚絵の表示中は立ち絵を出さない', (await portraitNow(page)).length === 0);
    for (const [fx, fy, what] of points) {
      const pt = c && cgPoint(c, fx, fy);
      // 本文枠は一枚絵の表示中も固定なので、重要部分が本文枠に重なることがある（docs/03-assets-and-staging.md に記録）。画面内にあることだけを確かめ、重なりは記録する
      check(name + '：' + what + ' が画面内にある', pt && pt.x > 0 && pt.x < c.vw && pt.y > 0 && pt.y < c.vh, JSON.stringify(pt));
      if (c && !cgVisible(c, pt)) CG_HIDDEN.add(viewport.width + '×' + viewport.height + ' ' + name + '：' + what);
    }
    check(name + '：' + start + ' に到達して CG 鑑賞へ解放される', !!(await gallery())[file.replace('.webp', '')]);
    await advanceToPicking(page, mid, pick);
    await resumeHere(page); await waitCg();
    const r = await cgNow(page);
    check(name + '：' + mid + ' でリロードし、つづきからで同じ画像と配置に戻る', (await show(page)).lineId === mid && r && r.file === file && r.full && c && Math.abs(r.img.w - c.img.w) < 2 && Math.abs(r.img.top - c.img.top) < 2, JSON.stringify(r));
    await advanceToPicking(page, end, pick);
    check(name + '：末尾（' + end + '）まで一枚絵を維持する', ((await cgNow(page)) || {}).file === file);
    await advanceToPicking(page, release, pick);
    await waitPortraitLoaded(page);
    const files = (await layoutNow(page)).map((l) => l.slot + ':' + l.file).join(',');
    check(name + '：' + release + ' で一枚絵を解除し、その行の背景と立ち絵に戻る', (await show(page)).lineId === release && (await cgNow(page)) === null && files === after, files);
    const pd = await plainDialogue(page);
    check(name + '：一枚絵の前・表示中・解除後で、本文枠の位置と大きさと下地が同じ', pd.rect === frameBefore && frameDuring === frameBefore && pd.bg === 'rgba(12, 12, 18, 0.82)' && pd.bgDuring === undefined, frameBefore + ' / ' + frameDuring + ' / ' + pd.rect);
  }
  // 第15便：表示区間の各行から「つづきから」で同じ画像に戻り、解除の行からは戻らない。勝敗の分岐のどちらへ進んでも一枚絵は残らない
  {
    const cgFile = async () => { const c = await cgNow(page); return c ? c.file : ''; };
    const resumed = [];
    for (const at of ['c33h-002-s2', 'c33h-002-s3', 'c33h-002-s4', 'c33h-002-s5', 'c33h-002-s6']) {
      await resumeAt(at); await waitCg();
      resumed.push(at + ':' + (await cgFile()) + ':' + (await portraitNow(page)).length);
    }
    check('最後の打席：s2〜s4 の各行から再開すると同じ一枚絵（立ち絵なし）、s5・s6 から再開すると一枚絵なし', resumed.join(',') === 'c33h-002-s2:saito-final-at-bat.webp:0,c33h-002-s3:saito-final-at-bat.webp:0,c33h-002-s4:saito-final-at-bat.webp:0,c33h-002-s5::0,c33h-002-s6::0', resumed.join(','));
    const route = async (prep, first) => {
      await page.evaluate(([key, p]) => { const raw = JSON.parse(localStorage.getItem(key)); raw.auto = { ...raw.auto, at: 'c33h-002-s4', flags: { ...raw.auto.flags, teireiPrep: p, teireiRecovery: false } }; localStorage.setItem(key, JSON.stringify(raw)); }, [SAVE_KEY, prep]);
      await resumeHere(page); await waitCg();
      const at4 = await cgFile();
      await advanceToPicking(page, first, pick);
      await waitPortraitLoaded(page);
      return { at4, line: (await show(page)).lineId, cg: await cgFile(), open: !!(await gallery())['saito-final-at-bat'] };
    };
    const win = await route(true, 'c33i-001');
    const loss = await route(false, 'c33k-001');
    check('最後の打席：勝利の経路（c33i-001）・敗北の経路（c33k-001）のどちらへ進んでも一枚絵は残らず、CG 鑑賞の解放は保たれる',
      win.at4 === 'saito-final-at-bat.webp' && win.line === 'c33i-001' && win.cg === '' && win.open && loss.at4 === 'saito-final-at-bat.webp' && loss.line === 'c33k-001' && loss.cg === '' && loss.open, JSON.stringify({ win, loss }));
  }
  // 5-26 の分岐（選んだ側）を通っても一枚絵は出ず、CG 鑑賞は残す3枚だけ
  await resumeAt(await page.evaluate(() => KIT_GAME.scenes['tahara-and-komiya'].lines.at(-1).id));
  await advanceToPicking(page, 'c26e-001', pick);
  check('5-26 合流（c26e-001）まで進んでも一枚絵は出ない', (await cgNow(page)) === null);
  await advanceToPicking(page, 'c27-001', pick);
  await clickText(page, 'タイトル');
  await page.waitForFunction(() => KIT.s.screen === 'title');
  await clickText(page, 'CG鑑賞');
  const cards = await page.evaluate(() => [...document.querySelectorAll('.kit-cg-card')].map((b) => ({ open: !b.classList.contains('locked'), text: b.textContent })));
  const ids = await page.evaluate(() => Object.keys(KIT_GAME.assets.cgs));
  check('CG 鑑賞の項目は14枚（第5便・第7便・第8便・第14便・第15便を含む）だけで、削除した4枚の項目は出ない', cards.length === 14 && JSON.stringify(ids.slice().sort()) === JSON.stringify(['c04-misora-arrival', 'c11m-misora-first-impression', 'c16-sasaki-daydream-bride', 'c20-misora-tears', 'c24-tsuyoshi-looming', 'c29h-misora-shadowed-smile', 'c30-koshien-before-first-game', 'c35-misora-full-smile', 'c36-ending-leap', 'cbus-oyama-daydream-bride', 'cnews-oyama-tears-newspaper', 'hirano-field-visit-vision', 'oyama-mound-set', 'saito-final-at-bat']), JSON.stringify(cards));
  check('通った場面の一枚絵（平野の朝練見学・大山の白無垢）は解放されている', ALL.every((id) => cards[ids.indexOf(id)] && cards[ids.indexOf(id)].open), JSON.stringify(cards));
  await snap(page, 'cg-batch02-' + viewport.width + '-' + pick);
  // 新聞の一枚絵（表情第1便）も、縮小・余白なしで画面全体を覆う
  await resumeAt('cnews-011'); await waitCg();
  const news = await cgNow(page);
  check('新聞：cnews-011 で一枚絵が画面全体を覆う（cover）', news && news.file === 'cnews-oyama-tears-newspaper.webp' && news.full && news.loaded, JSON.stringify(news));
  check('新聞：破った新聞と大山の顔が、本文枠・操作ボタンに隠れない', [[0.18, 0.12], [0.43, 0.12], [0.62, 0.14]].every(([x, y]) => cgVisible(news, cgPoint(news, x, y))));
  const newsFrame = (await plainDialogue(page)).rect;
  await advanceToPicking(page, 'cnews-012', pick);
  check('新聞：cnews-012 で解除し、本文枠は一枚絵の表示中と同じ位置と大きさ', (await cgNow(page)) === null && (await plainDialogue(page)).rect === newsFrame);
  if (pick === 0) {
    // 第14便の2枚：AUTO・既読SKIP・次の選択肢まで で送っても、1行だけの一枚絵が次の行に残らない。追加行（c30-001-p8）は旧い既読では未読
    const cgId = async () => { const c = await cgNow(page); return c ? c.file.replace('.webp', '') : ''; };
    await resumeAt('c03-040-p1');
    await clickText(page, 'AUTO');
    await page.waitForFunction(() => KIT.s.lineId === 'c03-041', null, { timeout: 15000 });
    const autoOn = await cgId();
    await page.waitForFunction(() => KIT.s.lineId === 'c03-042', null, { timeout: 15000 });
    const autoOff = await cgId();
    await clickText(page, 'AUTO');
    check('AUTO：c03-041 で大山のマウンド姿を出し、c03-042 で解除してベンチに戻る（立ち絵なし）', autoOn === 'oyama-mound-set' && autoOff === '' && (await portraitNow(page)).length === 0 && (await show(page)).bg.includes('hosho-field-bench'), autoOn + ' / ' + autoOff);
    // 第15便：AUTO で最後の打席の区間を通ると、s2 で出して s5 で解除する（立ち絵は重ねない）
    await resumeAt('c33h-002d');
    await clickText(page, 'AUTO');
    await page.waitForFunction(() => KIT.s.lineId === 'c33h-002-s2', null, { timeout: 15000 });
    await waitCg();
    const autoSaito = await cgId();
    const autoPorts = (await portraitNow(page)).length;
    await page.waitForFunction(() => KIT.s.lineId === 'c33h-002-s5', null, { timeout: 30000 });
    const autoSaitoOff = await cgId();
    await clickText(page, 'AUTO');
    check('AUTO：c33h-002-s2 で最後の打席を出し（立ち絵なし）、c33h-002-s5 で解除して甲子園のベンチに戻る', autoSaito === 'saito-final-at-bat' && autoPorts === 0 && autoSaitoOff === '' && (await show(page)).bg.includes('koshien-dugout'), autoSaito + ' / ' + autoSaitoOff);
    // 旧い既読：今回の追加前に決勝を読んだ保存。追加行は未読、文言を変えた c33d-001・c33d-002 も未読、変えていない既存行は既読のまま
    const OLD = { 'c33d-001': '鳳翔は先攻だった。\n1回裏、先頭の斎藤が大山の速球をセンター前へ打った。\n大山は次の打者に投げるまで、斎藤が1塁で取ったリードを何度も見ていた。',
      'c33d-002': '斎藤は次の球を左前へ打った。\n続く安打で3塁まで進み、外野フライでホームを踏んだ。3対3。\nその回を終えて田原が鳳翔のベンチに戻ってきたときには、\nもう9回の先頭打者がヘルメットをかぶっていた。' };
    await page.evaluate(([key, old]) => {
      const raw = JSON.parse(localStorage.getItem(key));
      raw.seen = [...KIT.byId.keys()].filter((id) => !/^c33[dh]-00[12]-s\d+$/.test(id)).map((id) => { const l = KIT.byId.get(id).line; return id + '#' + KitValidate.hashLine(old[id] ? { ...l, text: old[id] } : l); });
      raw.auto = { ...raw.auto, at: 'c33h-001' };
      localStorage.setItem(key, JSON.stringify(raw));
    }, [SAVE_KEY, OLD]);
    await resumeHere(page);
    const seenOf = (ids) => page.evaluate((list) => list.map((id) => KIT.s.seen.has(id + '#' + KitValidate.hashLine(KIT.byId.get(id).line)) ? 1 : 0).join(''), ids);
    const seenMap = await seenOf(['c33d-001', 'c33d-001-s1', 'c33d-001-s6', 'c33d-001-p1', 'c33d-001-s10', 'c33d-002', 'c33d-002-s3', 'c33h-002', 'c33h-002-s1', 'c33h-002a', 'c33h-002-s2', 'c33h-002-s4', 'c33h-002e']);
    await clickText(page, '既読SKIP');
    await page.waitForFunction(() => !KIT.s.skip_on, null, { timeout: 30000 }).catch(() => {});
    await waitCg();
    check('旧い既読の保存：追加行（s1〜）と文言を変えた c33d-001・c33d-002 は未読、既存の c33d-001-p1・c33h-002・c33h-002a・c33h-002e は既読。既読SKIP は最初の追加行 c33h-002-s1 で止まり、一枚絵は出ていない',
      seenMap === '0001000101001' && (await show(page)).lineId === 'c33h-002-s1' && (await cgId()) === '', seenMap + ' ' + (await show(page)).lineId);
    // すべて既読：既読SKIP と 次の選択肢まで で最後の打席の区間を通り過ぎても、止まった行に一枚絵が残らない
    await page.evaluate((key) => {
      const raw = JSON.parse(localStorage.getItem(key));
      raw.seen = [...KIT.byId.keys()].map((id) => id + '#' + KitValidate.hashLine(KIT.byId.get(id).line));
      raw.auto = { ...raw.auto, at: 'c33h-002c', flags: { ...raw.auto.flags, teireiPrep: false, teireiRecovery: false } };
      localStorage.setItem(key, JSON.stringify(raw));
    }, SAVE_KEY);
    await resumeHere(page);
    await clickText(page, '既読SKIP');
    await page.waitForFunction(() => !KIT.s.skip_on, null, { timeout: 30000 }).catch(() => {});
    const skipSaito = (await show(page)).lineId;
    check('すべて既読：既読SKIP で最後の打席の区間を通り過ぎ、止まった行（' + skipSaito + '）に一枚絵が残らない', !/^c33h-002(-s[2-4])?$/.test(skipSaito) && skipSaito !== 'c33h-002c' && (await cgId()) === '', skipSaito);
    await resumeAt('c33h-002c');
    await ncPress(page);
    const ncSaito = await ncState(page);
    check('すべて既読：次の選択肢まで で最後の打席の区間を通り過ぎ、止まった行（' + ncSaito.line + '）に一枚絵が残らず、表示はその行の指定どおり', !/^c33h-002/.test(ncSaito.line) && (await cgId()) === '' && ncSaito.shownOk, JSON.stringify({ line: ncSaito.line, shownOk: ncSaito.shownOk }));
    // 旧い既読：c30-001-p8 を足す前に national-opponents を読んだ保存。追加行だけが未読で、既読SKIP はそこで止まり一枚絵を出す
    await page.evaluate((key) => {
      const raw = JSON.parse(localStorage.getItem(key));
      const ids = [...KIT.byId.keys()];
      raw.seen = ids.filter((id) => id !== 'c30-001-p8').map((id) => id + '#' + KitValidate.hashLine(KIT.byId.get(id).line));
      raw.auto = { ...raw.auto, at: 'c30-001' };
      localStorage.setItem(key, JSON.stringify(raw));
    }, SAVE_KEY);
    await resumeHere(page);
    const seenP8 = await page.evaluate(() => KIT.s.seen.has('c30-001-p8#' + KitValidate.hashLine(KIT.byId.get('c30-001-p8').line)));
    await clickText(page, '既読SKIP');
    await page.waitForFunction(() => !KIT.s.skip_on, null, { timeout: 30000 }).catch(() => {});
    await waitCg();
    check('旧い既読の保存：追加行 c30-001-p8 は未読で、既読SKIP は c30-001-p8 で止まり、甲子園初戦の一枚絵を出す（日和の立ち絵は重ねない）', !seenP8 && (await show(page)).lineId === 'c30-001-p8' && (await cgId()) === 'c30-koshien-before-first-game' && (await portraitNow(page)).length === 0, (await show(page)).lineId);
    // すべて既読：既読SKIP と 次の選択肢まで で一枚絵の行を通り過ぎても、止まった行に一枚絵が残らない
    await page.evaluate((key) => {
      const raw = JSON.parse(localStorage.getItem(key));
      raw.seen = [...KIT.byId.keys()].map((id) => id + '#' + KitValidate.hashLine(KIT.byId.get(id).line));
      raw.auto = { ...raw.auto, at: 'c30-001-p6' };
      localStorage.setItem(key, JSON.stringify(raw));
    }, SAVE_KEY);
    await resumeHere(page);
    await clickText(page, '既読SKIP');
    await page.waitForFunction(() => !KIT.s.skip_on, null, { timeout: 30000 }).catch(() => {});
    const skipStop = (await show(page)).lineId;
    check('すべて既読：既読SKIP で c30-001-p8 を通り過ぎ、止まった行（' + skipStop + '）に一枚絵が残らない', skipStop !== 'c30-001-p8' && (await cgId()) === '', skipStop);
    await resumeAt('c03-040');
    await ncPress(page);
    const nc = await ncState(page);
    check('すべて既読：次の選択肢まで で c03-041 を通り過ぎ、止まった行（' + nc.line + '）に一枚絵が残らず、表示はその行の指定どおり', !['c03-040', 'c03-041'].includes(nc.line) && (await cgId()) === '' && nc.shownOk, JSON.stringify({ line: nc.line, shownOk: nc.shownOk }));
  }
  await ctx.close();
}

// 手動セーブと、途中の行でのリロード・つづきから。読込は、進めた後の別の行から戻す。
async function resumeAndManualSave(browser) {
  const ctx = await browser.newContext({ viewport: LANDSCAPE });
  const page = await openGame(ctx, { speedZero: true });
  section('途中の行でリロードし、つづきから（話者あり・背景あり）');
  await clickText(page, 'はじめから');
  for (let i = 0; i < 14; i++) await advance(page);
  const mid = await show(page);
  check('十五行目（c01-015）に来た（平野の話す行）', mid.lineId === 'c01-015' && mid.speaker === '平野', JSON.stringify(mid));
  await page.reload();
  await page.waitForFunction(() => window.KIT && window.KIT.s);
  check('リロード後、「つづきから」が押せる', !(await page.getByRole('button', { name: 'つづきから', exact: true }).isDisabled()));
  await clickText(page, 'つづきから');
  await page.waitForFunction(() => KIT.s.screen === 'play', null, { timeout: 5000 });
  const back = await show(page);
  check('つづきからで同じ行（c01-015）・話者（平野）・本文へ戻る', back.lineId === 'c01-015' && back.speaker === '平野' && back.prose === LINES[14].text && back.page === '15 / 23', JSON.stringify(back));
  check('背景も戻る（朝のフェンスの外）', back.bg.includes('hosho-field-fence-morning.webp'), back.bg);
  check('つづきから の通知が出る', (await page.textContent('.kit-toast')).includes('つづきから再開しました'));

  section('手動セーブ：別の行へ進んでから、読込で戻る');
  await clickText(page, 'セーブ');
  await page.getByRole('button', { name: '保存', exact: true }).first().click();
  await page.waitForFunction(() => KIT.s.slots[0] !== null);
  const slotText = await page.textContent('.kit-modal-body');
  check('一枠目に、最初の場面の案内（1年目・春の朝｜鳳翔グラウンド）の十五行目として保存される', slotText.includes('1年目・春の朝｜鳳翔グラウンド（15行目）'), slotText.slice(0, 80));
  await clickText(page, '閉じる');
  for (let i = 0; i < 3; i++) await advance(page);
  check('保存の後、十八行目（c01-018）まで進んだ', (await show(page)).lineId === 'c01-018');
  await clickText(page, 'タイトル');
  await page.waitForFunction(() => KIT.s.screen === 'title');
  await clickText(page, 'セーブ・読込');
  await page.getByRole('button', { name: '読込', exact: true }).first().click();
  await page.waitForFunction(() => KIT.s.screen === 'play', null, { timeout: 5000 });
  const loaded = await show(page);
  check('読込で十五行目（c01-015）へ戻り、話者・本文が一致する', loaded.lineId === 'c01-015' && loaded.speaker === '平野' && loaded.prose === LINES[14].text, JSON.stringify(loaded));
  await ctx.close();
}

// 同じオリジンにある、ほかの作品（想定）の保存を置いても、新作は読まず、書き換えない
async function separation(browser) {
  const ctx = await browser.newContext({ viewport: LANDSCAPE });
  section('保存の分離：同じ場所の別の保存を読まず、書き換えない');
  // 同じオリジンの空のページ（配信物には試験用のページを入れないので、試験の中で応答を作る）
  await ctx.route(BASE + '__blank.html', (route) => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: '<!doctype html><meta charset="utf-8"><title>blank</title>' }));
  const blank = await ctx.newPage();
  await blank.goto(BASE + '__blank.html');
  const OTHER_A = JSON.stringify({ v: 1, game: 'sample-a', dataVersion: '2026.10-1', synthetic: true, seen: ['zz-1#00000000'] });
  const OTHER_L = JSON.stringify({ synthetic: 'legacy-test', note: '合成データ（実際の保存ではない）' });
  await blank.evaluate(([a, l]) => { localStorage.setItem('kit:sample-a:v1', a); localStorage.setItem('legacy-test-v1', l); }, [OTHER_A, OTHER_L]);

  const page = await openGame(ctx, { speedZero: true });
  check('別の作品の保存があっても、新作の「つづきから」は押せない', await page.getByRole('button', { name: 'つづきから', exact: true }).isDisabled());
  await clickText(page, 'はじめから');
  await advance(page);
  await advance(page);
  check('三行目（c01-003）まで進んだ', (await show(page)).lineId === 'c01-003');
  await clickText(page, 'セーブ');
  await page.getByRole('button', { name: '保存', exact: true }).first().click();
  await page.waitForFunction(() => KIT.s.slots[0] !== null);
  await clickText(page, '閉じる');
  await clickText(page, 'タイトル');
  await page.reload();
  await page.waitForFunction(() => window.KIT && window.KIT.s);
  await clickText(page, 'つづきから');
  await page.waitForFunction(() => KIT.s.screen === 'play', null, { timeout: 5000 });
  check('新作は自分の保存（c01-003）だけを読む', (await show(page)).lineId === 'c01-003');

  const keys = await page.evaluate(() => Object.keys(localStorage).sort());
  // 新作の鍵は、本体と章の記録（docs/04-system.md「6.7」。はじめから で 1年目の春 を記録する）の二つ
  const expectKeys = ['kit:novelgame02-koshien:v1', 'kit:novelgame02-koshien:v1:chapters', 'kit:sample-a:v1', 'legacy-test-v1'].sort();
  check('保存の鍵は、新作の鍵（本体と章の記録）と、置いた二つの鍵だけ', JSON.stringify(keys) === JSON.stringify(expectKeys), keys.join(','));
  const valA = await page.evaluate(() => localStorage.getItem('kit:sample-a:v1'));
  const valL = await page.evaluate(() => localStorage.getItem('legacy-test-v1'));
  check('別の作品の保存（sample-a）は変わらない', valA === OTHER_A);
  check('旧作の想定の保存（legacy-test-v1）は変わらない', valL === OTHER_L);
  await ctx.close();
}

// 縦向き：案内が出て本文が止まり、横向きに戻すと同じ位置から続く
async function portraitGuide(browser) {
  const ctx = await browser.newContext({ viewport: LANDSCAPE });
  const page = await openGame(ctx, { speedZero: true });
  section('縦向き：案内を出して止まり、横向きに戻すと同じ位置から続く');
  await clickText(page, 'はじめから');
  await advance(page);
  await advance(page);
  const before = await show(page);
  await page.setViewportSize(PORTRAIT);
  await page.waitForFunction(() => KIT.s.rotated === true, null, { timeout: 5000 });
  check('縦向きで回転の案内が出る', await page.isVisible('.kit-rotate'));
  await snap(page, 'portrait-guide');
  await page.click('.kit-dialogue', { force: true }).catch(() => {});
  await page.keyboard.press('Space');
  await page.waitForTimeout(300);
  const held = await show(page);
  check('縦向きでは、クリックとキーのどちらでも本文が進まない', held.lineId === before.lineId && held.prose === before.prose, JSON.stringify(held));
  await page.setViewportSize(LANDSCAPE);
  await page.waitForFunction(() => KIT.s.rotated === false, null, { timeout: 5000 });
  check('横向きに戻ると案内が消える', await page.isHidden('.kit-rotate'));
  const back = await show(page);
  check('横向きに戻ると、同じ行（c01-003）・本文の位置が保たれる', back.lineId === 'c01-003' && back.prose === LINES[2].text && back.page === '3 / 23', JSON.stringify(back));
  await advance(page);
  check('横向きに戻ったら、また進める', (await show(page)).lineId === 'c01-004');
  await ctx.close();
}

// 小さめの横向き画面（667×375）でも、全行が見切れない
async function smallLandscape(browser) {
  const ctx = await browser.newContext({ viewport: SMALL_LANDSCAPE });
  const page = await openGame(ctx, { speedZero: true });
  section('小さめの横向き（667×375）：全行の見切れ');
  await clickText(page, 'はじめから');
  const details = [];
  for (let i = 0; i <= LAST; i++) {
    const f = await layout(page);
    if (!fits(f)) details.push(LINES[i].id + ' ' + JSON.stringify(f));
    if (i === 14) await snap(page, 'play-667x375-c01-015');
    if (i < LAST) await advance(page);
  }
  check('667×375 でも、二十三行すべてが見切れない', details.length === 0, details.slice(0, 3).join(' | '));
  await snap(page, 'play-667x375-last');
  await ctx.close();
}

// 場面名とページ数：明るい背景でも暗い背景でも読めること（札の中の文字色と、札の半透明の重なりで計算する）
const parseRgba = (s) => { const m = s.match(/rgba?\(([^)]+)\)/); const [r, g, b, a] = m[1].split(',').map((v) => Number(v)); return { r, g, b, a: a === undefined ? 1 : a }; };
const luminance = ({ r, g, b }) => {
  const [R, G, B] = [r, g, b].map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * R + 0.7152 * G + 0.0722 * B;
};
const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
// 札の下の背景を、最も暗い黒と最も明るい白と仮定したとき、どちらでも 4.5 以上あるか
const worstContrast = (text, chip) => Math.min(...[{ r: 0, g: 0, b: 0 }, { r: 255, g: 255, b: 255 }].map((under) => {
  const blended = {
    r: chip.a * chip.r + (1 - chip.a) * under.r,
    g: chip.a * chip.g + (1 - chip.a) * under.g,
    b: chip.a * chip.b + (1 - chip.a) * under.b,
  };
  return contrast(text, blended);
}));
async function legibility(browser) {
  section('場面名とページ数：明るい背景でも読める（844×390 と 1280×720）');
  for (const viewport of [LANDSCAPE, DESKTOP]) {
    const ctx = await browser.newContext({ viewport });
    const page = await openGame(ctx);
    await clickText(page, 'はじめから');
    const label = viewport.width + '×' + viewport.height;
    const styles = await page.evaluate(() => ['.kit-scene', '.kit-page'].map((sel) => {
      const el = document.querySelector(sel);
      const cs = getComputedStyle(el);
      return { sel, color: cs.color, bg: cs.backgroundColor, box: el.getBoundingClientRect().toJSON(), inside: el.getBoundingClientRect().bottom <= innerHeight && el.getBoundingClientRect().right <= innerWidth };
    }));
    for (const s of styles) {
      const ratio = worstContrast(parseRgba(s.color), parseRgba(s.bg));
      check(label + '：' + s.sel + ' の文字は、明暗どちらの背景でも 4.5:1 以上', ratio >= 4.5, ratio.toFixed(2));
      check(label + '：' + s.sel + ' は画面の内側にある', s.inside);
    }
    await snap(page, 'legibility-' + label);
    await ctx.close();
  }
}

// 公開先の形：/adv02/ の下だけで配信される（ルート直下は 404）
async function mountCheck(origin) {
  section('公開先の形：/adv02/ の下でだけ配信される');
  const rootIndex = await fetch(origin + '/index.html');
  check('ルート直下の index.html は配信されない（404）', rootIndex.status === 404, String(rootIndex.status));
  const rootGame = await fetch(origin + '/game.js');
  check('ルート直下の game.js は配信されない（404）', rootGame.status === 404, String(rootGame.status));
  for (const p of ['index.html', 'game.js', 'kit/releases/0.1.0/kit.js', 'kit/releases/0.1.0/kit.css', 'game-title.js', 'assets/title/title-screen.webp']) {
    const res = await fetch(BASE + p);
    await res.arrayBuffer();
    check('/adv02/ の下で ' + p + ' が 200', res.status === 200, String(res.status));
  }
  for (const p of ['tests/lib/serve.js', 'package.json', 'docs/04-system.md', 'CLAUDE.md', 'kit/README.md', 'assets/portraits/portraits-list.csv']) {
    const res = await fetch(BASE + p);
    await res.arrayBuffer();
    check('/adv02/ の下で開発用の ' + p + ' は配信されない（404）', res.status === 404, String(res.status));
  }
  const missingBg = [];
  for (const file of Object.values(G.assets.backgrounds)) {
    const res = await fetch(BASE + file);
    await res.arrayBuffer();
    const type = res.headers.get('content-type') || '';
    if (res.status !== 200 || !type.startsWith(file.endsWith('.webp') ? 'image/webp' : 'image/png')) missingBg.push(file + ' ' + res.status + ' ' + type);
  }
  check('/adv02/ の下で、登録した背景32枚と挿絵2枚がすべて 200（image/webp）', missingBg.length === 0, missingBg.join(' | '));
}

// 人物の一貫性の調整：青岳戦・決勝の3経路（事前準備／当日の確認／どちらもしない）を実際に選んで進め、
// 足した行が選んだ経路でだけ出ること、本文が画面に収まること、得点と勝敗、足した行の途中から「つづきから」で戻ることを確かめる。
async function consistencyRoutes(browser, viewport) {
  const ctx = await browser.newContext({ viewport });
  const page = await openGame(ctx, { speedZero: true });
  await clickText(page, 'はじめから');
  section('人物の一貫性：青岳戦・決勝の3経路（' + viewport.width + '×' + viewport.height + '）');
  const games = [
    { name: '青岳戦', from: G.scenes['aotake-quarterfinal'].lines[0].id, end: 'aotake-no-tomorrow', win: 'teirei-final',
      lossOnly: ['c32h-002', 'c32h-003', 'c32h-004', 'c32h-005', 'c32h-006'], winOnly: ['c32i-002a', 'c32i-002b', 'c32i-004'],
      resume: { loss: 'c32h-004', win: 'c32i-002b' }, score: { loss: ['c32l-002', '2対3'], win: ['c32k-004', '3対2'] } },
    { name: '決勝', from: G.scenes['teirei-final'].lines[0].id, end: 'teirei-champion-shinjo', win: 'last-out',
      lossOnly: ['c33k-001m', 'c33k-001n', 'c33k-001o', 'c33k-001q'], winOnly: ['c33i-003a'],
      resume: { loss: 'c33k-001n', win: 'c33i-003a' }, score: { loss: ['c33k-004', '4対5'], win: ['c33h-001a', '4対3'] } },
  ];
  for (const g of games) {
    for (const [label, picks] of [['事前準備', [0]], ['当日の確認', [1, 0]], ['どちらもしない', [1, 1]]]) {
      await page.evaluate(([key, at]) => {
        const raw = JSON.parse(localStorage.getItem(key));
        raw.auto.at = at;
        for (const k of Object.keys(raw.auto.flags)) raw.auto.flags[k] = false;
        localStorage.setItem(key, JSON.stringify(raw));
      }, [SAVE_KEY, g.from]);
      await resumeHere(page);
      const seen = [];
      const issues = [];
      const queue = [...picks];
      let resumed = false;
      for (let i = 0; i < 300; i++) {
        const st = await show(page);
        if (st.scene === g.end || st.scene === g.win) break;
        if (st.choices) { await page.locator('.kit-choice').nth(queue.shift()).click(); continue; }
        seen.push(st.lineId);
        if (!fits(await layout(page))) issues.push(st.lineId);
        const loss = label === 'どちらもしない';
        if (!resumed && st.lineId === g.resume[loss ? 'loss' : 'win']) {
          await resumeHere(page);
          const back = await show(page);
          check(g.name + '・' + label + '：' + st.lineId + ' の途中でリロードし、つづきからで同じ行に戻る', back.lineId === st.lineId && back.prose === st.prose);
          resumed = true;
        }
        await advance(page);
      }
      const loss = label === 'どちらもしない';
      const final = (await show(page)).scene;
      const [scoreId, score] = g.score[loss ? 'loss' : 'win'];
      check(g.name + '・' + label + '：' + (loss ? '敗れて' : '勝って') + final + ' へ進み、得点は ' + score,
        final === (loss ? g.end : g.win) && seen.includes(scoreId) && G.scenes[[...Object.keys(G.scenes)].find(k => G.scenes[k].lines.some(l => l.id === scoreId))].lines.find(l => l.id === scoreId).text.includes(score), final);
      check(g.name + '・' + label + '：足した行は' + (loss ? '敗退側' : '勝利側') + 'だけに出る',
        (loss ? g.lossOnly : g.winOnly).every(id => seen.includes(id)) && (loss ? g.winOnly : g.lossOnly).every(id => !seen.includes(id)) && resumed);
      check(g.name + '・' + label + '：本文と操作が画面内に収まる', issues.length === 0, issues.slice(0, 4).join(' '));
    }
  }
  await ctx.close();
}

// ----- 本文枠の固定と選択肢（docs/04-system.md） -----
// 全行を表示して、本文枠・本文の読み始め・場面名・操作ボタンの位置と大きさが、同じ画面サイズで一つに決まることを確かめる。
const frameRects = (page) => page.evaluate(() => {
  const R = (s) => { const e = document.querySelector(s); const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map((v) => Math.round(v)).join(','); };
  const prose = document.querySelector('.kit-prose').getBoundingClientRect();
  const sceneR = document.querySelector('.kit-scene').getBoundingClientRect();
  const pg = document.querySelector('.kit-page').getBoundingClientRect();
  return { frame: R('.kit-dialogue'), bar: R('.kit-bar'), page: Math.round(pg.left) + ',' + Math.round(pg.top), sceneTop: Math.round(sceneR.top) + ',' + Math.round(sceneR.left) + ',' + Math.round(sceneR.height),
    prose: Math.round(prose.top) + ',' + Math.round(prose.left) };
});
async function frameAndChoices(browser, viewport) {
  const ctx = await browser.newContext({ viewport });
  const page = await openGame(ctx, { speedZero: true });
  await clickText(page, 'はじめから');
  const size = viewport.width + '×' + viewport.height;
  section('本文枠の固定（' + size + '）');
  // 全行：表示を完了した状態で測る（文章量・話者の有無・背景・一枚絵によらない）
  const all = await page.evaluate(() => {
    const d = document.querySelector('.kit-dialogue'), pr = document.querySelector('.kit-prose');
    const sets = { frame: new Set(), prose: new Set(), bar: new Set(), scene: new Set() };
    const overflow = [];
    let cg = 0, spk = 0, nospk = 0;
    for (const sc of Object.values(KIT_GAME.scenes)) for (const l of sc.lines) {
      KIT.goLine(l.id, { jump: true });
      KIT.complete(KIT.currentLine(), l.text);
      const r = d.getBoundingClientRect(), p = pr.getBoundingClientRect(), b = document.querySelector('.kit-bar').getBoundingClientRect(), s = document.querySelector('.kit-scene').getBoundingClientRect();
      sets.frame.add([r.left, r.top, r.width, r.height].map(Math.round).join(','));
      sets.prose.add([p.top, p.left].map(Math.round).join(','));
      sets.bar.add([b.left, b.top, b.width, b.height].map(Math.round).join(','));
      sets.scene.add([s.left, s.top, s.height].map(Math.round).join(','));
      const padB = parseFloat(getComputedStyle(d).paddingBottom);
      if (d.scrollHeight > d.clientHeight + 1 || p.bottom > r.bottom - padB + 1 || p.right > r.right + 1) overflow.push(l.id);
      if (KIT.s.cg) cg++; if (l.speaker) spk++; else nospk++;
    }
    return { frame: [...sets.frame], prose: [...sets.prose], bar: [...sets.bar], scene: [...sets.scene], overflow, cg, spk, nospk,
      vh: innerHeight, frameBottom: d.getBoundingClientRect().bottom, barTop: document.querySelector('.kit-bar').getBoundingClientRect().top,
      // 本文枠と操作の列が重ならない（高さのある表示領域では列が本文枠の下、高さの小さい表示領域では本文枠の上の行）
      barClear: (() => { const a = d.getBoundingClientRect(), b = document.querySelector('.kit-bar').getBoundingClientRect(); return !(a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5); })() };
  });
  check('全行（台詞 ' + all.spk + '・地の文 ' + all.nospk + '・一枚絵の表示中 ' + all.cg + '）で本文枠の位置・幅・高さが一つに決まる', all.frame.length === 1, all.frame.join(' | '));
  check('全行で本文の読み始めの位置が同じ（話者名の有無・文章量で動かない）', all.prose.length === 1, all.prose.join(' | '));
  check('全行で場面名の札とページ表示・操作ボタンの列が動かない', all.bar.length === 1 && all.scene.length === 1, all.bar.join(' | ') + ' / ' + all.scene.join(' | '));
  check('全行の本文が本文枠に収まる（切れない・はみ出さない）', all.overflow.length === 0, all.overflow.slice(0, 8).join(' '));
  check('本文枠は操作ボタンの列と重ならない', all.barClear, all.frameBottom + ' / ' + all.barTop);
  const base = await frameRects(page);

  section('選択肢（' + size + '）：本文枠を押し上げず、その上に独立して出る');
  const choiceScenes = await page.evaluate(() => Object.entries(KIT_GAME.scenes).filter(([, s]) => s.choices && s.choices.length).map(([k, s]) => [k, s.lines.at(-1).id, s.choices.map((c) => c.text)]));
  const issues = [];
  for (const [key, last] of choiceScenes) {
    await page.evaluate((id) => { KIT.goLine(id, { jump: true }); KIT.complete(KIT.currentLine(), KIT.currentLine().text); KIT.next(); }, last);
    const m = await page.evaluate(() => {
      const c = document.querySelector('.kit-choices').getBoundingClientRect();
      const s = document.querySelector('.kit-scene').getBoundingClientRect();
      const btns = [...document.querySelectorAll('.kit-choice')].map((b) => { const r = b.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, fits: b.scrollWidth <= b.clientWidth + 1 && b.scrollHeight <= b.clientHeight + 1 }; });
      return { visible: KIT.s.choicesVisible, top: c.top, bottom: c.bottom, sceneTop: s.top, btns, vw: innerWidth, prose: document.querySelector('.kit-prose').textContent, text: KIT.currentLine().text };
    });
    const now = await frameRects(page);
    const ok = m.visible && JSON.stringify(now) === JSON.stringify(base) && m.top >= 0 && m.bottom <= m.sceneTop - 8 &&
      m.btns.length === 2 && m.btns.every((b) => b.fits && b.left >= 0 && b.right <= m.vw && b.top >= 0 && b.bottom <= m.sceneTop - 8) && m.prose === m.text;
    if (!ok) issues.push(key + ' ' + JSON.stringify(m).slice(0, 160));
  }
  check('作品の選択肢 ' + choiceScenes.length + ' か所すべてで、本文枠・場面名・ページ表示・操作ボタンが通常時の位置のまま', issues.length === 0, issues.slice(0, 3).join(' | '));
  check('選択肢は場面名の札の上に間隔（8px 以上）を空けて出て、画面内に収まり、最後の本文は本文枠に残る', issues.length === 0);
  // 選択肢を押した操作が、次の本文の送りを兼ねない
  const [ckey, clast] = choiceScenes[0];
  await page.evaluate((id) => { KIT.goLine(id, { jump: true }); KIT.complete(KIT.currentLine(), KIT.currentLine().text); KIT.next(); }, clast);
  await page.waitForTimeout(50);
  const target = await page.evaluate((k) => KIT_GAME.scenes[k].choices[0].to, ckey);
  const firstId = await page.evaluate((t) => KIT_GAME.scenes[t].lines[0].id, target);
  await page.locator('.kit-choice').first().click();
  await page.waitForTimeout(300);
  const after = await show(page);
  check('選択肢を押すと、選んだ先の最初の行（' + firstId + '）で止まり、その次の行へは進まない', after.lineId === firstId && !after.choices, after.lineId);
  check('選択肢を閉じた後も、本文枠は同じ位置と大きさ', JSON.stringify(await frameRects(page)) === JSON.stringify(base));
  await snap(page, 'frame-' + viewport.width);
  await ctx.close();
}

// ----- 画像の切り替え（docs/04-system.md、game-stage.js） -----
// 毎フレーム（requestAnimationFrame）、表示中の背景・一枚絵・立ち絵を記録し、
// 「背景が空」「読み込みの終わっていない画像を表示」「一枚絵の区間なのに立ち絵が出る」フレームがないことを確かめる。
async function installRecorder(page) {
  await page.evaluate(() => {
    const rec = window.__rec = { frames: 0, bad: [], applied: [] };
    const st = window.KIT_STAGE;
    const loaded = (img) => img.complete && img.naturalWidth > 0;
    const tick = () => {
      if (window.KIT && KIT.s.screen === 'play') {
        rec.frames++;
        const bg = document.querySelector('.kit-bg').style.backgroundImage;
        const m = /url\("?([^"]+)"?\)/.exec(bg);
        const bgFile = m ? m[1] : '';
        const cg = document.querySelector('.kit-cg');
        const ports = [...document.querySelectorAll('.kit-portrait img')];
        const problems = [];
        if (!bgFile) problems.push('背景が空');
        else if (!st.isReady(bgFile)) problems.push('未読込の背景 ' + bgFile);
        if (!cg.hidden && !(cg.getAttribute('src') && loaded(cg))) problems.push('未読込の一枚絵');
        for (const p of ports) if (!loaded(p)) problems.push('未読込の立ち絵 ' + p.getAttribute('src'));
        if (!cg.hidden && ports.length) problems.push('一枚絵の上に立ち絵');
        if (problems.length && rec.bad.length < 20) rec.bad.push(KIT.s.lineId + ': ' + problems.join(' / '));
        const shown = (bgFile.split('/').pop() || '') + '|' + (cg.hidden ? '' : cg.getAttribute('src').split('/').pop()) + '|' + ports.map((p) => p.getAttribute('src').split('/').pop()).join('+');
        if (rec.applied.at(-1) !== shown) rec.applied.push(shown);
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}
// 期待する表示（行の演出の状態から求める）
const expectedShown = (page, lineId) => page.evaluate((id) => {
  const st = KitValidate.stateAt(KIT_GAME, id);
  const a = KIT_GAME.assets;
  const f = (u) => (u || '').split('/').pop();
  const ports = ['left', 'right'].map((s) => st.portraits[s]).filter(Boolean).map((p) => f(a.portraits[p.char][p.expr]));
  return f(a.backgrounds[st.bg]) + '|' + (st.cg ? f(a.cgs[st.cg].src) : '') + '|' + (st.cg ? '' : ports.join('+'));
}, lineId);
const prevLine = (page, id) => page.evaluate((id) => { const all = Object.values(KIT_GAME.scenes).flatMap((s) => s.lines.map((l) => l.id)); return all[all.indexOf(id) - 1]; }, id);

// 応答を遅らせた要求を通す。遅らせている間に、ページの再読み込み・文脈の終了で要求が取り消されたときだけ何もしない（通す相手がない）。
// それ以外の失敗は実行中のエラーとして数える
const continueRoute = (route) => route.continue().catch((e) => {
  if (!/already handled|has been closed|Target closed|Request context disposed/i.test(String(e && e.message))) ERRORS.push('route.continue: ' + String(e && e.message).split('\n')[0]);
});

async function stageSwitching(browser, viewport) {
  const size = viewport.width + '×' + viewport.height;
  section('画像の切り替え（' + size + '・キャッシュなし・画像の応答を遅らせる）');
  const ctx = await browser.newContext({ viewport });
  // 画像の応答を 700ms 遅らせる（キャッシュのない新しい文脈）
  let delay = 700;
  await ctx.route(/\/assets\/(backgrounds|portraits|cg)\//, async (route) => { await new Promise((r) => setTimeout(r, delay)); await continueRoute(route); });
  const page = await openGame(ctx, { speedZero: true });
  await clickText(page, 'はじめから');
  await settled(page);
  await installRecorder(page);
  const goTo = async (id) => {
    await page.evaluate(([key, at]) => { const raw = JSON.parse(localStorage.getItem(key)); raw.auto.at = at; localStorage.setItem(key, JSON.stringify(raw)); }, [SAVE_KEY, id]);
    await resumeHere(page);
    await installRecorder(page);
  };
  // [切り替えの行, 内容]
  const cases = [
    ['c02-001', '通常の背景の変更（朝のフェンス → 教室）'],
    ['c01-009', '通常画面 → 一枚絵（平野の朝練見学）'],
    ['c01-012', '一枚絵 → 通常画面'],
    ['cbus-003a', '通常画面 → 一枚絵（大山の白無垢）'],
    ['cbus-004', '一枚絵 → 通常画面（バスの車内）'],
    ['c15-008', '回想へ入る（試合中のベンチ → 廊下）'],
    ['c15-014', '回想から出る（廊下 → 試合中のベンチ）'],
  ];
  let pendingCases = 0;
  for (const [id, what] of cases) {
    const before = await prevLine(page, id);
    await goTo(before);
    const shownBefore = await expectedShown(page, before);
    await page.evaluate(() => { window.__rec.bad = []; window.__rec.applied = []; });
    await advance(page);
    const immediate = await page.evaluate(() => ({ line: KIT.s.lineId, pending: !!KIT_STAGE.pending }));
    const firstShown = await page.evaluate(() => window.__rec.applied[0] || null);
    await settled(page);
    await page.waitForTimeout(120);
    const rec = await page.evaluate(() => window.__rec);
    const want = await expectedShown(page, id);
    const last = rec.applied.at(-1);
    check(what + '：' + id + ' へ進むと本文はすぐ進み、画像は読み込みが終わるまで前の画面を残す',
      immediate.line === id && (immediate.pending ? (firstShown === null || firstShown === shownBefore) : true), JSON.stringify(immediate) + ' ' + firstShown + ' / ' + shownBefore);
    if (immediate.pending) pendingCases++;
    check(what + '：準備ができたら次の画面へ直接切り替わる（途中の黒・空白・未読込の画像・人物の誤表示なし）',
      rec.bad.length === 0 && last === want && rec.applied.every((s) => s === shownBefore || s === want), rec.bad.slice(0, 3).join(' | ') + ' ' + JSON.stringify(rec.applied));
  }

  check('上の切り替えのうち、読み込みを待った（遅延のかかった）ものが 5 件以上ある', pendingCases >= 5, String(pendingCases));
  section('画像の切り替え（' + size + '）：高速送り・既読SKIP・古い画像の後出し');
  // 古い画像の後出し：遅い画像の行へ進んだ直後に、別の行へ移る
  delay = 1500;
  await goTo('c02-005');
  await page.evaluate(() => { window.__rec.bad = []; window.__rec.applied = []; });
  await advance(page); // c02-006（放課後のグラウンド：まだ読み込まれていない）
  await page.evaluate(() => KIT.goLine('c01-005', { jump: true })); // すでに読み込んだ朝のフェンスへ戻る
  await page.waitForTimeout(2000);
  let rec = await page.evaluate(() => window.__rec);
  const wantBack = await expectedShown(page, 'c01-005');
  check('遅い画像の読み込み中に別の行へ移ると、後から読み込みが終わっても古い切り替えは表示しない',
    rec.applied.at(-1) === wantBack && rec.applied.every((s) => !s.startsWith('hosho-field-afternoon')) && rec.bad.length === 0, JSON.stringify(rec.applied) + ' ' + rec.bad.join(' | '));
  // 高速送り：画像の応答時間をばらつかせ、背景が何度も変わる区間を速く送る
  delay = 0;
  await ctx.unroute(/\/assets\/(backgrounds|portraits|cg)\//);
  await ctx.route(/\/assets\/(backgrounds|portraits|cg)\//, async (route) => { await new Promise((r) => setTimeout(r, 50 + Math.floor(Math.random() * 500))); await continueRoute(route); });
  const runOrder = async (label) => {
    rec = await page.evaluate(() => window.__rec);
    const order = await page.evaluate(() => Object.values(KIT_GAME.scenes).flatMap((s) => s.lines.map((l) => l.id)));
    const finalLine = (await show(page)).lineId;
    await page.waitForTimeout(150);
    rec = await page.evaluate(() => window.__rec);
    const want = await expectedShown(page, finalLine);
    // 表示した状態が、行の並びで後戻りしない（後から古い画像が出ない）
    const firstLineOf = await page.evaluate((shownList) => {
      const a = KIT_GAME.assets, f = (u) => (u || '').split('/').pop();
      const ids = Object.values(KIT_GAME.scenes).flatMap((s) => s.lines.map((l) => l.id));
      const key = (id) => { const st = KitValidate.stateAt(KIT_GAME, id); const ports = ['left', 'right'].map((s) => st.portraits[s]).filter(Boolean).map((p) => f(a.portraits[p.char][p.expr]));
        return f(a.backgrounds[st.bg]) + '|' + (st.cg ? f(a.cgs[st.cg].src) : '') + '|' + (st.cg ? '' : ports.join('+')); };
      const idx = {}; ids.forEach((id, i) => { const k = key(id); (idx[k] = idx[k] || []).push(i); });
      return shownList.map((s) => idx[s] || []);
    }, rec.applied);
    let pos = -1, back = false;
    for (const list of firstLineOf) { const nxt = list.find((i) => i >= pos); if (nxt === undefined) { back = true; break; } pos = nxt; }
    check(label + '：最後の行（' + finalLine + '）の画像で止まり、途中で古い画像へ戻らず、未読込の画像や空の背景を出さない',
      rec.applied.at(-1) === want && !back && rec.bad.length === 0, JSON.stringify(rec.applied.slice(-4)) + ' ' + rec.bad.slice(0, 3).join(' | '));
    void order;
  };
  await goTo('c01-020');
  await page.evaluate(() => { window.__rec.bad = []; window.__rec.applied = []; });
  // 途中で選択待ちになると本文枠は押せない表示（aria-disabled）になるが、連打する利用者と同じく押し続ける（進みすぎないことを確かめる）
  for (let i = 0; i < 40; i++) await page.click('.kit-dialogue', { delay: 0, force: true });
  await settled(page);
  await runOrder('高速送り（40回）');
  // 既読SKIP：今読んだ区間をもう一度、既読SKIP で送る
  await goTo('c01-020');
  await page.evaluate(() => { window.__rec.bad = []; window.__rec.applied = []; });
  await clickText(page, '既読SKIP');
  await page.waitForFunction(() => !KIT.s.skip_on, null, { timeout: 30000 }).catch(() => {});
  if (await page.evaluate(() => KIT.s.skip_on)) await clickText(page, '既読SKIP');
  await settled(page);
  await runOrder('既読SKIP');
  await ctx.close();

  // 最初の画像を読み込み中に送る（つづきからの直後で、まだ画面に背景がない）：その行の背景が読み込めた時点で背景を先に出す。
  // 送るたびに前の切り替えが捨てられ、背景の読み込みが済んでいても立ち絵を待って何行も黒（下地）のままになる不具合の再発防止（1年目・春 c07-028〜c07-031）。
  // キャッシュのない新しい文脈で、背景は 300ms、立ち絵は 2500ms で返す（立ち絵がそろう前に、背景が出ることを確かめる）
  section('画像の切り替え（' + size + '）：つづきからの直後、最初の画像の読み込み中に送る');
  const ctx3 = await browser.newContext({ viewport });
  await ctx3.route(/\/assets\/(backgrounds|portraits|cg)\//, async (route) => { await new Promise((r) => setTimeout(r, /\/backgrounds\//.test(route.request().url()) ? 300 : 2500)); await continueRoute(route); });
  const page3 = await openGame(ctx3, { speedZero: true });
  await clickText(page3, 'はじめから');
  await page3.evaluate((key) => { const raw = JSON.parse(localStorage.getItem(key)); raw.auto.at = 'c07-028'; localStorage.setItem(key, JSON.stringify(raw)); }, SAVE_KEY);
  const ctx4 = await browser.newContext({ viewport, storageState: await ctx3.storageState() }); // 保存だけを引き継ぎ、画像のキャッシュのない文脈で開き直す
  await ctx3.close();
  await ctx4.route(/\/assets\/(backgrounds|portraits|cg)\//, async (route) => { await new Promise((r) => setTimeout(r, /\/backgrounds\//.test(route.request().url()) ? 300 : 2500)); await continueRoute(route); });
  const page4 = await openGame(ctx4, { speedZero: true });
  await installRecorder(page4);
  await clickText(page4, 'つづきから');
  await page4.waitForFunction(() => KIT.s.screen === 'play');
  for (let i = 0; i < 3; i++) await page4.click('.kit-dialogue'); // 読み込みを待たずに c07-031 まで送る
  await page4.waitForTimeout(1000);
  const early = await page4.evaluate(() => ({ line: KIT.s.lineId, pending: !!KIT_STAGE.pending, bg: document.querySelector('.kit-bg').style.backgroundImage, ports: document.querySelectorAll('.kit-portrait img').length }));
  await settled(page4);
  await page4.waitForTimeout(150);
  const rec4 = await page4.evaluate(() => window.__rec);
  const wantResume = await expectedShown(page4, 'c07-031');
  check('つづきからの直後、最初の画像の読み込み中に送っても、その行の背景が読み込めた時点で背景を出す（立ち絵を待って黒のままにしない）',
    early.line === 'c07-031' && early.pending && early.bg.includes('hosho-field-afternoon') && early.ports === 0, JSON.stringify(early));
  check('背景を先に出したあとも、立ち絵がそろった時点でその行の画面へ切り替わり、別の行の背景・人物は出さない',
    rec4.applied.at(-1) === wantResume && rec4.applied.every((s) => s === '||' || s === 'hosho-field-afternoon.webp||' || s === wantResume), JSON.stringify(rec4.applied));
  await ctx4.close();

  section('画像の切り替え（' + size + '）：読み込みに失敗した画像');
  const ctx2 = await browser.newContext({ viewport });
  const failing = 'hosho-classroom';
  await ctx2.route(new RegExp('/assets/backgrounds/' + failing), (route) => route.abort());
  const page2 = await ctx2.newPage();
  const warns = [];
  page2.on('console', (m) => { if (m.type() === 'warning') warns.push(m.text()); });
  page2.on('pageerror', (e) => ERRORS.push('pageerror: ' + e.message));
  await page2.goto(BASE + 'index.html');
  await page2.waitForFunction(() => window.KIT && window.KIT.s);
  await clickText(page2, 'はじめから');
  await page2.evaluate(() => { KIT.s.speed = 0; KIT.goLine('c01-023', { jump: true }); });
  await settled(page2);
  await installRecorder(page2);
  await page2.evaluate(() => { window.__rec.bad = []; window.__rec.applied = []; });
  await page2.click('.kit-dialogue');
  await page2.waitForFunction(() => KIT.s.lineId === 'c02-001');
  await settled(page2);
  await page2.waitForTimeout(200);
  const r2 = await page2.evaluate(() => ({ line: KIT.s.lineId, bg: document.querySelector('.kit-bg').style.backgroundImage, errors: KIT_STAGE.errors.slice(), rec: window.__rec }));
  check('背景の読み込みに失敗しても、本文は進み、前の背景を残す（黒や空白にしない）', r2.line === 'c02-001' && r2.bg.includes('hosho-field-fence-morning') && r2.rec.bad.length === 0, JSON.stringify(r2).slice(0, 200));
  check('失敗した画像を記録する（window.KIT_STAGE.errors と console の警告）', r2.errors.some((u) => u.includes(failing)) && warns.some((w) => w.includes('画像の読み込みに失敗') && w.includes(failing)), JSON.stringify(r2.errors) + ' ' + warns.join(' | '));
  for (let i = 0; i < 6; i++) await page2.click('.kit-dialogue');
  await settled(page2);
  check('失敗のあとも進行できる（進行不能にならない）', (await page2.evaluate(() => KIT.s.lineId)) !== 'c02-001');
  await ctx2.close();
}

// 校正・校閲：分割した c24-013 を実際に送り、順序・選択肢への接続・途中からの再開・既読SKIP を確かめる。
async function splitLinesInPlay(browser, viewport) {
  const ctx = await browser.newContext({ viewport });
  const page = await openGame(ctx, { speedZero: true });
  await clickText(page, 'はじめから');
  const size = viewport.width + '×' + viewport.height;
  section('分割した表示単位（' + size + '）：c24-013');
  const units = await page.evaluate(() => KIT_GAME.scenes['tsuyoshi-sighting'].lines.slice(-3).map((l) => ({ id: l.id, text: l.text })));
  await page.evaluate(([key, at]) => { const raw = JSON.parse(localStorage.getItem(key)); raw.auto.at = at; localStorage.setItem(key, JSON.stringify(raw)); }, [SAVE_KEY, 'c24-012']);
  await resumeHere(page);
  const base = await frameRects(page);
  const seen = [];
  let early = false;
  for (const u of units) {
    await advance(page);
    const st = await show(page);
    seen.push(st.lineId);
    if (st.choices) early = true;
    if (st.prose !== u.text || !fits(await layout(page))) seen.push('×' + u.id);
    if (JSON.stringify(await frameRects(page)) !== JSON.stringify(base)) seen.push('枠が動いた');
    await snap(page, 'split-' + u.id + '-' + viewport.width);
  }
  check('c24-012 から送ると、c24-013 → c24-013-2 → c24-013-3 の順に、改行どおりの本文が枠に収まって出る（本文枠は動かない）', seen.join() === units.map((u) => u.id).join(), seen.join());
  check('分割の途中では選択肢を出さない', !early);
  await advance(page);
  const ch = await show(page);
  check('c24-013-3 を読んだ後に、選択肢が出る', ch.choices && ch.lineId === 'c24-013-3' && ch.prose === units[2].text);
  check('選択肢の表示中も本文枠は動かない', JSON.stringify(await frameRects(page)) === JSON.stringify(base));
  // 足した行の途中から再開
  await page.evaluate(([key, at]) => { const raw = JSON.parse(localStorage.getItem(key)); raw.auto.at = at; localStorage.setItem(key, JSON.stringify(raw)); }, [SAVE_KEY, 'c24-013-2']);
  await resumeHere(page);
  const back = await show(page);
  check('足した行（c24-013-2）の保存から、つづきからで同じ本文に戻る', back.lineId === 'c24-013-2' && back.prose === units[1].text && back.bg.includes('station-plaza-autumn'));
  // 既読SKIP：一度読んだ区間は、分割した行も含めて選択肢まで送られる
  await page.evaluate(([key, at]) => { const raw = JSON.parse(localStorage.getItem(key)); raw.auto.at = at; localStorage.setItem(key, JSON.stringify(raw)); }, [SAVE_KEY, 'c24-012']);
  await resumeHere(page);
  await clickText(page, '既読SKIP');
  await page.waitForFunction(() => KIT.s.choicesVisible || !KIT.s.skip_on, null, { timeout: 20000 }).catch(() => {});
  const sk = await show(page);
  check('既読SKIP は読んだ行（改行を入れた行・分割した行）を送り、選択肢で止まる', sk.choices && sk.lineId === 'c24-013-3', JSON.stringify(sk).slice(0, 160));
  await ctx.close();
}

// 時間経過・関係性の補強：追加した区間を実際に送り、本文枠・演出（背景・立ち絵・一枚絵）・途中からの再開・既読SKIP を確かめる。
const shownNow = (page) => settled(page).then(() => page.evaluate(() => {
  const m = /url\("?([^"]+)"?\)/.exec(document.querySelector('.kit-bg').style.backgroundImage);
  const cg = document.querySelector('.kit-cg');
  const ports = [...document.querySelectorAll('.kit-portrait img')];
  return (m ? m[1].split('/').pop() : '') + '|' + (cg.hidden ? '' : cg.getAttribute('src').split('/').pop()) + '|' + ports.map((x) => x.getAttribute('src').split('/').pop()).join('+');
}));
async function addedSectionsInPlay(browser, viewport) {
  const ctx = await browser.newContext({ viewport });
  const page = await openGame(ctx, { speedZero: true });
  await clickText(page, 'はじめから');
  const size = viewport.width + '×' + viewport.height;
  section('追加した区間（' + size + '）：送り・演出・再開・既読SKIP');
  const goTo = async (id) => {
    await page.evaluate(([key, at]) => { const raw = JSON.parse(localStorage.getItem(key)); raw.auto.at = at; localStorage.setItem(key, JSON.stringify(raw)); }, [SAVE_KEY, id]);
    await resumeHere(page);
  };
  // [開始の行, 最後の行, 途中で再開する行, 名前]
  const spans = [
    ['c02e-003', 'c02e-010', 'c02e-003-p9', '5-2 給水の同級生（三浦・岡田）'],
    ['c03-007', 'c03-009', 'c03-007-p2', '5-3 先輩から三浦への修正'],
    ['c03-021', 'c03-022', 'c03-021-p2', '5-3 三浦の「次1つ」'],
    ['c03-040', 'c03-043', 'c03-042-p3', '5-3 大山の投球（先輩捕手）'],
    ['c14-002', 'c14-003', 'c14-002-p9', '5-14 北陵戦前の相手情報'],
    ['c04-019', 'c04-022', 'c04-019-p1', '5-4 中田の紹介'],
    ['c08b-001', 'c08b-002', 'c08b-001-p1', '幕間 日和の紹介'],
    ['c09d-002', 'c09d-004', 'c09d-002-p1', '5-9 佐々木の紹介（飲み物）'],
    ['c09t-004', 'c09t-005', 'c09t-004-p1', '5-9 佐々木の紹介（用具）'],
    ['c14-011-p2', 'c14-013', 'c14-011-p8', '5-14 北陵戦5回裏の先輩の打席'],
    ['cwinter-020', 'csecond-001', 'cwinter-030', '冬の章間の翌日の投内連係'],
    ['c18-pre-m', 'c18-002', 'c18-001-p4', '5-18 清峰戦の終盤'],
    ['c25-019', 'csecond-001', 'cwinter-010', '冬の章間（12月の記録）'],
    ['c26-005', 'c26-008', 'c26-006-p4', '5-26 平野が先輩になる'],
    ['c26e-001-p1', 'c26e-002', 'c26e-001-q1', '5-26 連休の練習試合（対北陵）'],
    ['c29a-001', 'c29a-003', 'c29a-001-p10', '5-29 中田の記録と武藤の記憶'],
    ['c29d-000-p1', 'c29d-002', 'c29d-000-p3', '5-29 龍成の打者（大山）'],
    ['c30-001', 'c30-002', 'c30-001-p6', '5-30 星浜戦前'],
    ['c30-010', 'c30-010h', 'c30-010g-p2', '5-30 星浜の監督が見た田原'],
    ['c30-025', 'c31a-001', 'c30-025-p8', '5-31 港南戦前（宿の食堂）'],
    ['c32e-001', 'c32e-002', 'c32e-001-p8', '5-32 青岳戦前'],
    ['c33a-001', 'c33a-004', 'c33a-001-p10', '5-33 決勝前'],
  ];
  let base = null;
  for (const [from, to, mid, name] of spans) {
    await goTo(from);
    base = base || await frameRects(page);
    const bad = [];
    let midShown = null, midProse = null;
    for (let i = 0; i < 60; i++) {
      const st = await show(page);
      if (st.choices) { bad.push('選択肢 ' + st.lineId); break; }
      const want = await expectedShown(page, st.lineId);
      const got = await shownNow(page);
      if (want !== got) bad.push(st.lineId + ' 演出 ' + got + ' ≠ ' + want);
      if (!fits(await layout(page))) bad.push(st.lineId + ' 見切れ');
      if (JSON.stringify(await frameRects(page)) !== JSON.stringify(base)) bad.push(st.lineId + ' 本文枠');
      if (st.lineId === mid) { midShown = got; midProse = st.prose; }
      if (st.lineId === to) break;
      await advance(page);
    }
    check(name + '：' + from + '〜' + to + ' を送ると、本文枠が動かず、本文が収まり、行ごとの背景・立ち絵・一枚絵が正しい', bad.length === 0 && midShown !== null, bad.slice(0, 3).join(' | '));
    await goTo(mid);
    const back = await show(page);
    check(name + '：途中の ' + mid + ' から「つづきから」で同じ本文と演出に戻る', back.lineId === mid && back.prose === midProse && (await shownNow(page)) === midShown);
  }
  // 既読SKIP：読んだ冬の章間と給水の会話を送り抜ける（途中で止まらない）
  for (const [from, past] of [['c25-019', 'csecond-002'], ['c02e-003', 'c02e-011']]) {
    await goTo(from);
    await clickText(page, '既読SKIP');
    await page.waitForFunction((p) => { const ids = Object.values(KIT_GAME.scenes).flatMap((s) => s.lines.map((l) => l.id)); return ids.indexOf(KIT.s.lineId) >= ids.indexOf(p) || !KIT.s.skip_on; }, past, { timeout: 30000 }).catch(() => {});
    const at = await show(page);
    if (await page.evaluate(() => KIT.s.skip_on)) await clickText(page, '既読SKIP');
    const ok = await page.evaluate(([a, p]) => { const ids = Object.values(KIT_GAME.scenes).flatMap((s) => s.lines.map((l) => l.id)); return ids.indexOf(a) >= ids.indexOf(p); }, [at.lineId, past]);
    check('既読SKIP：' + from + ' から、読んだ追加区間を止まらずに ' + past + ' まで送る', ok, at.lineId);
  }
  await ctx.close();
}

// 立ち絵の全使用区間の点検（docs/03-assets-and-staging.md）。立ち絵の組み合わせが変わる全ての行（一枚絵の区間を除く）を表示し、
// 実画像の透明領域（ブラウザで画像を読み、描かれている範囲を求める）と表示位置から、次を確かめる。
// ・切り抜き（object-fit: cover）を使わない。
// ・絵が元画像の下端で切れている素材（上半身の素材）は、画像の下端を画面の下へ出す（切り口を画面に出さない）。
// ・全身の素材は、足元を本文枠の上に浮かせない（足元は本文枠の後ろか画面の下）。
// ・頭（描かれている範囲の上端）が画面の上で大きく切れない。人物が画面の外へ出てしまわない。
async function portraitAuditInPlay(browser, viewport) {
  const ctx = await browser.newContext({ viewport });
  const page = await openGame(ctx, { speedZero: true });
  await clickText(page, 'はじめから');
  section('立ち絵の全使用区間の点検（' + viewport.width + '×' + viewport.height + '）');
  const starts = await page.evaluate(() => {
    const V = KitValidate, G = KIT_GAME; const ids = Object.values(G.scenes).flatMap((s) => s.lines.map((l) => l.id));
    let prev = ''; const r = [];
    for (const id of ids) { const st = V.stateAt(G, id); if (st.cg) { prev = ''; continue; } const k = JSON.stringify(st.portraits); if (k !== prev && (st.portraits.left || st.portraits.right)) r.push(id); prev = k; }
    return r;
  });
  const bboxes = await page.evaluate(async () => {
    const out = {};
    for (const ex of Object.values(KIT_GAME.assets.portraits)) for (const src of Object.values(ex)) {
      const img = new Image(); img.src = src; await img.decode();
      const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
      const g = c.getContext('2d'); g.drawImage(img, 0, 0); const d = g.getImageData(0, 0, c.width, c.height).data;
      let top = -1, bottom = -1;
      for (let y = 0; y < c.height && top < 0; y++) for (let x = 0; x < c.width; x += 2) if (d[(y * c.width + x) * 4 + 3] > 16) { top = y; break; }
      for (let y = c.height - 1; y >= 0 && bottom < 0; y--) for (let x = 0; x < c.width; x += 2) if (d[(y * c.width + x) * 4 + 3] > 16) { bottom = y; break; }
      out[src.split('/').pop()] = { top, bottom, h: c.height };
    }
    return out;
  });
  const bad = [];
  let shown = 0;
  for (const id of starts) {
    await page.evaluate((i) => { KIT.goLine(i, { jump: true }); KIT.complete(KIT.currentLine(), KIT.currentLine().text); }, id);
    await waitPortraitLoaded(page);
    for (const l of await layoutNow(page)) {
      shown++;
      const b = bboxes[l.file]; const sc = l.height / b.h;
      const top = l.top + b.top * sc, bottom = l.top + b.bottom * sc;
      if (l.fit === 'cover') bad.push(id + ' ' + l.file + ' 切り抜き');
      if (b.bottom >= b.h - 2 && l.bottom < l.vh - 0.5) bad.push(id + ' ' + l.file + ' 切り口が画面内 ' + Math.round(l.bottom));
      if (b.bottom < b.h - 2 && bottom < l.dialogueTop - 2) bad.push(id + ' ' + l.file + ' 足元が本文枠の上に浮く ' + Math.round(bottom));
      if (top < -8) bad.push(id + ' ' + l.file + ' 頭が画面の上で切れる ' + Math.round(top));
      if (l.right < 24 || l.left > l.vw - 24) bad.push(id + ' ' + l.file + ' 画面の外');
    }
  }
  const cutAssets = Object.entries(bboxes).filter(([, b]) => b.bottom >= b.h - 2).map(([f]) => f);
  check('元画像の下端で絵が切れている素材は ' + cutAssets.join('、') + ' だけ（ほかは全身）', cutAssets.join() === 'nakata-practice-rage.webp,misora-game-uniform-hush.webp', cutAssets.join());
  check('立ち絵が切り替わる ' + starts.length + ' 行（表示 ' + shown + ' 件）で、切り抜き・切り口の露出・浮き・頭の欠けがない', bad.length === 0, bad.slice(0, 6).join(' | '));
  await ctx.close();
}

// 一枚絵4枚の削除（docs/03-assets-and-staging.md）：5-10・5-13・5-26 の両分岐を、通常画面のまま実際に送る。
// 毎フレームの表示を記録し、一枚絵が出ない・背景が空（黒）にならない・立ち絵が行の指定どおり（消えない・残らない）ことを確かめる。
// 旧版（2026.11-4）の保存（削除した行 c10-015-p1、削除した一枚絵の区間、削除した一枚絵の解放）からの再開と、既読SKIP も確かめる。
async function removedCgFlow(browser, viewport) {
  const size = viewport.width + '×' + viewport.height;
  const REMOVED = ['c10-kawamoto-daydream-embrace', 'c13-shinjo-daydream-dinner', 'c26a-tahara-daydream-home', 'c26b-komiya-daydream-hand'];
  const ctx = await browser.newContext({ viewport });
  const requested = [];
  ctx.on('request', (r) => { if (REMOVED.some((id) => r.url().includes(id))) requested.push(r.url()); });
  const page = await openGame(ctx, { speedZero: true });
  await clickText(page, 'はじめから');
  await settled(page);
  await installRecorder(page);
  const goTo = async (id) => {
    await page.evaluate(([key, at]) => { const raw = JSON.parse(localStorage.getItem(key)); raw.auto.at = at; localStorage.setItem(key, JSON.stringify(raw)); }, [SAVE_KEY, id]);
    await resumeHere(page);
    await installRecorder(page);
  };
  const lineNow = async () => (await show(page)).lineId;
  // 送った各行で、落ち着いた表示が行の指定どおりか
  const walk = async (from, to, pickIndex) => {
    await goTo(from);
    const seen = []; const wrong = [];
    for (let i = 0; i < 90; i++) {
      await settled(page); await waitPortraitLoaded(page);
      const id = await lineNow();
      seen.push(id);
      const exp = await expectedShown(page, id);
      const got = await page.evaluate(() => {
        const m = /url\("?([^"]+)"?\)/.exec(document.querySelector('.kit-bg').style.backgroundImage);
        const cg = document.querySelector('.kit-cg');
        return (m ? m[1].split('/').pop() : '') + '|' + (cg.hidden ? '' : cg.getAttribute('src').split('/').pop()) + '|' + [...document.querySelectorAll('.kit-portrait img')].map((p) => p.getAttribute('src').split('/').pop()).join('+');
      });
      if (got !== exp) wrong.push(id + ' ' + got + ' ≠ ' + exp);
      if (id === to) break;
      if ((await show(page)).choices) await page.locator('.kit-choice').nth(pickIndex || 0).click(); else await advance(page);
    }
    const rec = await page.evaluate(() => window.__rec);
    const cgFrames = rec.applied.filter((x) => x.split('|')[1]);
    return { seen, wrong, bad: rec.bad, cgFrames };
  };

  section('5-10 河本の来校：一枚絵なしの流れ（' + size + '）');
  let w = await walk('c10-013', 'c10-022');
  check('c10-013 → c10-014 → c10-015 → c10-016 → c10-017 → c10-018 → c10-019「誰だっけ」→ c10-020 と通常画面でつながる', w.seen.slice(0, 8).join() === 'c10-013,c10-014,c10-015,c10-016,c10-017,c10-018,c10-019,c10-020', w.seen.join());
  check('5-10：各行の背景と立ち絵が指定どおり（美空と河本は消えず、c10-020 の驚き・c10-022 の大山の割り込みも維持）', w.wrong.length === 0, w.wrong.slice(0, 3).join(' / '));
  check('5-10：送りの全フレームで、一枚絵が出ず、背景が空にならない', w.cgFrames.length === 0 && w.bad.length === 0, w.cgFrames.concat(w.bad).slice(0, 3).join(' / '));

  section('5-13 斎藤との接触：一枚絵なしの流れ（' + size + '）');
  w = await walk('c13-019', 'c13-025');
  check('c13-020 帽子をかぶりかけて → c13-021 言葉が出ず → c13-022 道を空ける → c13-023 挨拶、と通常画面でつながる', ['c13-020', 'c13-021', 'c13-022', 'c13-023'].every((id) => w.seen.includes(id)) && w.wrong.length === 0, w.wrong.slice(0, 3).join(' / '));
  check('5-13：送りの全フレームで、一枚絵が出ず、背景が空にならない', w.cgFrames.length === 0 && w.bad.length === 0, w.cgFrames.concat(w.bad).slice(0, 3).join(' / '));

  for (const [pick, from, to, name] of [[0, 'c26a-005', 'c26e-001', '田原の分岐'], [1, 'c26b-005', 'c26e-001', '小宮の分岐']]) {
    section('5-26 ' + name + '：一枚絵なしの流れと合流（' + size + '）');
    w = await walk(from, to, pick);
    if (pick === 0) check('田原の名乗りと求婚（c26a-008）から、先輩たちの怒声（c26a-009）へ直接つながる', w.seen.indexOf('c26a-009') === w.seen.indexOf('c26a-008') + 1, w.seen.join());
    else check('小宮の球拾い（c26b-007）→ 美空「助かる。」（c26b-008）→ 平野（c26b-008a）→ 口元が緩む（c26b-009）', ['c26b-007', 'c26b-008', 'c26b-008a', 'c26b-009'].every((id, k, a) => k === 0 || w.seen.indexOf(id) === w.seen.indexOf(a[k - 1]) + 1), w.seen.join());
    check(name + '：合流（c26e-001）まで、各行の背景と立ち絵が指定どおり（消えない・残らない）', w.seen.includes('c26e-001') && w.wrong.length === 0, w.wrong.slice(0, 3).join(' / '));
    check(name + '：送りの全フレームで、一枚絵が出ず、背景が空にならない', w.cgFrames.length === 0 && w.bad.length === 0, w.cgFrames.concat(w.bad).slice(0, 3).join(' / '));
  }

  section('旧版の保存からの再開（' + size + '）');
  const oldSave = (at, slots) => page.evaluate(([key, at, slots]) => {
    const raw = JSON.parse(localStorage.getItem(key));
    const flags = raw.auto.flags;
    raw.dataVersion = '2026.11-4';
    raw.auto = { at, flags, dataVersion: '2026.11-4' };
    raw.slots = slots.map((s) => s && { at: s, flags, dataVersion: '2026.11-4', savedAt: 1 });
    raw.seen = (raw.seen || []).concat(['c10-015-p1#00000000']);
    raw.gallery = { ...(raw.gallery || {}), 'c10-kawamoto-daydream-embrace': true, 'c13-shinjo-daydream-dinner': true, 'c26a-tahara-daydream-home': true, 'c26b-komiya-daydream-hand': true, 'hirano-field-visit-vision': true };
    localStorage.setItem(key, JSON.stringify(raw));
  }, [SAVE_KEY, at, slots]);
  await oldSave('c10-015-p1', ['c13-021', 'c26a-008', 'c26b-008']);
  await resumeHere(page);
  await settled(page); await waitPortraitLoaded(page);
  check('削除した行 c10-015-p1 の旧自動セーブは、c10-016 から通常画面で再開する', (await lineNow()) === 'c10-016' && (await page.evaluate(() => document.querySelector('.kit-cg').hidden)) && (await expectedShown(page, 'c10-016')) === (await page.evaluate(() => { const m = /url\("?([^"]+)"?\)/.exec(document.querySelector('.kit-bg').style.backgroundImage); return (m ? m[1].split('/').pop() : '') + '||' + [...document.querySelectorAll('.kit-portrait img')].map((p) => p.getAttribute('src').split('/').pop()).join('+'); })));
  const after = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), SAVE_KEY);
  check('移行後の保存は新しい版で、手動セーブ（削除した一枚絵の区間）は同じ行のまま', after.dataVersion === G.dataVersion && after.slots.map((x) => x && x.at).join() === 'c13-021,c26a-008,c26b-008', JSON.stringify([after.dataVersion, after.slots.map((x) => x && x.at)]));
  check('削除した4枚の解放情報は読み捨て、残す一枚絵（平野の朝練見学）の解放は保つ', !REMOVED.some((id) => after.gallery[id]) && after.gallery['hirano-field-visit-vision'] === true, JSON.stringify(after.gallery));
  for (const id of ['c13-021', 'c26a-008', 'c26b-008']) {
    await goTo(id); await waitPortraitLoaded(page);
    const ok = await page.evaluate(() => document.querySelector('.kit-cg').hidden && !!document.querySelector('.kit-bg').style.backgroundImage);
    check('削除した一枚絵の区間（' + id + '）の保存から、通常画面で再開する', (await lineNow()) === id && ok);
  }
  await clickText(page, 'タイトル');
  await page.waitForFunction(() => KIT.s.screen === 'title');
  await clickText(page, 'CG鑑賞');
  const cards = await page.evaluate(() => [...document.querySelectorAll('.kit-cg-card')].map((b) => ({ open: !b.classList.contains('locked'), img: b.querySelector('img') ? b.querySelector('img').getAttribute('src') : '' })));
  check('CG 鑑賞は14項目で、壊れた項目・削除した画像への参照がない', cards.length === 14 && !cards.some((c) => REMOVED.some((id) => c.img.includes(id))), JSON.stringify(cards));
  await clickText(page, '閉じる');

  section('既読SKIP（' + size + '）');
  await clickText(page, 'つづきから');
  await page.waitForFunction(() => KIT.s.screen === 'play');
  for (const [from, until] of [['c10-013', 'c10-022'], ['c13-019', 'c13-025']]) {
    await goTo(from);
    await clickText(page, '既読SKIP');
    await page.waitForFunction(() => !KIT.s.skip_on, null, { timeout: 30000 }).catch(() => {});
    if (await page.evaluate(() => KIT.s.skip_on)) await clickText(page, '既読SKIP');
    await settled(page); await page.waitForTimeout(150);
    const rec = await page.evaluate(() => window.__rec);
    const end = await lineNow();
    const order = await page.evaluate(() => Object.values(KIT_GAME.scenes).flatMap((s) => s.lines.map((l) => l.id)));
    check('既読SKIP で ' + from + ' から ' + until + ' より先まで送り抜けても、一枚絵が一瞬も出ず、背景が空（黒）にならない', order.indexOf(end) >= order.indexOf(until) && !rec.applied.some((x) => x.split('|')[1]) && rec.bad.length === 0, end + ' ' + rec.bad.slice(0, 2).join(' / '));
  }
  check('削除した4枚の画像への読み込み要求が一度もない', requested.length === 0, requested.slice(0, 3).join(' '));
  await ctx.close();
}

// 第3便と表情第2便（docs/03-assets-and-staging.md）：タイトル画面、挿絵2区間、夕景、美空の口止めと中田の突進。
async function batch03InPlay(browser, viewport) {
  const size = viewport.width + '×' + viewport.height;
  const ctx = await browser.newContext({ viewport });
  const page = await openGame(ctx, { speedZero: true });
  section('タイトル画面（' + size + '）');
  await page.waitForFunction(() => { const t = document.querySelector('.kit-title'); return t && !t.hidden; });
  const tg = await page.evaluate(() => {
    const R = (e) => { const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, h: r.height, w: r.width }; };
    const h1 = document.querySelector('.kit-title h1');
    const bg = getComputedStyle(document.querySelector('.kit-title')).backgroundImage;
    return { title: h1.textContent, lines: [...h1.children].map((c) => c.textContent), h1: R(h1), main: parseFloat(getComputedStyle(h1.querySelector('.game-title-main')).fontSize),
      menu: R(document.querySelector('.game-title-menu')), btns: [...document.querySelectorAll('.game-title-menu .kit-btn')].filter((b) => b.getClientRects().length > 0).map((b) => ({ text: b.textContent, disabled: b.disabled, ...R(b) })), bg, vw: innerWidth, vh: innerHeight };
  });
  check('題名は「きみのための」「甲子園」の2行で、正式題名のまま', tg.title === 'きみのための甲子園' && tg.lines.join('|') === 'きみのための|甲子園', JSON.stringify(tg.lines));
  check('題名は左上の青空（左から約7%、上から約12%）にあり、「甲子園」の文字は32〜64px', tg.h1.l > tg.vw * 0.05 && tg.h1.l < tg.vw * 0.09 && tg.h1.t > tg.vh * 0.08 && tg.h1.t < tg.vh * 0.16 && tg.main >= 32 && tg.main <= 64, JSON.stringify(tg.h1) + ' ' + tg.main);
  // 高さ500px以下の表示領域では2列（左から右、上から下の順）、それより高い表示領域では縦1列。未解放の「登場人物紹介」は隠すので6項目
  const twoCol = tg.vh <= 500;
  const inOrder = tg.btns.every((b, i) => i === 0 || (twoCol ? (i % 2 ? Math.abs(b.t - tg.btns[i - 1].t) < 1 && b.l > tg.btns[i - 1].r : b.t > tg.btns[i - 1].b) : b.t > tg.btns[i - 1].b));
  check('メニュー6項目（はじめから・つづきから・章から始める・セーブ・読込・CG鑑賞・設定。未解放の登場人物紹介は出さない）が右下に' + (twoCol ? '2列（右端に寄せる）' : '縦並び（画面の右半分）') + 'で、すべて画面内・高さ44px以上', tg.btns.map((b) => b.text).join('|') === 'はじめから|つづきから|章から始める|セーブ・読込|CG鑑賞|設定' && inOrder && tg.btns.every((b) => b.h >= 44 && b.l >= 0 && b.r <= tg.vw && b.t >= 0 && b.b <= tg.vh) && (twoCol ? tg.menu.r > tg.vw * 0.9 : tg.menu.l > tg.vw / 2) && tg.menu.b > tg.vh * 0.85, JSON.stringify(tg.btns.map((b) => [b.text, Math.round(b.l), Math.round(b.t), Math.round(b.b)])));
  check('メニューの幅は横向きスマホ（2列）で300〜420px程度、PCで220〜260px程度', twoCol ? (tg.menu.w >= 298 && tg.menu.w <= 422) : (tg.menu.w >= 220 && tg.menu.w <= 260), String(tg.menu.w));
  check('題名とメニューは重ならない', tg.h1.r < tg.menu.l || tg.h1.b < tg.menu.t);
  check('保存がない最初は「つづきから」が無効', tg.btns[1].disabled);
  check('タイトル画像は title-screen.webp で、CG 鑑賞に登録しない', /title-screen\.webp/.test(tg.bg) && !(await page.evaluate(() => Object.values(KIT_GAME.assets.cgs).some((c) => /title-screen/.test(c.src)))));
  for (const [label, name] of [['セーブ・読込', 'セーブ・読込'], ['CG鑑賞', 'CG鑑賞'], ['設定', '設定']]) {
    await clickText(page, name);
    const open = await page.evaluate(() => document.querySelector('.kit-modal').open);
    check('タイトルの「' + label + '」が開く', open);
    if (name === '設定') {
      // 音を使わない作品なので、設定は文字の速さだけ（音量の項目を出さない。game-silent.js）。空欄を残さず、キーボードで変えられる
      const st = await page.evaluate(() => { const b = document.querySelector('.kit-modal-body'); const rows = [...b.querySelectorAll('.kit-slider')]; const r = rows[0] && rows[0].getBoundingClientRect(), br = b.getBoundingClientRect();
        return { labels: rows.map((e) => e.querySelector('span').textContent), children: b.children.length, gapBelow: r ? Math.round(br.bottom - r.bottom) : -1, speed: KIT.s.speed }; });
      await page.keyboard.press('Tab');
      const focused = await page.evaluate(() => document.activeElement && document.activeElement.matches('.kit-slider input[type=range]'));
      await page.keyboard.press('ArrowLeft'); // 左ほど遅い（この試験は速さ 0 から始める）
      const speed2 = await page.evaluate(() => KIT.s.speed);
      await page.keyboard.press('ArrowRight');
      check('設定は「文字の速さ」だけで（BGM・環境音・効果音の音量はない）、下に空欄を残さず、Tab で移って矢印キーで変えられる', st.labels.join('|') === '文字の速さ（右ほど速い）' && st.children === 1 && st.gapBelow >= 0 && st.gapBelow <= 40 && focused && speed2 === st.speed + 1, JSON.stringify({ st, focused, speed2 }));
    }
    await clickText(page, '閉じる');
  }
  await clickText(page, 'はじめから');
  await page.waitForFunction(() => KIT.s.screen === 'play');
  const leak = await page.evaluate(() => ({ title: !document.querySelector('.kit-title').hidden, bg: document.querySelector('.kit-bg').style.backgroundImage }));
  check('はじめからで作品画面に入ると、タイトルの画像と配置は残らない', !leak.title && !/title-screen/.test(leak.bg), JSON.stringify(leak));
  // 音を使わない作品：作品画面に音のオン・オフのボタンを置かず、音声の初期化（AudioContext）もしない（game-silent.js）
  const silent = await page.evaluate(() => ({ sound: document.querySelectorAll('.kit-sound').length, ctx: !!KIT.audio.ctx, bar: [...document.querySelectorAll('.kit-bar-buttons > *')].filter((e) => e.getClientRects().length > 0).map((e) => e.textContent).join('|') }));
  check('作品画面に音のボタンはなく、操作の列は ' + (tg.vh <= 500 ? 'AUTO・既読SKIP・メニュー' : 'AUTO・既読SKIP・セーブ・タイトル') + '。音声を初期化しない', silent.sound === 0 && !silent.ctx && silent.bar === (tg.vh <= 500 ? 'AUTO|既読SKIP|メニュー' : 'AUTO|既読SKIP|セーブ|タイトル'), JSON.stringify(silent));
  await advance(page);
  await clickText(page, 'タイトル');
  await page.waitForFunction(() => KIT.s.screen === 'title');
  check('タイトルへ戻ると「つづきから」が有効になる', !(await page.getByRole('button', { name: 'つづきから', exact: true }).isDisabled()));
  await clickText(page, 'つづきから');
  await page.waitForFunction(() => KIT.s.screen === 'play');
  check('「つづきから」で作品画面に戻る', (await show(page)).lineId === 'c01-002');
  await snap(page, 'title-' + viewport.width);

  const goTo = async (id) => {
    await page.evaluate(([key, at]) => { const raw = JSON.parse(localStorage.getItem(key)); raw.auto.at = at; localStorage.setItem(key, JSON.stringify(raw)); }, [SAVE_KEY, id]);
    await resumeHere(page);
  };
  const state = () => settled(page).then(() => page.evaluate(() => ({
    line: KIT.s.lineId,
    bg: ((/url\("?([^"]+)"?\)/.exec(document.querySelector('.kit-bg').style.backgroundImage) || [])[1] || '').split('/').pop(),
    cg: !document.querySelector('.kit-cg').hidden,
    ports: [...document.querySelectorAll('.kit-portrait img')].map((i) => (i.closest('.kit-portrait-left') ? 'L:' : 'R:') + i.getAttribute('src').split('/').pop().replace('.webp', '')).join(','),
  })));
  const gallery = () => page.evaluate(() => Object.keys(KIT.s.gallery).sort().join(','));

  section('挿絵と夕景（' + size + '）');
  for (const [before, at, after, file, back] of [['c03-040', 'c03-040-p1', 'c03-041', 'insert-pitch-grip.webp', 'hosho-field-bench.webp'], ['c27-001', 'c27-002', 'c27-003', 'insert-cleats-dirt.webp', 'hosho-field-bench.webp']]) {
    await goTo(before);
    const s0 = await state();
    const g0 = await gallery();
    await advance(page);
    const s1 = await state();
    check(file + '：挿絵の行へ進んでも CG 鑑賞の解放は増えない', (await gallery()) === g0);
    await advance(page);
    const s2 = await state();
    check(file + '：直前（' + before + '）は通常画面、' + at + ' だけで挿絵、' + after + ' でこの行の背景（' + back + '）に戻る',
      s0.bg !== file && s1.line === at && s1.bg === file && !s1.cg && s1.ports === '' && s2.line === after && s2.bg === back && s2.ports === s0.ports, JSON.stringify([s0, s1, s2]));
    await goTo(at);
    check(file + '：' + at + ' の保存から「つづきから」で挿絵が戻る', (await state()).bg === file);
  }
  for (const [branchEnd, pick] of [['c02i-022', 0], ['c02o-020', 1]]) {
    await goTo(branchEnd);
    await advance(page);
    const seen = [];
    for (let i = 0; i < 60; i++) { const st = await state(); seen.push(st.line + '=' + st.bg); if (st.line === 'c02e-018') break; await advance(page); }
    const bgOf = (id) => (seen.find((x) => x.startsWith(id + '=')) || '').split('=')[1];
    check('夕景：' + (pick === 0 ? '内野' : '外野') + 'の分岐から合流し、c02e-011 まで昼、c02e-012〜c02e-017 は夕方、c02e-018 で駅までの道',
      bgOf('c02e-011') === 'hosho-field-afternoon.webp' && ['c02e-012', 'c02e-015', 'c02e-017'].every((id) => bgOf(id) === 'hosho-field-sunset.webp') && bgOf('c02e-018') === 'school-station-road-evening.webp', seen.join(' '));
  }
  await goTo('c02e-014');
  check('夕景：c02e-014 の保存から「つづきから」で夕方の背景', (await state()).bg === 'hosho-field-sunset.webp');

  section('美空の口止めと中田の突進（' + size + '）');
  await goTo('c06e-009');
  const expected = {
    'c06e-009': '', 'c06e-010': 'R:misora-game-uniform-hush', 'c07-001': 'R:misora-game-uniform-hush', 'c07-004': 'R:misora-game-uniform-hush',
    'c07-005': 'R:misora-game-uniform-flustered-chibi', 'c07-006': 'L:nakata-practice-confronting,R:misora-game-uniform-normal',
    'c07-006a': 'L:nakata-practice-confronting,R:misora-game-uniform-normal', 'c07-007': 'L:nakata-practice-normal,R:misora-game-uniform-normal',
    'c07-016': 'L:nakata-practice-normal,R:misora-game-uniform-flustered-chibi', 'c07-017': 'L:nakata-practice-bashful', 'c07-018': 'L:nakata-practice-bashful',
  };
  const got = {};
  const bgs = new Set();
  for (let i = 0; i < 30; i++) { const st = await state(); got[st.line] = st.ports; bgs.add(st.bg); if (st.line === 'c07-018') break; await advance(page); }
  const wrong = Object.entries(expected).filter(([id, want]) => got[id] !== want).map(([id]) => id + '=' + got[id]);
  check('c06e-009〜c07-018 を送ると、口止め（場面をまたいで続く）→ 動揺 → 突進（c07-006〜006a）→ 到着後の通常 → 照れ笑いの順に切り替わる', wrong.length === 0, wrong.join(' '));
  check('c06e-010〜c07-004 は同じベンチの背景のまま（暗転や別の背景を挟まない）', [...bgs].join() === 'hosho-field-bench.webp', [...bgs].join());
  await goTo('c07-001');
  let h = (await layoutNow(page)).find((x) => x.file === 'misora-game-uniform-hush.webp');
  const imgsOk = () => page.evaluate(() => [...document.querySelectorAll('.kit-portrait img')].every((i) => i.complete && i.naturalWidth > 0));
  check('口止め：c07-001 の保存から「つづきから」で同じ差分が戻る', !!h && await imgsOk());
  check('口止め：画面の中央に置き、身体の切り口（画像の下端）は画面の下へ出る', h && Math.abs((h.left + h.right) / 2 - h.vw / 2) < 2 && h.bottom >= h.vh - 0.5, JSON.stringify(h));
  check('口止め：目・汗・唇と、唇の前の人差し指（元画像の上から約400pxまで）が本文枠の上', h && h.top + 400 / 1280 * h.height <= h.dialogueTop + 2 && h.top + 40 / 1280 * h.height >= 0, JSON.stringify(h));
  await goTo('c07-006');
  const c = (await layoutNow(page)).find((x) => x.file === 'nakata-practice-confronting.webp');
  const m = (await layoutNow(page)).find((x) => x.slot === 'right');
  check('突進：c07-006 の保存から「つづきから」で同じ差分が戻り、左に置く', c && c.slot === 'left' && await imgsOk());
  check('突進：目と叫ぶ口（元画像の上から約430pxまで）が本文枠の上', c && c.top + 430 / 1280 * c.height <= c.dialogueTop + 2 && c.top + 60 / 1280 * c.height >= 0, JSON.stringify(c));
  check('突進：右の美空の顔に重ねない（突進の画像の右端が、美空の画像の中央より左）', c && m && c.right < (m.left + m.right) / 2, JSON.stringify({ c: c && c.right, m: m && [m.left, m.right] }));
  // 既読SKIP：読んだ c06e-009〜c07-018 を送り抜けても、同じ差分になり、残らない
  await goTo('c06e-009');
  await page.evaluate(() => {
    window.__prec = {};
    const tick = () => { if (window.KIT && KIT.s.screen === 'play' && !KIT_STAGE.pending) { window.__prec[KIT.s.lineId] = [...document.querySelectorAll('.kit-portrait img')].map((i) => (i.closest('.kit-portrait-left') ? 'L:' : 'R:') + i.getAttribute('src').split('/').pop().replace('.webp', '')).join(','); } requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  });
  await clickText(page, '既読SKIP');
  await page.waitForFunction(() => !KIT.s.skip_on, null, { timeout: 30000 }).catch(() => {});
  if (await page.evaluate(() => KIT.s.skip_on)) await clickText(page, '既読SKIP');
  await settled(page); await page.waitForTimeout(150);
  const prec = await page.evaluate(() => window.__prec);
  const wrongSkip = Object.entries(prec).filter(([id, v]) => id in expected && v !== expected[id]).map(([id, v]) => id + '=' + v);
  check('既読SKIP で送り抜けても、記録できた各行の差分は送りのときと同じ（残留しない）', wrongSkip.length === 0 && Object.keys(prec).length > 3, wrongSkip.join(' ') + ' / ' + Object.keys(prec).length);
  await snap(page, 'batch03-' + viewport.width);
  await ctx.close();
}

// 全編の立ち絵配置（docs/03-assets-and-staging.md）：5-13以降の会話・場面転換・回想・分岐と合流を実際に送り、
// 各行の背景と立ち絵が指定どおりで、毎フレーム黒（背景が空）を挟まないことを確かめる。再開と既読SKIP も確かめる。
async function placementFlowInPlay(browser, viewport) {
  const size = viewport.width + '×' + viewport.height;
  const ctx = await browser.newContext({ viewport });
  const page = await openGame(ctx, { speedZero: true });
  await clickText(page, 'はじめから');
  await settled(page);
  await installRecorder(page);
  const goTo = async (id) => {
    await page.evaluate(([key, at]) => { const raw = JSON.parse(localStorage.getItem(key)); raw.auto.at = at; localStorage.setItem(key, JSON.stringify(raw)); }, [SAVE_KEY, id]);
    await resumeHere(page);
    await installRecorder(page);
  };
  const shownState = () => page.evaluate(() => {
    const m = /url\("?([^"]+)"?\)/.exec(document.querySelector('.kit-bg').style.backgroundImage);
    const cg = document.querySelector('.kit-cg');
    return (m ? m[1].split('/').pop() : '') + '|' + (cg.hidden ? '' : cg.getAttribute('src').split('/').pop()) + '|' + [...document.querySelectorAll('.kit-portrait img')].map((p) => p.getAttribute('src').split('/').pop()).join('+');
  });
  const walk = async (from, to, pick) => {
    await goTo(from);
    const seen = []; const wrong = [];
    for (let i = 0; i < 160; i++) {
      await settled(page); await waitPortraitLoaded(page);
      const id = (await show(page)).lineId;
      seen.push(id);
      const exp = await expectedShown(page, id);
      const got = await shownState();
      if (got !== exp) wrong.push(id + ' ' + got + ' ≠ ' + exp);
      if (id === to) break;
      if ((await show(page)).choices) await page.locator('.kit-choice').nth(pick || 0).click(); else await advance(page);
    }
    const rec = await page.evaluate(() => window.__rec);
    return { seen, wrong, bad: rec.bad };
  };
  const ranges = [
    ['c13-013', 'cxp-001', 0, '5-13 斎藤との接触 → 夏の名簿 → その晩の神条家 → 自主練'],
    ['c14-001', 'c15-029', 0, '北陵戦の朝（起用を伝える監督）→ ベンチ → 佐々木の指名（廊下の回想・北陵ベンチ・鳳翔ベンチ）'],
    ['c16-013', 'c17-001', 0, '本塁打のあとのベンチ・通路 → 新聞の章間（一枚絵の前後・平野の気づき）'],
    ['c17-001', 'c17-024', 0, '北陵戦の回想 → 神条家の居間'],
    ['c18-pre-a', 'c19-016', 0, '大山の負傷（練習・家・試合・病院）→ 龍成戦の朝'],
    ['c20-005e', 'c20-010', 0, '敗戦後：鳳翔ベンチ・龍成ベンチ・松葉杖の大山'],
    ['c22-013', 'c23-006', 0, '中田の退場と日和 → 秋の部室 → 神条家'],
    ['c24-007d', 'c24e-002', 0, '剛の目撃（剛に話す分岐）と合流'],
    ['c24-007d', 'c24e-002', 1, '剛の目撃（紙袋を返す分岐）と合流'],
    ['csecond-008', 'c26e-001-q2', 0, '田原と小宮の登場（田原の分岐）と合流'],
    ['csecond-008', 'c26e-001-q2', 1, '田原と小宮の登場（小宮の分岐）と合流'],
    ['c26e-001-p30', 'c27-009', 0, '連休の練習試合（対北陵）→ 試合のあと → 5-27'],
    ['c33d-001g', 'c33d-001n', 0, '決勝：スタンドの厳・河本 → 鳳翔ベンチの日和'],
    ['c35-012', 'c36-021', 0, '公開求婚 → 本当の約束（ベンチ・応援席の転換）'],
  ];
  for (const [from, to, pick, name] of ranges) {
    section('全編の立ち絵配置：' + name + '（' + size + '）');
    const w = await walk(from, to, pick);
    check(name + '：' + from + ' から ' + to + ' まで送って、各行の背景と立ち絵が指定どおり（残らない・消えない）', w.seen.includes(to) && w.wrong.length === 0, (w.seen.includes(to) ? '' : '未到達 ' + w.seen.at(-1) + ' ') + w.wrong.slice(0, 3).join(' / '));
    check(name + '：送りの全フレームで、背景が空（黒）にならず、未読込の画像を出さない', w.bad.length === 0, w.bad.slice(0, 3).join(' / '));
  }
  section('全編の立ち絵配置：途中からの再開（' + size + '）');
  for (const id of ['c13-024', 'csummer-012', 'csummer-023', 'c14-001b', 'c14-001e', 'cnews-018', 'c15-010', 'c15-014', 'c18-021', 'c20-008', 'c24-005', 'c26a-008', 'c26b-008', 'c26e-002-p8', 'c29d-005', 'c33d-001k', 'c33l-003', 'c36-013']) {
    await goTo(id); await settled(page); await waitPortraitLoaded(page);
    check(id + ' の保存から「つづきから」で、同じ人物・衣装・配置になる', (await shownState()) === (await expectedShown(page, id)), await shownState());
  }
  section('全編の立ち絵配置：既読SKIP（' + size + '）');
  for (const [from, until] of [['c13-013', 'csummer-025'], ['c14-001', 'c15-029']]) {
    await goTo(from);
    await clickText(page, '既読SKIP');
    await page.waitForFunction(() => !KIT.s.skip_on, null, { timeout: 60000 }).catch(() => {});
    if (await page.evaluate(() => KIT.s.skip_on)) await clickText(page, '既読SKIP');
    await settled(page); await waitPortraitLoaded(page); await page.waitForTimeout(150);
    const rec = await page.evaluate(() => window.__rec);
    const end = (await show(page)).lineId;
    const order = await page.evaluate(() => Object.values(KIT_GAME.scenes).flatMap((s) => s.lines.map((l) => l.id)));
    check('既読SKIP で ' + from + ' から ' + until + ' より先まで送り抜け、止まった行の表示が指定どおりで、途中で黒を挟まない',
      order.indexOf(end) >= order.indexOf(until) && (await shownState()) === (await expectedShown(page, end)) && rec.bad.length === 0, end + ' ' + rec.bad.slice(0, 2).join(' / '));
  }
  await snap(page, 'placement-' + viewport.width);
  await ctx.close();
}

// 第4便（docs/03-assets-and-staging.md）：5-15 の指名から 5-16 の本塁打までを実際に送り、
// c16-004 だけ佐々木の花嫁の一枚絵、c16-004a だけ陶酔の差分、c16-005 で解除されることを確かめる。再開・既読SKIP・CG 鑑賞の解放も確かめる。
async function sasakiDaydreamFlow(browser, viewport) {
  const size = viewport.width + '×' + viewport.height;
  const ctx = await browser.newContext({ viewport });
  const page = await openGame(ctx, { speedZero: true });
  await clickText(page, 'はじめから');
  await settled(page);
  await installRecorder(page);
  const goTo = async (id) => {
    await page.evaluate(([key, at]) => { const raw = JSON.parse(localStorage.getItem(key)); raw.auto.at = at; localStorage.setItem(key, JSON.stringify(raw)); }, [SAVE_KEY, id]);
    await resumeHere(page);
    await installRecorder(page);
  };
  const shownState = () => page.evaluate(() => {
    const m = /url\("?([^"]+)"?\)/.exec(document.querySelector('.kit-bg').style.backgroundImage);
    const cg = document.querySelector('.kit-cg');
    return (m ? m[1].split('/').pop() : '') + '|' + (cg.hidden ? '' : cg.getAttribute('src').split('/').pop()) + '|' + [...document.querySelectorAll('.kit-portrait img')].map((p) => p.getAttribute('src').split('/').pop()).join('+');
  });
  const gallery = () => page.evaluate(() => !!KIT.s.gallery['c16-sasaki-daydream-bride']);
  section('佐々木の花嫁の一枚絵と陶酔の差分（' + size + '）');
  await goTo('c15-001');
  check('指名の前（c15-001）では、佐々木の一枚絵は CG 鑑賞に解放されていない', !(await gallery()));
  const seen = []; const wrong = [];
  for (let i = 0; i < 80; i++) {
    await settled(page); await waitPortraitLoaded(page);
    const id = (await show(page)).lineId;
    seen.push(id);
    const got = await shownState();
    if (got !== (await expectedShown(page, id))) wrong.push(id + ' ' + got);
    if (id === 'c16-003' || id === 'c16-002') check('c16-002（佐々木の心の声）では一枚絵・陶酔の差分を出さず、まだ解放しない', got.split('|')[1] === '' && got.split('|')[2] === '' && !(await gallery()), got);
    if (id === 'c16-004') {
      const c = await cgNow(page);
      check('c16-004 で一枚絵（c16-sasaki-daydream-bride）を画面いっぱい（cover・縮小なし）に出し、立ち絵を重ねない', c && c.file === 'c16-sasaki-daydream-bride.webp' && c.loaded && c.full && got.split('|')[2] === '', JSON.stringify(c && { file: c.file, full: c.full }) + ' ' + got);
      check('c16-004 への到達で CG 鑑賞に解放される', await gallery());
      for (const [fx, fy, what, must] of [[0.53, 0.28, '美空の顔', true], [0.69, 0.17, '佐々木の顔', true], [0.73, 0.33, '佐々木の首に回した美空の腕', true], [0.6, 0.45, '抱き上げられた美空の胴とドレス', false], [0.5, 0.59, '背中を支える手袋の手', false], [0.68, 0.67, '膝を抱える手袋の手', false]]) {
        const pt = cgPoint(c, fx, fy);
        if (must) check('一枚絵：' + what + 'が本文枠・操作ボタンに隠れない', cgVisible(c, pt), JSON.stringify(pt));
        else check('一枚絵：' + what + 'は画面内にある（半透明の本文枠に重なるのは許容し、記録する）', pt.x > 0 && pt.x < c.vw && pt.y > 0 && pt.y < c.vh);
        if (!cgVisible(c, pt)) CG_HIDDEN.add(size + ' 佐々木の花嫁：' + what);
      }
    }
    if (id === 'c16-004a') {
      const l = (await layoutNow(page)).find((x) => x.file === 'sasaki-game-uniform-daydream.webp');
      check('c16-004a で一枚絵を終え、球場（regional-stadium-field）の通常画面に陶酔の差分だけを出す', got === 'regional-stadium-field.webp||sasaki-game-uniform-daydream.webp', got);
      check('陶酔の差分の顔（元画像の上から約250pxまで）が本文枠の上にある', l && l.top + 250 / 1280 * l.height <= l.dialogueTop && l.top + 40 / 1280 * l.height >= 0, JSON.stringify(l));
      await goTo('c15-028'); await settled(page); await waitPortraitLoaded(page);
      const n = (await layoutNow(page)).find((x) => x.file === 'sasaki-game-uniform-normal.webp');
      check('陶酔の差分は、通常の佐々木（c15-028、同じ右の枠）と同じ位置・大きさ（急に拡大しない）', l && n && ['left', 'top', 'width', 'height'].every((k) => Math.abs(l[k] - n[k]) < 1), JSON.stringify({ d: l && [l.left, l.top, l.width, l.height], n: n && [n.left, n.top, n.width, n.height] }));
      await goTo('c16-004a');
    }
    if (id === 'c16-005') check('c16-005 で陶酔の差分を消し、プレーを追う通常画面へ戻る（一枚絵も残らない）', got === 'regional-stadium-field.webp||', got);
    if (id === 'c16-007') break;
    await advance(page);
  }
  check('c15-001 から c16-007 まで送って、各行の背景・一枚絵・立ち絵が指定どおり（佐々木の指名・回想・北陵ベンチを含む）', seen.includes('c16-007') && wrong.length === 0, wrong.slice(0, 3).join(' / '));
  const rec = await page.evaluate(() => window.__rec);
  check('送りの全フレームで、黒（背景が空）を挟まず、一枚絵に立ち絵を重ねない', rec.bad.length === 0, rec.bad.slice(0, 3).join(' / '));
  for (const [id, want] of [['c16-004', 'regional-stadium-field.webp|c16-sasaki-daydream-bride.webp|'], ['c16-004a', 'regional-stadium-field.webp||sasaki-game-uniform-daydream.webp'], ['c16-005', 'regional-stadium-field.webp||'], ['c16-006', 'regional-stadium-field.webp||']]) {
    await goTo(id); await settled(page); await waitPortraitLoaded(page);
    check(id + ' の保存から「つづきから」で同じ表示に戻る', (await shownState()) === want, await shownState());
  }
  // 既読SKIP：読んだ c15-024〜c16-007 を送り抜けても、一枚絵は c16-004、差分は c16-004a の間だけで、後の行に残らない
  await goTo('c15-024');
  await page.evaluate(() => {
    window.__sk = [];
    const tick = () => {
      if (window.KIT && KIT.s.screen === 'play' && !KIT_STAGE.pending) {
        const cg = document.querySelector('.kit-cg');
        const k = KIT.s.lineId + '|' + (cg.hidden ? '' : cg.getAttribute('src').split('/').pop()) + '|' + [...document.querySelectorAll('.kit-portrait img')].map((p) => p.getAttribute('src').split('/').pop()).join('+');
        if (window.__sk.at(-1) !== k) window.__sk.push(k);
      }
      if (window.__skOn !== false) requestAnimationFrame(tick);
    };
    window.__skOn = true; requestAnimationFrame(tick);
  });
  await clickText(page, '既読SKIP');
  await page.waitForFunction(() => !KIT.s.skip_on, null, { timeout: 60000 }).catch(() => {});
  if (await page.evaluate(() => KIT.s.skip_on)) await clickText(page, '既読SKIP');
  await settled(page); await page.waitForTimeout(150);
  const sk = await page.evaluate(() => window.__sk);
  const end = (await show(page)).lineId;
  const order = await page.evaluate(() => Object.values(KIT_GAME.scenes).flatMap((s) => s.lines.map((l) => l.id)));
  const leak = sk.filter((k) => { const [id, cg, ports] = k.split('|'); return (cg.includes('c16-sasaki') && id !== 'c16-004') || (ports.includes('daydream') && !['c16-004a', 'c16-015', 'cnews-013a', 'cnews-013b'].includes(id)); });
  check('既読SKIP で c16-007 より先まで送り抜けても、一枚絵・陶酔の差分が後の行に残らない', order.indexOf(end) >= order.indexOf('c16-007') && leak.length === 0 && !(await shownState()).includes('daydream') && !(await shownState()).includes('c16-sasaki'), end + ' ' + leak.slice(0, 3).join(' / '));
  // CG 鑑賞：佐々木の花嫁は場面名「北陵戦・終盤」として解放され（docs/04-system.md）、陶酔の差分は登録しない
  await clickText(page, 'タイトル');
  await page.waitForFunction(() => KIT.s.screen === 'title');
  await clickText(page, 'CG鑑賞');
  const cards = await page.evaluate(() => [...document.querySelectorAll('.kit-cg-card')].map((b) => ({ open: !b.classList.contains('locked'), text: b.getAttribute('aria-label') || '' })));
  const ids = await page.evaluate(() => Object.keys(KIT_GAME.assets.cgs));
  const i16 = ids.indexOf('c16-sasaki-daydream-bride');
  check('CG 鑑賞は14項目で、佐々木の花嫁は「北陵戦・終盤」として解放済み。陶酔の差分は項目にない', cards.length === 14 && i16 >= 0 && cards[i16].open && /北陵戦・終盤/.test(cards[i16].text) && !ids.some((x) => /daydream$/.test(x) && /sasaki-game/.test(x)), JSON.stringify(cards));
  await clickText(page, '閉じる');
  await ctx.close();
}

// 第5便（docs/04-system.md、docs/03-assets-and-staging.md）：一枚絵の導入で本文枠を一時的に隠す演出（game-reveal.js）。
// c20-004・c29h-012・c35-019 で「本文枠なし → 同じ行の本文枠あり → 次の行」の順になること、AUTO・既読SKIP・再開・タイトル往復・
// 画面サイズの変更・読み込み失敗でも隠れたままにならないこと、本文枠と操作ボタンの位置・大きさが変わらないことを確かめる。
async function revealFlow(browser, viewport) {
  const size = viewport.width + '×' + viewport.height;
  const ctx = await browser.newContext({ viewport });
  const page = await openGame(ctx, { speedZero: true });
  await clickText(page, 'はじめから');
  await settled(page);
  const goTo = async (id) => {
    await page.evaluate(([key, at]) => { const raw = JSON.parse(localStorage.getItem(key)); raw.auto.at = at; localStorage.setItem(key, JSON.stringify(raw)); }, [SAVE_KEY, id]);
    await resumeHere(page);
  };
  const st = () => page.evaluate(() => {
    const R = (e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map((v) => Math.round(v * 10) / 10).join(','); };
    const d = document.querySelector('.kit-dialogue');
    const cg = document.querySelector('.kit-cg');
    const line = Object.values(KIT_GAME.scenes).flatMap((s) => s.lines).find((l) => l.id === KIT.s.lineId);
    return { line: KIT.s.lineId, phase: GAME_REVEAL.phase, timer: !!GAME_REVEAL.timer, hidden: getComputedStyle(d).visibility === 'hidden', sceneHidden: getComputedStyle(document.querySelector('.kit-scene')).visibility === 'hidden',
      prose: document.querySelector('.kit-prose').textContent, text: line.text, seen: KIT.s.seen.has(line.id + '#' + KitValidate.hashLine(line)),
      cg: cg.hidden ? '' : cg.getAttribute('src').split('/').pop(), ports: document.querySelectorAll('.kit-portrait img').length,
      frame: R(d), bar: [...document.querySelectorAll('.kit-bar .kit-btn, .kit-bar .kit-sound')].map(R).join('|'), page: document.querySelector('.kit-page').textContent };
  });
  const waitPhase = (ph) => page.waitForFunction((p) => GAME_REVEAL.phase === p, ph, { timeout: 10000 }).catch(() => {});
  const tapPicture = () => page.mouse.click(Math.round(viewport.width / 2), Math.round(viewport.height * 0.3));
  const targets = [['c04-004', 'c04-005', 'c04-006', 'c04-misora-arrival.webp', '美空の登場'], ['c20-003', 'c20-004', 'c20-005', 'c20-misora-tears.webp', '涙'], ['c29h-011', 'c29h-012', 'c29h-013', 'c29h-misora-shadowed-smile.webp', '影の笑み'], ['c35-018', 'c35-019', 'c35-020', 'c35-misora-full-smile.webp', '満面の笑み']];
  for (const [prev, at, after, file, name] of targets) {
    section('本文枠を隠す演出：' + name + '（' + size + '）');
    await goTo(prev);
    const before = await st();
    await advance(page);
    await waitPhase('hidden');
    const h = await st();
    check(name + '：' + at + ' で一枚絵の準備ができてから、本文枠・話者名・「タップで進む」・場面名の札を隠す（立ち絵は重ねない）', h.line === at && h.phase === 'hidden' && h.hidden && h.sceneHidden && h.cg === file && h.ports === 0, JSON.stringify(h));
    check(name + '：本文枠を隠している間は本文を出さず、既読にもしない', h.prose !== h.text && !h.seen, JSON.stringify({ prose: h.prose.slice(0, 20), seen: h.seen }));
    check(name + '：本文枠を隠しても、本文枠と操作ボタンの位置・大きさは変わらない', h.frame === before.frame && h.bar === before.bar, before.frame + ' / ' + h.frame);
    await snap(page, 'reveal-' + viewport.width + '-' + at + '-hidden');
    await tapPicture();
    await page.waitForTimeout(100);
    const v = await st();
    check(name + '：絵をタップすると、同じ行（' + at + '）の本文枠を戻して本文を表示し、次の行へは進まない', v.line === at && v.phase === 'none' && !v.hidden && !v.sceneHidden && v.prose === v.text && v.seen && v.cg === file && v.frame === before.frame, JSON.stringify(v));
    await snap(page, 'reveal-' + viewport.width + '-' + at + '-shown');
    await advance(page); await settled(page);
    const n = await st();
    check(name + '：次の送りで ' + after + ' へ進み、同じ一枚絵の2行目では本文枠を隠さない', n.line === after && n.phase === 'none' && !n.hidden && n.cg === file && n.prose === n.text, JSON.stringify(n));
  }
  section('本文枠を隠す演出：キー・AUTO・既読SKIP・再開（' + size + '）');
  // 送りキー（Space）でも本文枠を戻すだけ
  await goTo('c20-003'); await advance(page); await waitPhase('hidden');
  await page.keyboard.press('Space'); await page.waitForTimeout(80);
  let k = await st();
  check('送りキー（Space）でも、同じ行の本文枠を戻すだけで次へ進まない', k.line === 'c20-004' && k.phase === 'none' && k.prose === k.text, JSON.stringify(k));
  // AUTO：絵が出てから約1秒で本文枠を戻し、そのあと AUTO の待ち時間で次の行へ
  await goTo('c29h-011');
  await clickText(page, 'AUTO');
  await page.waitForFunction(() => KIT.s.lineId === 'c29h-012', null, { timeout: 15000 });
  await waitPhase('hidden');
  const t0 = Date.now();
  check('AUTO：本文枠を隠している間は次の行へ進まない', (await st()).line === 'c29h-012');
  await waitPhase('none');
  const dt = Date.now() - t0;
  check('AUTO：絵が出てから約1秒で、同じ行の本文枠を戻す', dt >= 800 && dt <= 1600 && (await st()).line === 'c29h-012' && (await st()).prose === (await st()).text, String(dt));
  await page.waitForFunction(() => KIT.s.lineId === 'c29h-013', null, { timeout: 8000 }).catch(() => {});
  check('AUTO：本文を表示したあと、既存の待ち時間で次の行（c29h-013）へ進む（2行目は隠さない）', (await st()).line === 'c29h-013' && (await st()).phase === 'none');
  await clickText(page, 'AUTO');
  // AUTO 中に手で先に戻すと、残ったタイマーを取り消す
  await goTo('c35-018');
  await clickText(page, 'AUTO');
  await page.waitForFunction(() => KIT.s.lineId === 'c35-019', null, { timeout: 15000 });
  await waitPhase('hidden');
  await tapPicture(); await page.waitForTimeout(60);
  k = await st();
  check('AUTO 中に手で先に本文枠を戻すと、演出のタイマーは残らない', k.line === 'c35-019' && k.phase === 'none' && !k.timer && k.prose === k.text, JSON.stringify(k));
  await clickText(page, 'AUTO');
  // 隠している間は AUTO ボタンも隠れて押せない。元の位置を押すと、AUTO は切り替えず、同じ行の本文枠を戻すだけ（演出のタイマーは残らない）
  await goTo('c20-003');
  await clickText(page, 'AUTO');
  await page.waitForFunction(() => KIT.s.lineId === 'c20-004', null, { timeout: 15000 });
  await waitPhase('hidden');
  const autoBox = await page.evaluate(() => { const b = KIT.ui.autoBtn.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; });
  await page.mouse.click(autoBox.x, autoBox.y); await page.waitForTimeout(60);
  k = await st();
  check('隠している間に元の AUTO の位置を押すと、AUTO は切り替わらず、同じ行の本文枠を戻し、演出のタイマーは残らない', k.line === 'c20-004' && k.phase === 'none' && !k.timer && k.prose === k.text && (await page.evaluate(() => KIT.s.auto_on)), JSON.stringify(k));
  await page.evaluate(() => { if (KIT.s.auto_on) KIT.toggleAuto(); });
  check('そのあと AUTO を切ると、同じ行に留まる（操作不能にならない）', (await st()).phase === 'none' && !(await page.evaluate(() => KIT.s.auto_on)));
  // 既読SKIP：読んだ c20-003〜c20-005 を送り抜けても一拍を挟まない
  await goTo('c20-003');
  await page.evaluate(() => { window.__ph = []; const tick = () => { if (GAME_REVEAL.phase !== 'none' && !window.__ph.includes(KIT.s.lineId + ':' + GAME_REVEAL.phase)) window.__ph.push(KIT.s.lineId + ':' + GAME_REVEAL.phase); if (window.__phOn !== false) requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
  await clickText(page, '既読SKIP');
  await page.waitForFunction(() => !KIT.s.skip_on, null, { timeout: 30000 }).catch(() => {});
  if (await page.evaluate(() => KIT.s.skip_on)) await clickText(page, '既読SKIP');
  await settled(page); await page.waitForTimeout(150);
  const ph = await page.evaluate(() => window.__ph);
  k = await st();
  const order = await page.evaluate(() => Object.values(KIT_GAME.scenes).flatMap((s) => s.lines.map((l) => l.id)));
  check('既読SKIP：既読の対象行（c20-004）では一拍を省き、隠した状態・タイマーを後の行に残さない', ph.length === 0 && order.indexOf(k.line) > order.indexOf('c20-005') && k.phase === 'none' && !k.hidden && !k.timer, ph.join(' ') + ' ' + k.line);
  // 未読で止まったときは通常の送りと同じ（c35-019 は AUTO・タップで既読になったので、c36 側では未確認。ここでは新しい記録で確かめる）
  await page.evaluate((key) => { const raw = JSON.parse(localStorage.getItem(key)); raw.seen = raw.seen.filter((x) => !x.startsWith('c29h-012#')); localStorage.setItem(key, JSON.stringify(raw)); }, SAVE_KEY);
  await goTo('c29h-010');
  await advance(page); await settled(page);
  await clickText(page, '既読SKIP');
  await waitPhase('hidden');
  k = await st();
  check('既読SKIP が未読の対象行（c29h-012）で止まったときは、通常の送りと同じく本文枠を隠して絵を見せる', k.line === 'c29h-012' && k.phase === 'hidden' && !(await page.evaluate(() => KIT.s.skip_on)), JSON.stringify(k));
  // 隠している間に保存してリロード → つづきからは本文が読める状態
  await resumeHere(page);
  k = await st();
  check('隠している間の保存からも、つづきからは本文枠が見える状態で再開する（一拍を繰り返さない）', k.line === 'c29h-012' && k.phase === 'none' && !k.hidden && k.prose === k.text && k.cg === 'c29h-misora-shadowed-smile.webp', JSON.stringify(k));
  // タイトルへ往復しても、隠した状態を残さない（隠している間はタイトルのボタンも押せないので、キットの関数で移る）
  await goTo('c35-018'); await advance(page); await waitPhase('hidden');
  await page.evaluate(() => KIT.showTitle());
  await page.waitForFunction(() => KIT.s.screen === 'title');
  k = await st();
  check('隠している間にタイトルへ戻ると、隠した状態・タイマーを残さない', k.phase === 'none' && !k.timer && !(await page.evaluate(() => document.querySelector('.kit-play').classList.contains('game-reveal-hidden'))), JSON.stringify(k));
  await clickText(page, 'つづきから');
  await page.waitForFunction(() => KIT.s.screen === 'play');
  await settled(page);
  k = await st();
  check('タイトルから「つづきから」で、同じ行を本文枠が見える状態で再開する', k.line === 'c35-019' && k.phase === 'none' && !k.hidden && k.prose === k.text, JSON.stringify(k));
  // 画面サイズを変えても、本文枠の位置・大きさは通常どおりで、タップで戻せる
  await goTo('c20-003'); await advance(page); await waitPhase('hidden');
  await page.setViewportSize({ width: viewport.height, height: viewport.width });
  await page.waitForTimeout(150);
  await page.setViewportSize(viewport);
  await page.waitForTimeout(150);
  k = await st();
  check('隠している間に画面を回転すると、隠した状態を残さず、横向きに戻すと同じ行の本文枠が見える（次の行へは進まない）', k.line === 'c20-004' && k.phase === 'none' && !k.hidden && k.prose === k.text && !(await page.evaluate(() => KIT.s.rotated)), JSON.stringify(k));
  // 剛（c24-011）と幕切れ（c36-020）は本文枠を隠さない。幕切れは終了画面（c36-022）への流れを妨げず、タイトルへ移ったあとに画像を残さない
  await goTo('c24-010'); await advance(page); await settled(page);
  k = await st();
  check('剛（c24-011）は本文枠を隠さずに一枚絵を出す', k.line === 'c24-011' && k.phase === 'none' && !k.hidden && k.cg === 'c24-tsuyoshi-looming.webp' && k.prose === k.text, JSON.stringify(k));
  await advance(page); await settled(page);
  check('剛：c24-012 で広場の通常画面へ戻る', (await st()).cg === '' && (await st()).line === 'c24-012');
  await goTo('c36-019'); await advance(page); await settled(page);
  k = await st();
  check('幕切れ（c36-020）は一拍を足さず、最後の台詞と絵を同時に出す', k.line === 'c36-020' && k.phase === 'none' && !k.hidden && k.cg === 'c36-ending-leap.webp' && k.prose === k.text && k.ports === 0, JSON.stringify(k));
  await advance(page); await settled(page);
  check('幕切れ：最後の行（c36-021）まで同じ絵', (await st()).line === 'c36-021' && (await st()).cg === 'c36-ending-leap.webp');
  await snap(page, 'reveal-' + viewport.width + '-c36-021');
  await advance(page); await settled(page);
  k = await st();
  check('幕切れのあと：次の送りで終了画面（c36-022）へ進み、一枚絵を外して本文枠を隠さない', k.line === 'c36-022' && k.cg === '' && k.phase === 'none' && !k.hidden && k.ports === 0 && k.prose === k.text && (await page.evaluate(() => KIT.s.screen)) === 'play', JSON.stringify(k));
  await advance(page);
  await page.waitForFunction(() => KIT.s.screen === 'title', null, { timeout: 8000 }).catch(() => {});
  k = await st();
  check('終了画面のあとタイトルへ移り、一枚絵と演出の状態を残さない', (await page.evaluate(() => KIT.s.screen)) === 'title' && k.cg === '' && k.phase === 'none', JSON.stringify(k));
  // CG 鑑賞：14枚。ここで通った一枚絵は解放されている
  await clickText(page, 'CG鑑賞');
  const cards = await page.evaluate(() => [...document.querySelectorAll('.kit-cg-card')].map((b) => (b.classList.contains('locked') ? '-' : '+') + b.getAttribute('aria-label')));
  check('CG 鑑賞は14項目で、通った第5便の一枚絵（涙・剛・影の笑み・満面の笑み・幕切れ）は解放されている', cards.length === 14 && ['決勝のあと', '休日の駅前', '龍成との再戦'].every((t) => cards.includes('+' + t)) && cards.filter((t) => t === '+優勝インタビュー').length === 2, cards.join(' '));
  await clickText(page, '閉じる');
  await ctx.close();
}

// 一枚絵の読み込みに失敗しても、本文枠を隠したままにせず、本文を読んで進める（1つの画面サイズで確かめる）
async function revealLoadFailure(browser) {
  section('本文枠を隠す演出：一枚絵の読み込みに失敗したとき');
  const ctx = await browser.newContext({ viewport: DESKTOP });
  await ctx.route(/c20-misora-tears\.webp/, (route) => route.abort());
  const page = await ctx.newPage();
  page.on('pageerror', (e) => ERRORS.push('pageerror: ' + e.message));
  await page.goto(BASE + 'index.html');
  await page.waitForFunction(() => window.KIT && window.KIT.s);
  await page.evaluate(() => { KIT.s.speed = 0; });
  await clickText(page, 'はじめから');
  await page.evaluate(([key, at]) => { const raw = JSON.parse(localStorage.getItem(key)); raw.auto.at = at; localStorage.setItem(key, JSON.stringify(raw)); }, [SAVE_KEY, 'c20-003']);
  await page.reload();
  await page.waitForFunction(() => window.KIT && window.KIT.s);
  await clickText(page, 'つづきから');
  await page.waitForFunction(() => KIT.s.screen === 'play');
  await page.evaluate(() => { KIT.s.speed = 0; });
  await page.click('.kit-dialogue');
  await page.waitForFunction(() => KIT.s.lineId === 'c20-004' && GAME_REVEAL.phase === 'none' && !KIT_STAGE.pending, null, { timeout: 10000 }).catch(() => {});
  const k = await page.evaluate(() => ({ line: KIT.s.lineId, phase: GAME_REVEAL.phase, vis: getComputedStyle(document.querySelector('.kit-dialogue')).visibility, prose: document.querySelector('.kit-prose').textContent, errors: KIT_STAGE.errors.length }));
  check('読み込みに失敗したら、一拍を省いて本文を表示し、本文枠を隠したままにしない', k.line === 'c20-004' && k.phase === 'none' && k.vis === 'visible' && k.prose.length > 0 && k.errors > 0, JSON.stringify(k));
  await page.click('.kit-dialogue');
  check('読み込みに失敗したあとも、次の行へ進める', (await page.evaluate(() => KIT.s.lineId)) === 'c20-005');
  await ctx.close();
}

// スマートフォン表示のダブルタップ拡大の抑制（game.css の .kit-root { touch-action: manipulation }）。
// タッチ入力を有効にしたモバイル環境（isMobile・hasTouch）で、実際のタップ（touchscreen.tap）を短い間隔で続けて送る。
// ・ブラウザの拡大：visualViewport.scale を記録する（このエミュレーションでは、ピンチを含めてブラウザ側の拡大は起きないので、
//   拡大を止める設定がタップするすべての領域に効いていることを、要素とその祖先の touch-action で確かめる）
// ・連続タップの処理：1回のタップが1回の送りになること（取りこぼし・重複がない）、本文枠を隠した一枚絵の画面で、
//   1回目で本文枠を戻し、2回目で次の行へ進むこと。強制の待ち時間は足していない。
async function doubleTapGuard(browser, viewport) {
  const size = viewport.width + '×' + viewport.height;
  section('ダブルタップ拡大の抑制（タッチ入力・' + size + '）');
  const ctx = await browser.newContext({ viewport, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await openGame(ctx, { speedZero: true });
  const meta = await page.evaluate(() => document.querySelector('meta[name=viewport]').getAttribute('content'));
  check('viewport でピンチ拡大を禁止していない（user-scalable=no・maximum-scale を使わない）', !/user-scalable\s*=\s*(no|0)|maximum-scale/i.test(meta), meta);
  check('作品の CSS で拡大の全面禁止（touch-action: none）をしていない', !/touch-action\s*:\s*none/.test(fs.readFileSync(path.join(ROOT, 'game.css'), 'utf8')));
  // 拡大を止める設定が、タップする要素の祖先にあるか（touch-action は祖先との共通部分で決まる）
  const guarded = (pts) => page.evaluate((pts) => pts.map(([x, y, what]) => {
    const t = document.elementFromPoint(x, y);
    let e = t, ok = false, none = false;
    while (e && e !== document.documentElement) { const ta = getComputedStyle(e).touchAction; if (ta === 'manipulation') ok = true; if (ta === 'none') none = true; e = e.parentElement; }
    return { what, ok: ok && !none, tag: t ? (t.className || t.tagName) : '' };
  }), pts);
  const W = viewport.width, H = viewport.height;
  let g = await guarded([[W / 2, H * 0.3, 'タイトルの絵'], [W - 60, H - 40, 'タイトルのメニュー']]);
  check('タイトル画面：絵とメニューのどこをタップしても、ダブルタップ拡大を止める設定が効く', g.every((x) => x.ok), JSON.stringify(g));
  await page.getByRole('button', { name: 'はじめから', exact: true }).tap();
  await page.waitForFunction(() => KIT.s.screen === 'play');
  await page.evaluate(() => { KIT.s.speed = 0; window.__c = 0; document.addEventListener('click', () => window.__c++, true); });
  const box = await page.locator('.kit-dialogue').boundingBox();
  const dx = Math.round(box.x + box.width / 2), dy = Math.round(box.y + box.height / 2);
  const bar = await page.locator('.kit-bar').boundingBox();
  g = await guarded([[dx, dy, '本文枠'], [W / 2, 30, '画面の上（背景・立ち絵）'], [bar.x + 20, bar.y + bar.height / 2, 'ページ表示'], [bar.x + bar.width - 20, bar.y + bar.height / 2, '操作ボタン']]);
  check('作品画面：本文枠・背景・操作ボタンのどこをタップしても、ダブルタップ拡大を止める設定が効く', g.every((x) => x.ok), JSON.stringify(g));
  const st = () => page.evaluate(() => ({ line: KIT.s.lineId, scale: +visualViewport.scale.toFixed(3), phase: GAME_REVEAL.phase, clicks: window.__c, prose: document.querySelector('.kit-prose').textContent }));
  const goTo = (id) => page.evaluate((id) => { KIT.goLine(id, { jump: true }); }, id).then(() => settled(page));
  const order = await page.evaluate(() => Object.values(KIT_GAME.scenes).flatMap((s) => s.lines.map((l) => l.id)));
  // 本文枠の連続タップ：60ms 間隔で4回 → 4行進み、倍率は変わらない
  await goTo('c01-005');
  await page.evaluate(() => { window.__c = 0; });
  for (let i = 0; i < 4; i++) { await page.touchscreen.tap(dx, dy); await page.waitForTimeout(60); }
  await settled(page);
  let k = await st();
  check('本文枠を60ms 間隔で4回タップすると、ちょうど4行進む（取りこぼし・重複なし）', k.line === order[order.indexOf('c01-005') + 4] && k.clicks === 4, JSON.stringify(k));
  check('連続タップのあとも、ブラウザの表示倍率は1のまま', k.scale === 1, String(k.scale));
  // 文字の表示中のタップは即時表示、次のタップで送る
  await page.evaluate(() => { KIT.s.speed = 40; });
  await goTo('c01-002');
  await page.touchscreen.tap(dx, dy); await page.waitForTimeout(60);
  await page.touchscreen.tap(dx, dy); await page.waitForTimeout(60);
  await settled(page);
  await page.evaluate(() => { KIT.s.speed = 0; });
  k = await st();
  const full = await page.evaluate(() => Object.values(KIT_GAME.scenes).flatMap((s) => s.lines).find((l) => l.id === 'c01-003').text);
  check('文字の表示中に連続でタップすると、1回目で全文を出し、2回目で次の行へ進む', k.line === 'c01-003', JSON.stringify(k));
  await page.waitForFunction((t) => document.querySelector('.kit-prose').textContent.length > 0, full).catch(() => {});
  // 本文枠を隠した一枚絵の画面（c20-004）：絵を2回続けてタップ → 1回目で本文枠を戻し、2回目で次の行へ（重複して2行進まない）
  await goTo('c20-003');
  await page.touchscreen.tap(dx, dy);
  await page.waitForFunction(() => GAME_REVEAL.phase === 'hidden', null, { timeout: 10000 }).catch(() => {});
  g = await guarded([[W / 2, H * 0.3, '一枚絵の上'], [dx, dy, '隠した本文枠の位置']]);
  check('本文枠を隠した一枚絵の画面：絵と、隠した本文枠の位置のどちらをタップしても、ダブルタップ拡大を止める設定が効く', g.every((x) => x.ok), JSON.stringify(g));
  await page.evaluate(() => { window.__c = 0; });
  await page.touchscreen.tap(W / 2, Math.round(H * 0.3)); await page.waitForTimeout(60);
  k = await st();
  check('隠した画面の1回目のタップ：同じ行（c20-004）の本文枠を戻すだけで、次の行へ進まない', k.line === 'c20-004' && k.phase === 'none' && k.prose.length > 0, JSON.stringify(k));
  await page.touchscreen.tap(dx, dy); await page.waitForTimeout(60);
  await settled(page);
  k = await st();
  check('続けて2回目のタップ：次の行（c20-005）へ1行だけ進む（本文枠を戻した入力が重複して送られない）', k.line === 'c20-005' && k.clicks === 2 && k.scale === 1, JSON.stringify(k));
  // 隠した画面を、本文枠の位置で素早く2回タップ（60ms）しても、本文枠を戻す → 次の行 の順
  await goTo('c29h-011');
  await page.touchscreen.tap(dx, dy);
  await page.waitForFunction(() => GAME_REVEAL.phase === 'hidden', null, { timeout: 10000 }).catch(() => {});
  await page.touchscreen.tap(dx, dy); await page.waitForTimeout(60); await page.touchscreen.tap(dx, dy);
  await settled(page); await page.waitForTimeout(100);
  k = await st();
  check('隠した画面を素早く2回タップ：本文枠を戻してから1行だけ進む（c29h-013）。倍率は1のまま', k.line === 'c29h-013' && k.phase === 'none' && k.scale === 1, JSON.stringify(k));
  // 送りキー・選択肢・セーブ・タイトル
  await goTo('c01-005');
  await page.keyboard.press('Space');
  await settled(page);
  check('送りキー（Space）で1行進む', (await st()).line === order[order.indexOf('c01-005') + 1]);
  await goTo(G.scenes['practice-start'].lines.at(-1).id);
  await page.touchscreen.tap(dx, dy);
  await page.waitForFunction(() => KIT.s.choicesVisible, null, { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(80);
  await page.locator('.kit-choice').first().tap();
  await settled(page);
  check('選択肢をタップで選べる（選んだ先の最初の行へ進む）', (await st()).line === G.scenes[G.scenes['practice-start'].choices[0].to].lines[0].id, (await st()).line);
  await reveal(page, 'セーブ');
  await page.getByRole('button', { name: 'セーブ', exact: true }).tap();
  check('セーブをタップで開ける', await page.evaluate(() => document.querySelector('.kit-modal').open));
  g = await guarded([[W / 2, H / 2, 'セーブ画面']]);
  check('セーブ画面にも、ダブルタップ拡大を止める設定が効く', g.every((x) => x.ok), JSON.stringify(g));
  await page.getByRole('button', { name: '閉じる', exact: true }).tap();
  await page.getByRole('button', { name: 'AUTO', exact: true }).tap();
  check('AUTO をタップで入れられる', await page.evaluate(() => KIT.s.auto_on));
  await page.getByRole('button', { name: 'AUTO', exact: true }).tap();
  await reveal(page, 'タイトル');
  await page.getByRole('button', { name: 'タイトル', exact: true }).tap();
  await page.waitForFunction(() => KIT.s.screen === 'title', null, { timeout: 5000 }).catch(() => {});
  check('タイトルへタップで戻れ、倍率は1のまま', (await page.evaluate(() => KIT.s.screen)) === 'title' && (await st()).scale === 1);
  await ctx.close();
}

// 日和の立ち絵第6便（docs/03-assets-and-staging.md）：5-9 の両分岐と合流、大会の日の移動（ベンチ → 病院 → 片づけ）を実際に送り、
// 服装が指定どおりで、衣装の切り替えで体の位置・大きさが跳ねないこと、再開・既読SKIP で正しい服装が戻ること、旧素材を読み込まないことを確かめる。
async function hiyoriOutfitFlow(browser, viewport) {
  const size = viewport.width + '×' + viewport.height;
  section('日和の服装（第6便、' + size + '）');
  const ctx = await browser.newContext({ viewport });
  const old = [];
  ctx.on('request', (r) => { if (/hiyori-school-summer-bench/.test(r.url())) old.push(r.url()); });
  const page = await openGame(ctx, { speedZero: true });
  await clickText(page, 'はじめから');
  await settled(page);
  const goTo = async (id) => {
    await page.evaluate(([key, at]) => { const raw = JSON.parse(localStorage.getItem(key)); raw.auto.at = at; localStorage.setItem(key, JSON.stringify(raw)); }, [SAVE_KEY, id]);
    await resumeHere(page);
  };
  const hiyori = () => layoutNow(page).then((ls) => ls.find((l) => /^hiyori-/.test(l.file)));
  const shownState = () => page.evaluate(() => [...document.querySelectorAll('.kit-portrait img')].map((p) => p.getAttribute('src').split('/').pop()).join('+'));
  const want = (id) => page.evaluate((id) => { const st = KitValidate.stateAt(KIT_GAME, id); return ['left', 'right'].map((s) => st.portraits[s]).filter(Boolean).map((p) => KIT_GAME.assets.portraits[p.char][p.expr].split('/').pop()).join('+'); }, id);
  for (const pick of [0, 1]) {
    await goTo('c09-001');
    const wrong = []; const seen = [];
    for (let i = 0; i < 60; i++) {
      await settled(page); await waitPortraitLoaded(page);
      const id = (await show(page)).lineId; seen.push(id);
      if ((await shownState()) !== (await want(id))) wrong.push(id + ' ' + (await shownState()));
      if (id === 'c09e-008') break;
      if ((await show(page)).choices) await page.locator('.kit-choice').nth(pick).click(); else await advance(page);
    }
    check('5-9（' + (pick === 0 ? '飲み物' : '用具') + 'の分岐）：屋外はジャージ＋帽子、翌日の部室（c09e）はジャージ（ポニーテール）に切り替わる', seen.includes('c09e-008') && wrong.length === 0, wrong.slice(0, 3).join(' / '));
  }
  // 衣装の切り替えで体が跳ねない：同じ枠の5枚は同じ位置・大きさ
  const rects = [];
  for (const [id, file] of [['c14-009', 'hiyori-school-summer-trackpants-cap-normal.webp'], ['c18-017', 'hiyori-school-summer-trackpants-normal.webp'], ['cwinter-010', 'hiyori-jersey-normal.webp'], ['c27-009', 'hiyori-jersey-cap-normal.webp'], ['c22-016', 'hiyori-school-summer-normal.webp']]) {
    await goTo(id);
    const h = await hiyori();
    check(id + ' の保存から「つづきから」で、日和は ' + file + '（服装が戻る）', h && h.file === file, JSON.stringify(h && h.file));
    if (h) rects.push([id, h.slot, Math.round(h.left), Math.round(h.top), Math.round(h.width), Math.round(h.height), h]);
  }
  const lefts = rects.filter((r) => r[1] === 'left');
  check('日和の5枚は同じ枠で同じ位置・大きさ（衣装の切り替えで体が跳ねない）', lefts.length >= 4 && lefts.every((r) => r.slice(2, 6).join() === lefts[0].slice(2, 6).join()), JSON.stringify(rects.map((r) => r.slice(0, 6))));
  const h0 = lefts[0] && lefts[0][6];
  check('日和の顔と顎（元画像の上から約295pxまで）は本文枠の上、頭は画面内、足元は本文枠の後ろか画面の下', h0 && h0.top + 295 / 1280 * h0.height <= h0.dialogueTop && h0.top + 57 / 1280 * h0.height >= 0 && h0.top + 1246 / 1280 * h0.height >= h0.dialogueTop - 2, JSON.stringify(h0));
  // 大会の日：ベンチ（帽子あり）→ 病院（帽子なし）。髪は下ろしたまま
  await goTo('c18-016');
  const seq = [];
  for (let i = 0; i < 4; i++) { await advance(page); await settled(page); await waitPortraitLoaded(page); seq.push((await show(page)).lineId + ':' + ((await hiyori()) || {}).file); }
  check('大会の日の病院（c18-017〜）は、夏制服＋ジャージのズボン・帽子なし', seq.filter((x) => /c18-01[7-9]/.test(x)).every((x) => x.endsWith('hiyori-school-summer-trackpants-normal.webp')), seq.join(' '));
  // 既読SKIP：c14-002-p1〜c14-011 を読んで送り抜けても、止まった行の服装が指定どおり
  await goTo('c14-002-p1');
  for (let i = 0; i < 12; i++) await advance(page);
  await goTo('c14-002-p1');
  await clickText(page, '既読SKIP');
  await page.waitForFunction(() => !KIT.s.skip_on, null, { timeout: 30000 }).catch(() => {});
  if (await page.evaluate(() => KIT.s.skip_on)) await clickText(page, '既読SKIP');
  await settled(page); await waitPortraitLoaded(page);
  const end = (await show(page)).lineId;
  check('既読SKIP で送り抜けたあとも、止まった行（' + end + '）の立ち絵と服装が指定どおり', (await shownState()) === (await want(end)), await shownState());
  check('旧素材 hiyori-school-summer-bench.webp の読み込み要求がない', old.length === 0, old.join(' '));
  await ctx.close();
}

// 操作の状態表示と誤操作の防止（docs/04-system.md、game-ui.js）。全16か所の選択画面を実データから列挙し、各画面サイズで
// 選択肢の表示 → 確定 → 本文への復帰を実際に入力して確かめる。見た目の数値だけでなく、案内と入力の結果、表示と内部状態の一致を確かめる。
async function uiStateFlow(browser, viewport) {
  const size = viewport.width + '×' + viewport.height;
  const ctx = await browser.newContext({ viewport });
  const page = await openGame(ctx, { speedZero: true });
  await clickText(page, 'はじめから');
  await settled(page);
  const choicePoints = await page.evaluate(() => Object.entries(KIT_GAME.scenes).filter(([, s]) => s.choices).map(([k, s]) => ({ key: k, last: s.lines.at(-1).id, choices: s.choices.map((c) => ({ text: c.text, to: c.to })) })));
  const ui = () => page.evaluate(() => {
    const R = (e) => { const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; };
    const auto = document.querySelector('.kit-bar-buttons').children[0], skip = document.querySelector('.kit-bar-buttons').children[1];
    const choices = [...document.querySelectorAll('.kit-choice')];
    return { line: KIT.s.lineId, waiting: KIT.s.choicesVisible, uiWaiting: GAME_UI.waiting, next: document.querySelector('.kit-next').textContent, label: document.querySelector('.kit-dialogue').getAttribute('aria-label'),
      autoDisabled: auto.disabled, skipDisabled: skip.disabled, autoPressed: auto.getAttribute('aria-pressed'), skipPressed: skip.getAttribute('aria-pressed'), auto_on: KIT.s.auto_on, skip_on: KIT.s.skip_on,
      otherEnabled: [...document.querySelectorAll('.kit-bar-buttons > *')].slice(2).every((b) => !b.disabled),
      active: document.activeElement === document.body ? 'BODY' : (document.activeElement.className || document.activeElement.tagName),
      choices: choices.map((c) => ({ text: c.textContent, ...R(c), clip: c.scrollWidth > c.clientWidth + 1 || c.scrollHeight > c.clientHeight + 1, style: ['backgroundColor', 'borderTopColor', 'borderTopWidth', 'color', 'outlineStyle'].map((k) => getComputedStyle(c)[k]).join('|') })),
      box: choices.length ? R(document.querySelector('.kit-choices')) : null, dialogue: R(document.querySelector('.kit-dialogue')), scene: R(document.querySelector('.kit-scene')), bar: R(document.querySelector('.kit-bar')),
      vw: innerWidth, vh: innerHeight, hscroll: document.documentElement.scrollWidth > innerWidth };
  });
  const showChoices = async (last) => {
    await page.evaluate((id) => KIT.goLine(id, { jump: true }), last);
    await settled(page);
    await advance(page);
    await page.waitForFunction(() => KIT.s.choicesVisible, null, { timeout: 5000 }).catch(() => {});
  };
  section('選択画面（全' + choicePoints.length + 'か所、' + size + '）');
  check('選択画面は実データで16か所（1年目の夏の自主練を含む）', choicePoints.length === 16, String(choicePoints.length));
  const bad = [];
  let i = 0;
  for (const cp of choicePoints) {
    await showChoices(cp.last);
    const u = await ui();
    const problems = [];
    if (!u.waiting || !u.uiWaiting) problems.push('選択待ちでない');
    if (u.next !== '選択肢を選んでください' || !/選択肢を選んでください/.test(u.label)) problems.push('案内 ' + u.next + ' / ' + u.label);
    if (!u.autoDisabled || !u.skipDisabled || !u.otherEnabled) problems.push('操作ボタンの状態');
    if (u.choices.map((c) => c.text).join('|') !== cp.choices.map((c) => c.text).join('|')) problems.push('文言・順序');
    if (u.choices.some((c) => c.clip)) problems.push('文字の欠け');
    if (new Set(u.choices.map((c) => c.style)).size !== 1) problems.push('選択肢の見た目に差 ' + u.choices.map((c) => c.style).join(' / '));
    if (u.choices.some((c) => c.style.includes('rgb(232, 199, 122)'))) problems.push('通常時の金色の枠線');
    if (!u.box || u.box.t < 0 || u.box.l < 0 || u.box.r > u.vw || u.box.b > u.scene.t - 4) problems.push('選択肢が画面外か、場面名・本文枠に重なる ' + JSON.stringify(u.box));
    if (u.hscroll) problems.push('横スクロール');
    // 選択待ちに本文枠を押しても進まず、選択も確定しない
    await page.mouse.click(u.dialogue.l + u.dialogue.w / 2, u.dialogue.t + u.dialogue.h / 2);
    await page.mouse.click(u.dialogue.l + u.dialogue.w / 2, u.dialogue.t + u.dialogue.h / 2);
    const after = await ui();
    if (after.line !== cp.last || !after.waiting) problems.push('本文枠の連打で進んだ ' + after.line);
    // 選択肢を確定（交互に1つ目・2つ目）→ 選んだ先の最初の行で、案内と操作ボタンが戻る
    const pick = i % 2;
    await page.locator('.kit-choice').nth(pick).click();
    await settled(page);
    const back = await ui();
    const firstOf = await page.evaluate((to) => KIT_GAME.scenes[to].lines[0].id, cp.choices[pick].to);
    if (back.line !== firstOf || back.waiting || back.uiWaiting) problems.push('確定後の行 ' + back.line + '（期待 ' + firstOf + '）');
    if (back.next !== 'タップで進む ▾' || back.label !== '文章を進める' || back.autoDisabled || back.skipDisabled) problems.push('確定後に案内・操作ボタンが戻らない');
    if (problems.length) bad.push(cp.key + '：' + problems.join('、'));
    i++;
  }
  check('全16か所：選択待ちの案内・操作ボタン・文言と順序・欠け・同じ見た目（金色の枠なし）・画面内で本文枠に重ならない・本文枠の連打で進まない・確定後に戻る', bad.length === 0, bad.slice(0, 3).join(' / '));
  // 長い選択肢（「面会の案内を日和に任せ、外野の送球を見る」）
  await showChoices('c31d-002');
  let u = await ui();
  const long = u.choices.find((c) => c.text === '面会の案内を日和に任せ、外野の送球を見る');
  check('長い選択肢「面会の案内を日和に任せ、外野の送球を見る」も欠けずに画面内で、場面名・本文枠・操作ボタンに重ならない', long && !long.clip && long.l >= 0 && long.r <= u.vw && long.t >= 0 && long.b <= u.scene.t - 4, JSON.stringify(long));
  await snap(page, 'ui-choices-' + viewport.width);
  // 通常・ホバー・押下・キーボードのフォーカスを区別する（寸法は変えない）
  const cstyle = (n) => page.evaluate((n) => { const c = document.querySelectorAll('.kit-choice')[n]; const cs = getComputedStyle(c); const r = c.getBoundingClientRect(); return { bg: cs.backgroundColor, border: cs.borderTopColor, outline: cs.outlineStyle + ' ' + cs.outlineColor, rect: [r.left, r.top, r.width, r.height].map(Math.round).join(',') }; }, n);
  const normal = await cstyle(0);
  const b0 = await page.locator('.kit-choice').nth(0).boundingBox();
  await page.mouse.move(b0.x + 10, b0.y + 10);
  const hover = await cstyle(0);
  await page.mouse.down();
  const press = await cstyle(0);
  await page.mouse.move(2, 2); await page.mouse.up();
  check('選択肢：通常・ホバー・押下の見た目を区別し、寸法は変わらない', normal.bg !== hover.bg && hover.bg !== press.bg && normal.rect === hover.rect && hover.rect === press.rect, JSON.stringify({ normal, hover, press }));
  check('選択肢を押したまま外へ離すと確定しない（選択待ちのまま）', (await ui()).waiting && (await ui()).line === 'c31d-002');
  // キーボード：本文枠で Space → 選択肢 → 最初の選択肢へフォーカス（その Space では確定しない）→ Tab → Enter で確定
  await page.evaluate(() => KIT.goLine('c31d-002', { jump: true }));
  await settled(page);
  await page.focus('.kit-dialogue');
  await page.keyboard.press('Space');
  await page.waitForFunction(() => KIT.s.choicesVisible, null, { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(80);
  u = await ui();
  const focusRing = await page.evaluate(() => { const a = document.activeElement; return a.classList.contains('kit-choice') && a.matches(':focus-visible') && getComputedStyle(a).outlineStyle !== 'none'; });
  check('キーボードで選択肢を出すと最初の選択肢にフォーカスが移り、フォーカスの枠が見える（その入力では確定しない）', u.waiting && u.line === 'c31d-002' && focusRing, JSON.stringify({ active: u.active, waiting: u.waiting }));
  await snap(page, 'ui-choices-focus-' + viewport.width);
  await page.keyboard.press('Tab');
  const second = await page.evaluate(() => document.activeElement.textContent);
  await page.keyboard.press('Enter');
  await settled(page);
  u = await ui();
  check('Tab で2つ目の選択肢へ移り、Enter で確定できる（「' + second + '」）', second === '面会を最後まで案内する' && u.line === 'c31f-001' && !u.waiting, JSON.stringify({ second, line: u.line }));
  // 選択待ちで AUTO・既読SKIP を押しても作動しない。セーブは開け、閉じるとフォーカスが戻る
  await showChoices('c31d-002');
  await page.locator('.kit-bar-buttons > *').nth(1).click({ force: true }).catch(() => {});
  await page.locator('.kit-bar-buttons > *').nth(0).click({ force: true }).catch(() => {});
  await page.waitForTimeout(300);
  u = await ui();
  check('選択待ちに AUTO・既読SKIP を押しても作動せず、送りも選択も起きない', !u.auto_on && !u.skip_on && u.waiting && u.line === 'c31d-002' && u.autoPressed === 'false' && u.skipPressed === 'false', JSON.stringify(u));
  await clickText(page, 'セーブ');
  check('選択待ちでもセーブは開ける', await page.evaluate(() => document.querySelector('.kit-modal').open));
  await clickText(page, '閉じる');
  u = await ui();
  check('セーブを閉じると、選択待ちの表示と内部状態がそのまま（フォーカスはセーブのボタン、高さの小さい表示領域ではセーブを含むメニューのボタンへ戻る）', u.waiting && u.uiWaiting && u.next === '選択肢を選んでください' && u.active.includes('kit-btn'), JSON.stringify({ active: u.active, waiting: u.waiting }));
  await page.keyboard.press('Enter');
  const compactNow = await page.evaluate(() => !!(window.GAME_LAYOUT && GAME_LAYOUT.compact));
  check('操作ボタンにフォーカスがあるとき、Enter はそのボタンを押す（本文を送らない。高さの小さい表示領域ではメニューが開く）', (compactNow ? await page.evaluate(() => GAME_LAYOUT.menuOpen) : await page.evaluate(() => document.querySelector('.kit-modal').open)) && (await ui()).line === 'c31d-002', await page.evaluate(() => JSON.stringify([document.activeElement.className || document.activeElement.tagName, GAME_LAYOUT.menuOpen, document.querySelector('.kit-modal').open])));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(100);
  // 画面回転：選択待ちのまま縦向き → 横向きに戻すと、選択待ちの表示と内部状態が一致
  await page.setViewportSize({ width: viewport.height, height: viewport.width });
  await page.waitForTimeout(150);
  check('縦向きにすると回転の案内が出る', await page.evaluate(() => !document.querySelector('.kit-rotate').hidden));
  await page.setViewportSize(viewport);
  await page.waitForTimeout(150);
  u = await ui();
  check('横向きに戻すと、選択待ちの表示（案内・押せないボタン）と内部状態が一致したまま', u.waiting && u.uiWaiting && u.autoDisabled && u.skipDisabled && u.next === '選択肢を選んでください' && !(await page.evaluate(() => KIT.s.rotated)), JSON.stringify(u));
  // 保存から再開：選択肢の直前の行に戻り、案内は通常。送ると選択待ちになる
  await resumeHere(page);
  u = await ui();
  check('選択待ちで保存して再開すると、最後の行から通常の案内で始まり、AUTO・既読SKIP は押せる', u.line === 'c31d-002' && !u.waiting && u.next === 'タップで進む ▾' && !u.autoDisabled && !u.skipDisabled, JSON.stringify(u));
  await advance(page);
  await page.waitForFunction(() => KIT.s.choicesVisible, null, { timeout: 5000 }).catch(() => {});
  check('再開後に送ると、選択待ちの表示になる', (await ui()).uiWaiting && (await ui()).autoDisabled);
  // タイトルへ移ると戻る
  await clickText(page, 'タイトル');
  await page.waitForFunction(() => KIT.s.screen === 'title');
  u = await ui();
  check('選択待ちからタイトルへ移ると、選択待ちの表示を残さない', !u.uiWaiting && !u.autoDisabled && u.next === 'タップで進む ▾', JSON.stringify(u));
  await clickText(page, 'つづきから');
  await page.waitForFunction(() => KIT.s.screen === 'play');
  await settled(page);
  // 通知：「つづきから再開しました。」が本文枠・操作ボタンに重ならず、画面内に出る
  const toast = await page.evaluate(() => { const t = document.querySelector('.kit-toast').getBoundingClientRect(); const ov = (a, b) => !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
    return { shown: document.querySelector('.kit-toast').classList.contains('show'), inside: t.left >= 0 && t.right <= innerWidth && t.top >= 0, overlap: [document.querySelector('.kit-dialogue'), ...document.querySelectorAll('.kit-bar .kit-btn, .kit-bar .kit-sound')].some((e) => ov(t, e.getBoundingClientRect())) }; });
  check('通知（つづきから再開しました。）は画面内に出て、本文枠・操作ボタンに重ならない', toast.shown && toast.inside && !toast.overlap, JSON.stringify(toast));
  // AUTO・既読SKIP：作動中は色に加えて下地と下辺の線で示し、選択肢で止まると見た目も停止に戻る
  await page.evaluate(() => KIT.goLine('c29a-001', { jump: true }));
  for (let k = 0; k < 40 && (await page.evaluate(() => KIT.s.lineId)) !== 'c29a-003'; k++) await advance(page);
  await page.evaluate(() => KIT.goLine('c29a-001', { jump: true }));
  await settled(page);
  const skipBtn = page.locator('.kit-bar-buttons > *').nth(1);
  const bstyle = () => skipBtn.evaluate((b) => { const cs = getComputedStyle(b); return { bg: cs.backgroundColor, shadow: cs.boxShadow, color: cs.color, pressed: b.getAttribute('aria-pressed'), disabled: b.disabled, opacity: cs.opacity }; });
  const stopped = await bstyle();
  await skipBtn.click();
  const running = await bstyle();
  check('既読SKIP の作動中は aria-pressed="true" で、下地と下辺の線（色以外の手掛かり）が停止中と違う', running.pressed === 'true' && running.shadow !== stopped.shadow && running.bg !== stopped.bg, JSON.stringify({ stopped, running }));
  await page.waitForFunction(() => KIT.s.choicesVisible, null, { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(100);
  const halted = await bstyle();
  u = await ui();
  check('既読SKIP が選択肢で止まると、内部状態・aria-pressed・見た目がすべて停止（押せない状態）で、フォーカスもボタンに残らない', !u.skip_on && halted.pressed === 'false' && halted.shadow === stopped.shadow && halted.disabled && u.active === 'BODY', JSON.stringify({ halted, active: u.active }));
  await snap(page, 'ui-wait-buttons-' + viewport.width);
  await page.locator('.kit-choice').first().click();
  await settled(page);
  u = await ui();
  check('選んだあとは AUTO・既読SKIP が押せる状態に戻る（作動はしていない）', !u.autoDisabled && !u.skipDisabled && !u.skip_on && !u.auto_on);
  await ctx.close();
}

// タッチ操作：選択肢を出したタップのあとに連打・ダブルタップしても、選択も読み飛ばしも起きず、タップ後の強調が残らない
async function uiTouchFlow(browser) {
  section('選択画面のタッチ操作（844×390）');
  const ctx = await browser.newContext({ viewport: LANDSCAPE, isMobile: true, hasTouch: true });
  const page = await openGame(ctx, { speedZero: true });
  await page.getByRole('button', { name: 'はじめから', exact: true }).tap();
  await page.waitForFunction(() => KIT.s.screen === 'play');
  await page.evaluate(() => { KIT.s.speed = 0; KIT.goLine('c29a-003', { jump: true }); });
  await settled(page);
  const box = await page.locator('.kit-dialogue').boundingBox();
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.touchscreen.tap(x, y); await page.waitForTimeout(40); await page.touchscreen.tap(x, y); await page.waitForTimeout(40); await page.touchscreen.tap(x, y);
  await page.waitForTimeout(200);
  let k = await page.evaluate(() => ({ line: KIT.s.lineId, waiting: KIT.s.choicesVisible }));
  check('本文枠を3回連続でタップしても、選択肢を出すだけで、選択も次の本文への移動も起きない', k.line === 'c29a-003' && k.waiting, JSON.stringify(k));
  const c = page.locator('.kit-choice').nth(1);
  const st = (loc) => loc.evaluate((e) => { const cs = getComputedStyle(e); return cs.backgroundColor + '|' + cs.borderTopColor + '|' + cs.webkitTapHighlightColor; });
  const before = await st(page.locator('.kit-choice').nth(0));
  await c.tap();
  await settled(page);
  k = await page.evaluate(() => ({ line: KIT.s.lineId, waiting: KIT.s.choicesVisible }));
  check('選択肢のタップで確定し、選んだ先へ進む', k.line === 'c29c-001' && !k.waiting, JSON.stringify(k));
  check('選択肢と操作ボタンのブラウザのタップ強調色は消してある（押下の表示で代える）', before.endsWith('rgba(0, 0, 0, 0)'), before);
  // 既読SKIP をタップして選択肢で止まると、ボタンは停止の見た目で、フォーカス・強調が残らない
  await page.evaluate(() => { KIT.goLine('c29a-001', { jump: true }); for (let i = 0; i < 40 && KIT.s.lineId !== 'c29a-003'; i++) KIT.next(); KIT.goLine('c29a-001', { jump: true }); });
  await settled(page);
  await page.getByRole('button', { name: '既読SKIP', exact: true }).tap();
  await page.waitForFunction(() => KIT.s.choicesVisible, null, { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(150);
  k = await page.evaluate(() => { const b = document.querySelector('.kit-bar-buttons').children[1]; return { skip_on: KIT.s.skip_on, pressed: b.getAttribute('aria-pressed'), disabled: b.disabled, focused: document.activeElement === b, hl: getComputedStyle(b).webkitTapHighlightColor }; });
  check('タップした既読SKIP が選択肢で止まると、停止・押せない状態で、フォーカスとタップ強調が残らない（作動中に見えない）', !k.skip_on && k.pressed === 'false' && k.disabled && !k.focused && k.hl === 'rgba(0, 0, 0, 0)', JSON.stringify(k));
  await ctx.close();
}

// 既読SKIP と AUTO の切り替え（docs/04-system.md、game-ui.js）。キットの toggleAuto は既読SKIP の送りタイマーを止めず、
// 「SKIP開始→AUTO開始→AUTO停止→SKIP開始→SKIP停止」で古いタイマーが残り、止めても送り続け、入れ直すと速くなった。
// 内部フラグやボタンの表示だけでなく、送りタイマーの本数（setInterval の生成と解除を数える）と、停止後に待っても行が変わらないことを確かめる。
async function skipTimerFlow(browser, viewport, mode) {
  const size = viewport.width + '×' + viewport.height + '・' + mode;
  section('既読SKIP と AUTO の切り替え（' + size + '）');
  const ctx = await browser.newContext(mode === 'タッチ' ? { viewport, isMobile: true, hasTouch: true } : { viewport });
  await ctx.addInitScript(() => {
    const live = new Set();
    const si = window.setInterval, ci = window.clearInterval;
    window.setInterval = function (fn, ms, ...rest) { const id = si.call(window, fn, ms, ...rest); if (ms === 160) live.add(id); return id; };
    window.clearInterval = function (id) { live.delete(id); return ci.call(window, id); };
    window.__skipTimers = () => live.size;
  });
  const page = await openGame(ctx, { speedZero: true });
  const press = async (name) => {
    if (['タイトル', 'セーブ'].includes(name) && await page.evaluate(() => !!(window.GAME_LAYOUT && GAME_LAYOUT.compact && !GAME_LAYOUT.menuOpen && KIT.s.screen === 'play'))) {
      // 高さの小さい表示領域ではメニューの中。同じ入力の方法でメニューを開いてから押す
      const m = page.getByRole('button', { name: 'メニュー', exact: true });
      if (mode === 'タッチ') await m.tap(); else if (mode === 'キーボード') { await m.focus(); await page.keyboard.press('Enter'); } else await m.click();
    }
    const b = page.getByRole('button', { name, exact: true });
    if (mode === 'タッチ') await b.tap();
    else if (mode === 'キーボード') { await b.focus(); await page.keyboard.press('Enter'); }
    else await b.click();
  };
  await press('はじめから');
  await page.waitForFunction(() => KIT.s.screen === 'play');
  // c13（斎藤との接触）から夏の名簿まで既読にしておく
  await page.evaluate(() => { KIT.s.speed = 0; KIT.goLine('c13-001', { jump: true }); for (let i = 0; i < 80 && KIT.s.lineId !== 'csummer-019'; i++) KIT.next(); KIT.goLine('c13-001', { jump: true }); });
  const order = await page.evaluate(() => Object.values(KIT_GAME.scenes).flatMap((s) => s.lines.map((l) => l.id)));
  const st = () => page.evaluate(() => ({ line: KIT.s.lineId, skip: KIT.s.skip_on, auto: KIT.s.auto_on, timers: window.__skipTimers() }));
  const idx = (id) => order.indexOf(id);
  const still = async (ms) => { const a = await st(); await page.waitForTimeout(ms); const b = await st(); return { moved: idx(b.line) - idx(a.line), a, b }; };
  // 1回目の既読SKIP の速さ（800ms で進む行数）
  await press('既読SKIP');
  let a = await st(); await page.waitForTimeout(800); let b = await st();
  const rate1 = idx(b.line) - idx(a.line);
  check('既読SKIP を入れると送りタイマーは1本で、既読の行を送る', a.timers === 1 && rate1 > 0, JSON.stringify({ a, rate1 }));
  // SKIP開始 → AUTO開始 → AUTO停止 → SKIP開始 → SKIP停止
  await press('AUTO');
  a = await st();
  check('既読SKIP 中に AUTO を入れると、既読SKIP の送りタイマーも止まる（0本）', !a.skip && a.auto && a.timers === 0, JSON.stringify(a));
  await press('AUTO');
  let w = await still(2600);
  check('AUTO を切ったあと2.6秒待っても、行は変わらない（古い既読SKIP の送りが残らない）', w.moved === 0 && w.b.timers === 0 && !w.b.skip && !w.b.auto, JSON.stringify(w));
  await press('既読SKIP');
  a = await st(); await page.waitForTimeout(800); b = await st();
  const rate2 = idx(b.line) - idx(a.line);
  check('既読SKIP を入れ直しても送りタイマーは1本で、速さは1回目と変わらない', a.timers === 1 && rate2 <= rate1 + 1, JSON.stringify({ rate1, rate2, timers: a.timers }));
  await press('既読SKIP');
  w = await still(1500);
  check('既読SKIP を切ったあと1.5秒待っても、行は変わらない（見た目だけでなく送り自体が止まる）', w.moved === 0 && w.b.timers === 0 && !w.b.skip, JSON.stringify(w));
  // 開始・停止・AUTO との切り替えを繰り返しても、タイマーは増えず、速さも増えない
  await page.evaluate(() => KIT.goLine('c13-001', { jump: true }));
  for (let k = 0; k < 4; k++) { await press('既読SKIP'); await press('AUTO'); await press('AUTO'); await press('既読SKIP'); await press('既読SKIP'); }
  w = await still(1200);
  check('切り替えを4回繰り返して既読SKIP を切った状態で、待っても行は変わらず、タイマーは0本', w.moved === 0 && w.b.timers === 0 && !w.b.skip, JSON.stringify(w));
  await press('既読SKIP');
  a = await st();
  check('切り替えを繰り返したあと、既読SKIP は1本だけ動く', a.skip && a.timers === 1, JSON.stringify(a));
  a = await st(); await page.waitForTimeout(800); b = await st();
  const rate3 = idx(b.line) - idx(a.line);
  check('切り替えを繰り返しても、送る速さは増えない', rate3 <= rate1 + 1, JSON.stringify({ rate1, rate3 }));
  await press('既読SKIP');
  w = await still(1500);
  check('繰り返したあと既読SKIP を切っても、送りは止まる', w.moved === 0 && w.b.timers === 0, JSON.stringify(w));
  // 未読で止まる・選択待ち・タイトル・読込・回転
  await page.evaluate(() => KIT.goLine('csummer-010', { jump: true }));
  await press('既読SKIP');
  await page.waitForFunction(() => !KIT.s.skip_on, null, { timeout: 15000 }).catch(() => {});
  w = await still(1200);
  check('未読の行で既読SKIP が止まると、送りタイマーは0本で、待っても進まない', w.moved === 0 && w.b.timers === 0 && !w.b.skip, JSON.stringify(w));
  await page.evaluate(() => { KIT.goLine('c29a-001', { jump: true }); for (let i = 0; i < 40 && KIT.s.lineId !== 'c29a-003'; i++) KIT.next(); KIT.goLine('c29a-001', { jump: true }); });
  await press('既読SKIP');
  await page.waitForFunction(() => KIT.s.choicesVisible, null, { timeout: 15000 }).catch(() => {});
  w = await still(1200);
  check('選択待ちで既読SKIP が止まると、送りタイマーは0本で、AUTO・既読SKIP は押せない表示', w.moved === 0 && w.b.timers === 0 && (await page.evaluate(() => document.querySelector('.kit-bar-buttons').children[1].disabled)), JSON.stringify(w));
  await page.locator('.kit-choice').first().click();
  await page.evaluate(() => KIT.goLine('c13-001', { jump: true }));
  await press('既読SKIP');
  await press('タイトル');
  await page.waitForFunction(() => KIT.s.screen === 'title');
  check('既読SKIP 中にタイトルへ移ると、送りタイマーは0本', (await st()).timers === 0);
  await press('つづきから');
  await page.waitForFunction(() => KIT.s.screen === 'play');
  w = await still(1200);
  check('つづきから（読込）のあと、待っても勝手に進まない', w.moved === 0 && w.b.timers === 0, JSON.stringify(w));
  await press('既読SKIP');
  await page.setViewportSize({ width: viewport.height, height: viewport.width });
  await page.waitForTimeout(200);
  check('既読SKIP 中に縦向きにすると、送りタイマーは0本', (await st()).timers === 0 && !(await st()).skip);
  await page.setViewportSize(viewport);
  w = await still(1200);
  check('横向きに戻しても、勝手に進まない', w.moved === 0, JSON.stringify(w));
  await ctx.close();
}

// 大山の通常の練習着・試合用ユニフォーム（docs/03-assets-and-staging.md）：帽子の上の透明な余白の分だけ小さく見えていたので、通常の104%にした。
// 基準の2場面（斎藤との接触 c13-018、河本の証言 c11s-001）ほかで、頭と肩が相手と釣り合い、帽子が切れず、顎が本文枠の上にあることを確かめる。
async function oyamaScaleCheck(browser, viewport) {
  const size = viewport.width + '×' + viewport.height;
  section('大山の表示倍率（' + size + '）');
  const ctx = await browser.newContext({ viewport });
  const page = await openGame(ctx, { speedZero: true });
  await clickText(page, 'はじめから');
  await settled(page);
  const goTo = async (id) => {
    await page.evaluate(([key, at]) => { const raw = JSON.parse(localStorage.getItem(key)); raw.auto.at = at; localStorage.setItem(key, JSON.stringify(raw)); }, [SAVE_KEY, id]);
    await resumeHere(page);
  };
  // 描かれた範囲（元画像の上端・下端）：大山の通常2枚は 77〜1264px、相手は斎藤 17・河本 21・中田 33・田原 25・美空 28px から
  const TOP = { oyama: 77, shinjo: 17, kawamoto: 21, nakata: 33, tahara: 25, misora: 28 };
  for (const [id, partner] of [['c13-018', 'shinjo'], ['c11s-001', 'kawamoto'], ['c04-036', 'misora'], ['c18-pre-c', 'nakata'], ['c26-003', 'tahara'], ['c32i-004', 'tahara']]) {
    await goTo(id);
    const ls = await layoutNow(page);
    const o = ls.find((l) => /^oyama-(practice|game-uniform)-normal/.test(l.file));
    const q = ls.find((l) => l.file.startsWith(({ shinjo: 'saito' }[partner] || partner) + '-')); // 斎藤の立ち絵のファイル名は saito-（人物キーは shinjo のまま）
    const ratio = o && q ? o.height / q.height : 0;
    const headO = o && o.top + TOP.oyama / 1280 * o.height, headQ = q && q.top + TOP[partner] / 1280 * q.height;
    // 田原は練習着・試合用とも通常の92%（docs/03-assets-and-staging.md「5.5」）なので、大山（104%）は田原の約113%（81 / 71.8・172 / 152）
    const want = partner === 'tahara' ? [1.11, 1.15, '約113%'] : [1.03, 1.06, '約104%'];
    check(id + '：大山（' + (o && o.file) + '）は相手（' + partner + '）の' + want[2] + 'の大きさ', ratio > want[0] && ratio < want[1], ratio.toFixed(3));
    check(id + '：大山の帽子は画面内で、顎（元画像の上から約240px）は本文枠の上、頭の高さは相手と大きく違わない（画面の高さの6%以内）', o && headO >= 0 && o.top + 240 / 1280 * o.height <= o.dialogueTop && Math.abs(headO - headQ) <= o.vh * 0.06, JSON.stringify({ headO, headQ, chin: o && o.top + 240 / 1280 * o.height, frame: o && o.dialogueTop }));
    // 画像の枠は透明な余白を含むので、高さの小さい画面では枠同士は重なる。顔の範囲（元画像の横 330〜530px）が重ならないことを確かめる
    const face = (l) => [l.left + 330 / 859 * l.width, l.left + 530 / 859 * l.width];
    const fo = o && face(o), fq = q && face(q);
    check(id + '：大山と相手の顔は重ならない', fo && fq && (fo[1] <= fq[0] || fq[1] <= fo[0]), JSON.stringify({ fo, fq }));
  }
  // 専用の構図の差分（怒り）・冬の制服・松葉杖は一律に拡大しない
  await goTo('c10-022');
  const angry = (await layoutNow(page)).find((l) => l.file === 'oyama-practice-angry.webp');
  await goTo('c01-014');
  const winter = (await layoutNow(page)).find((l) => l.file === 'oyama-school-winter-normal.webp');
  const base = viewport.height <= 500 ? 1.65 : 0.78;
  check('冬の制服の大山は従来の大きさのまま（拡大しない）', winter && Math.abs(winter.height / winter.vh - base) < 0.01, winter && (winter.height / winter.vh).toFixed(3));
  check('怒りの大山は専用の大きさのまま（通常の104%を当てない）', angry && Math.abs(angry.height / angry.vh - (viewport.height <= 500 ? 1.2 : 0.78)) < 0.01, angry && (angry.height / angry.vh).toFixed(3));
  await ctx.close();
}

// 第7便（docs/03-assets-and-staging.md）：神条家の居間の美空（通常頭身の部屋着）と、美空の登場の一枚絵。
async function batch07Flow(browser, viewport) {
  const size = viewport.width + '×' + viewport.height;
  section('第7便：神条家の部屋着と美空の登場（' + size + '）');
  const ctx = await browser.newContext({ viewport });
  const page = await openGame(ctx, { speedZero: true });
  await clickText(page, 'はじめから');
  await settled(page);
  const goTo = async (id) => {
    await page.evaluate(([key, at]) => { const raw = JSON.parse(localStorage.getItem(key)); raw.auto.at = at; localStorage.setItem(key, JSON.stringify(raw)); }, [SAVE_KEY, id]);
    await resumeHere(page);
  };
  const shownState = () => page.evaluate(() => {
    const m = /url\("?([^"]+)"?\)/.exec(document.querySelector('.kit-bg').style.backgroundImage);
    const cg = document.querySelector('.kit-cg');
    return (m ? m[1].split('/').pop() : '') + '|' + (cg.hidden ? '' : cg.getAttribute('src').split('/').pop()) + '|' + [...document.querySelectorAll('.kit-portrait img')].map((p) => p.getAttribute('src').split('/').pop()).join('+');
  });
  // 美空の登場の一枚絵：未到達では解放せず、c04-005 で解放。c04-006 からの再開は本文枠が見える状態で同じ一枚絵
  await goTo('c04-004');
  check('美空の登場：c04-004（未到達）では CG 鑑賞に解放されていない', !(await page.evaluate(() => !!KIT.s.gallery['c04-misora-arrival'])));
  await goTo('c04-006');
  const st = await shownState();
  check('c04-006 の保存から「つづきから」で、本文枠が見える状態で同じ一枚絵（立ち絵なし）', st === 'hosho-field-bench.webp|c04-misora-arrival.webp|' && (await page.evaluate(() => GAME_REVEAL.phase)) === 'none' && (await page.evaluate(() => !!KIT.s.gallery['c04-misora-arrival'])), st);
  await advance(page); await advance(page); await settled(page); await waitPortraitLoaded(page);
  check('c04-008 で一枚絵を終え、その行の背景（ベンチ）と美空の通常の立ち絵へ戻る', (await show(page)).lineId === 'c04-008' && (await shownState()) === 'hosho-field-bench.webp||misora-game-uniform-normal.webp', await shownState());
  // 自宅3場面：開始・入退場・次の場面への移動を実際に送る
  for (const [from, to, name] of [['c17-006', 'c18-pre-b', '準決勝の前夜（夏の部屋着）'], ['c23-004', 'c24-001', '中田のファイル（冬の部屋着）'], ['c27-017', 'c28-001', '走者を置く練習（夏の部屋着）']]) {
    await goTo(from);
    const wrong = []; const seen = [];
    for (let i = 0; i < 40; i++) {
      await settled(page); await waitPortraitLoaded(page);
      const id = (await show(page)).lineId; seen.push(id);
      if ((await shownState()) !== (await expectedShown(page, id))) wrong.push(id + ' ' + (await shownState()));
      if (id === to) break;
      await advance(page);
    }
    check(name + '：' + from + ' から ' + to + ' まで、厳と美空の入退場と次の場面への移動が指定どおり', seen.includes(to) && wrong.length === 0, wrong.slice(0, 3).join(' / '));
  }
  // 再開と尺度：夏と冬は同じ位置・大きさ、顔（結び目から顎 約245px）は本文枠の上
  const rects = [];
  for (const [id, file] of [['c17-024', 'misora-loungewear-summer-normal.webp'], ['c23-012', 'misora-loungewear-winter-normal.webp'], ['c27-021', 'misora-loungewear-summer-normal.webp']]) {
    await goTo(id);
    const l = (await layoutNow(page)).find((x) => x.file === file);
    check(id + ' の保存から「つづきから」で、美空は ' + file + '（右）', l && l.slot === 'right', JSON.stringify(l && l.file));
    if (l) rects.push(l);
  }
  check('部屋着の夏と冬は同じ位置・大きさ（衣装の切り替えで体が跳ねない）', rects.length === 3 && rects.every((r) => ['left', 'top', 'width', 'height'].every((k) => Math.abs(r[k] - rects[0][k]) < 1)), JSON.stringify(rects.map((r) => [r.left, r.top, r.width, r.height])));
  const l0 = rects[0];
  const want = viewport.height <= 500 ? 1.55 : 0.73;
  check('部屋着は通常の美空の約94%（画面の高さの ' + want * 100 + '%）', l0 && Math.abs(l0.height / l0.vh - want) < 0.01, l0 && (l0.height / l0.vh).toFixed(3));
  check('部屋着の美空：髪の結び目（元画像の上から約12px）は画面内、顔と顎（約245px）は本文枠の上、足元は本文枠の後ろか画面の下', l0 && l0.top + 12 / 1280 * l0.height >= -1 && l0.top + 245 / 1280 * l0.height <= l0.dialogueTop && l0.top + 1264 / 1280 * l0.height >= l0.dialogueTop - 2, JSON.stringify(l0));
  await ctx.close();
}

// 回想の識別（docs/04-system.md、game-scene-label.js）。入る・途中・現在へ戻るを実際に送り、場面名の札と背景の色調だけが切り替わることを確かめる
async function flashbackFlow(browser, viewport, withTimers) {
  const size = viewport.width + '×' + viewport.height;
  section('回想の識別（' + size + '）');
  const ctx = await browser.newContext({ viewport });
  const page = await openGame(ctx, { speedZero: true });
  await clickText(page, 'はじめから');
  await settled(page);
  const goTo = async (id) => {
    await page.evaluate(([key, at]) => { const raw = JSON.parse(localStorage.getItem(key)); raw.auto.at = at; localStorage.setItem(key, JSON.stringify(raw)); }, [SAVE_KEY, id]);
    await resumeHere(page);
  };
  const fb = () => settled(page).then(() => page.waitForTimeout(60)).then(() => page.evaluate(() => {
    const R = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; };
    const sc = document.querySelector('.kit-scene'), d = document.querySelector('.kit-dialogue');
    const imgs = [...document.querySelectorAll('.kit-portrait img, .kit-cg, .kit-dialogue, .kit-bar')].map((e) => getComputedStyle(e).filter);
    return { line: KIT.s.lineId, label: sc.textContent, on: KIT.host.classList.contains('game-flashback'), bgFilter: getComputedStyle(document.querySelector('.kit-bg')).filter,
      othersPlain: imgs.every((f) => f === 'none'), scene: R(sc), dialogue: R(d), fits: sc.scrollWidth <= sc.clientWidth + 1, vw: innerWidth };
  }));
  const okOn = (s, label) => s.on && s.label === label && s.bgFilter !== 'none' && s.othersPlain && s.fits && s.scene.left >= 0 && s.scene.right <= s.vw && s.scene.top >= 0 && s.scene.bottom <= s.dialogue.top + 1;
  const okOff = (s) => !s.on && !/^回想/.test(s.label) && s.bgFilter === 'none';
  // 廊下の回想（c15-008〜c15-013）：入る→途中→戻る
  await goTo('c15-007');
  let s = await fb();
  check(size + '：c15-007（回想の前）は通常の表示', okOff(s) && s.label === '1年目・夏の県大会準々決勝｜北陵戦', JSON.stringify(s));
  await advance(page); s = await fb();
  check(size + '：c15-008 で回想に入る（札「回想｜名簿提出の前日｜校舎の廊下」、背景だけ色調。立ち絵・本文枠・ボタンは変えない。札は切れず、本文枠に重ならない）', s.line === 'c15-008' && okOn(s, '回想｜名簿提出の前日｜校舎の廊下'), JSON.stringify(s));
  for (let i = 0; i < 3; i++) await advance(page);
  s = await fb();
  check(size + '：回想の途中（' + s.line + '）も同じ表示', s.line === 'c15-011' && okOn(s, '回想｜名簿提出の前日｜校舎の廊下'), JSON.stringify(s));
  await advance(page); await advance(page); await advance(page); s = await fb();
  check(size + '：c15-014 で現在へ戻ると、札と色調を残さない', s.line === 'c15-014' && okOff(s) && s.label === '1年目・夏の県大会準々決勝｜北陵戦', JSON.stringify(s));
  // 回想の途中から再開・セーブ一覧
  await goTo('c15-010');
  s = await fb();
  check(size + '：回想の途中（c15-010）の保存から「つづきから」で、回想の表示が戻る', s.line === 'c15-010' && okOn(s, '回想｜名簿提出の前日｜校舎の廊下'), JSON.stringify(s));
  check(size + '：セーブ一覧の場面名も「回想｜名簿提出の前日｜校舎の廊下」', (await page.evaluate(() => KIT.describe({ at: 'c15-010' }))) === '回想｜名簿提出の前日｜校舎の廊下（10行目）' && (await page.evaluate(() => KIT.describe({ at: 'c15-014' }))) === '1年目・夏の県大会準々決勝｜北陵戦（14行目）');
  await clickText(page, 'タイトル');
  await page.waitForFunction(() => KIT.s.screen === 'title');
  check(size + '：回想の途中でタイトルへ戻ると、色調を残さない', !(await page.evaluate(() => KIT.host.classList.contains('game-flashback'))));
  await clickText(page, 'はじめから'); await settled(page); await page.waitForTimeout(100);
  s = await fb();
  check(size + '：はじめからで、回想の表示を残さない', s.line === 'c01-001' && okOff(s), JSON.stringify(s));
  // 場面全体の回想（美空の就任初日）と、ベンチの回想（北陵戦）
  await goTo('c11m-010'); s = await fb();
  check(size + '：美空の就任初日（c11m-010）は回想の表示', okOn(s, '回想｜美空の就任初日｜河本の在学中'), JSON.stringify(s));
  await goTo('c11m-029'); await advance(page); s = await fb();
  check(size + '：c11m-029 の次（' + s.line + '）で現在へ戻る', s.line === 'c11p-001' && okOff(s), JSON.stringify(s));
  await goTo('c17-001'); s = await fb();
  check(size + '：c17-001 は通常の表示', okOff(s), JSON.stringify(s));
  await advance(page); s = await fb();
  check(size + '：c17-002 で回想（北陵戦）に入る', s.line === 'c17-002' && okOn(s, '回想｜北陵戦のベンチ'), JSON.stringify(s));
  if (withTimers) {
    // AUTO：回想に入り、現在へ戻るまで自動で送る
    await goTo('c17-001');
    await clickText(page, 'AUTO');
    await page.waitForFunction(() => KIT.s.lineId === 'c17-004', null, { timeout: 30000 }).catch(() => {});
    s = await fb();
    check(size + '：AUTO で回想の途中（c17-004）も回想の表示', s.line === 'c17-004' && okOn(s, '回想｜北陵戦のベンチ'), JSON.stringify(s));
    await page.waitForFunction(() => KIT.s.lineId === 'c17-007', null, { timeout: 30000 }).catch(() => {});
    await clickText(page, 'AUTO');
    s = await fb();
    check(size + '：AUTO で現在へ戻ると（c17-007）、札と色調を残さない', s.line === 'c17-007' && okOff(s), JSON.stringify(s));
    // 既読SKIP：既読の回想を通り抜け、未読で止まる。途中で残らない
    await page.evaluate(() => { KIT.goLine('c17-001', { jump: true }); for (let i = 0; i < 12; i++) KIT.next(); KIT.goLine('c17-001', { jump: true }); });
    await settled(page);
    await clickText(page, '既読SKIP');
    await page.waitForFunction(() => !KIT.s.skip_on, null, { timeout: 15000 }).catch(() => {});
    s = await fb();
    check(size + '：既読SKIP で回想を通り抜けて止まると（' + s.line + '）、札と色調を残さない', !(await page.evaluate(() => KIT.s.skip_on)) && okOff(s), JSON.stringify(s));
  }
  await ctx.close();
}

// 「次の選択肢まで」（docs/04-system.md、game-nextchoice.js）。既読の行だけを進め、未読の行・選択肢・作品の最後の行で止まる
const NC = '次の選択肢まで（既読の文章だけを進めます）';
const ncPress = async (page) => { await reveal(page, NC); return page.getByRole('button', { name: NC, exact: true }).click({ force: true }); };
const ncState = (page) => settled(page).then(() => page.evaluate(() => {
  const s = KIT.s; const key = (id) => { const l = KIT.byId.get(id).line; return id + '#' + KitValidate.hashLine(l); };
  const st = KitValidate.stateAt(KIT_GAME, s.lineId); const ap = KIT_STAGE.applied || {};
  const pp = (p) => (p ? p.char + '/' + p.expr : '');
  return { line: s.lineId, screen: s.screen, choices: s.choicesVisible, auto: s.auto_on, skip: s.skip_on, skipTimer: !!s.skipTimer, disabled: KIT.ui.nextChoiceBtn.disabled,
    flags: JSON.stringify(s.flags), gallery: Object.keys(s.gallery).filter((k) => s.gallery[k]).sort().join(','), saved: JSON.parse(localStorage.getItem('kit:novelgame02-koshien:v1')).auto,
    prose: document.querySelector('.kit-prose').textContent, text: KIT.byId.get(s.lineId).line.text, readNow: s.seen.has(key(s.lineId)), runs: GAME_NEXT_CHOICE.runs,
    shownOk: !KIT_STAGE.pending && (ap.bg || null) === (st.bg || null) && (ap.cg || null) === (st.cg || null) && pp(ap.portraits && ap.portraits.left) === pp(st.portraits.left) && pp(ap.portraits && ap.portraits.right) === pp(st.portraits.right),
    reveal: GAME_REVEAL.phase, revealHidden: KIT.ui.play.classList.contains('game-reveal-hidden'), flashback: KIT.host.classList.contains('game-flashback'), scene: document.querySelector('.kit-scene').textContent };
}));
// 指定の範囲（行 ID の並び順）を既読にする。all のときは全行
const markRead = (page, from, to, only) => page.evaluate(([a, b, o]) => {
  const ids = [...KIT.byId.keys()];
  if (o) KIT.s.seen = new Set(); const i = a ? ids.indexOf(a) : 0; const j = b ? ids.indexOf(b) : ids.length - 1;
  for (const id of ids.slice(i, j + 1)) KIT.s.seen.add(id + '#' + KitValidate.hashLine(KIT.byId.get(id).line));
  KIT.persist();
}, [from, to, !!only]);
async function nextChoiceFlow(browser, viewport, full) {
  const size = viewport.width + '×' + viewport.height;
  section('次の選択肢まで（' + size + '）');
  const ctx = await browser.newContext({ viewport });
  const page = await openGame(ctx, { speedZero: true });
  await clickText(page, 'はじめから');
  await settled(page);
  const goTo = async (id, flags) => {
    await page.evaluate(([key, at, f]) => { const raw = JSON.parse(localStorage.getItem(key)); raw.auto.at = at; if (f) raw.auto.flags = f; localStorage.setItem(key, JSON.stringify(raw)); }, [SAVE_KEY, id, flags || null]);
    await resumeHere(page);
  };
  // 配置：操作ボタンの列に収まり、本文枠・ほかのボタン・ページ表示に重ならない。横スクロールなし
  if (await page.evaluate(() => !!(window.GAME_LAYOUT && GAME_LAYOUT.compact))) {
    // 高さの小さい表示領域：「次の選択肢まで」はメニューの中（game-layout.js）。メニューを開くと画面内で読めて押せ、表の行は AUTO・既読SKIP・メニュー
    await reveal(page, NC);
    const inMenu = await page.evaluate(() => { const b = KIT.ui.nextChoiceBtn, r = b.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { panel: !!b.closest('.game-menu-panel'), inside: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight, h: r.height, fits: b.scrollWidth <= b.clientWidth + 1, top: top === b || b.contains(top), order: [...document.querySelectorAll('.kit-bar-buttons > *')].map((e) => e.textContent).join('|') }; });
    await page.keyboard.press('Escape');
    check(size + '：「次の選択肢まで」はメニューの中にあり、開くと画面内で読めて押せる（高さ 44px）。表の行は AUTO・既読SKIP・メニュー', inMenu.panel && inMenu.inside && inMenu.fits && inMenu.top && inMenu.h >= 44 && inMenu.order === 'AUTO|既読SKIP|メニュー', JSON.stringify(inMenu));
  } else {
    const lay = await page.evaluate(() => {
      const R = (e) => e.getBoundingClientRect();
      const b = R(KIT.ui.nextChoiceBtn), bar = R(document.querySelector('.kit-bar')), d = R(document.querySelector('.kit-dialogue')), pg = R(document.querySelector('.kit-page'));
      const others = [...document.querySelectorAll('.kit-bar-buttons > *')].filter((e) => e !== KIT.ui.nextChoiceBtn).map(R);
      const hit = (a, c) => a.left < c.right - 0.5 && c.left < a.right - 0.5 && a.top < c.bottom - 0.5 && c.top < a.bottom - 0.5;
      return { inside: b.left >= 0 && b.right <= innerWidth && b.top >= bar.top - 0.5 && b.bottom <= bar.bottom + 0.5 && b.bottom <= innerHeight, h: b.height, fits: KIT.ui.nextChoiceBtn.scrollWidth <= KIT.ui.nextChoiceBtn.clientWidth + 1,
        overlap: others.some((o) => hit(b, o)) || hit(b, pg) || hit(b, d), noHScroll: document.documentElement.scrollWidth <= innerWidth, order: [...document.querySelectorAll('.kit-bar-buttons > *')].map((e) => e.textContent).join('|'), dialogueH: d.height, leftOfButtons: b.left >= pg.right && b.right < R(document.querySelector('.kit-bar-buttons')).left };
    });
    check(size + '：「次の選択肢まで」は下の列の左（ページ表示の右）に収まり、文字が切れず、ほかの表示に重ならない。右の操作ボタンの列は元のまま', lay.inside && lay.fits && !lay.overlap && lay.noHScroll && lay.h >= 36 && /^AUTO\|既読SKIP\|セーブ\|タイトル\|/.test(lay.order) && lay.leftOfButtons, JSON.stringify(lay));
  }
  // 既読がない：押せない。押しても進まない
  let s = await ncState(page);
  check(size + '：既読がない最初の行では押せない状態', s.line === 'c01-001' && s.disabled, JSON.stringify(s));
  await advance(page); await ncPress(page); await page.waitForTimeout(300); s = await ncState(page);
  check(size + '：既読がないまま押しても読み飛ばさない（c01-002 のまま）', s.line === 'c01-002' && s.runs === 0, JSON.stringify(s));
  // 未読の行で止まる：c01-001〜c01-010 を既読にして c01-003 から
  await markRead(page, 'c01-001', 'c01-010');
  await goTo('c01-003'); s = await ncState(page);
  check(size + '：既読の行（c01-003）では押せる', !s.disabled, JSON.stringify(s));
  await ncPress(page); s = await ncState(page);
  check(size + '：最初の未読の行（c01-011）で止まり、通常どおり本文を表示する', s.line === 'c01-011' && s.prose === s.text && s.shownOk && !s.choices, JSON.stringify(s));
  check(size + '：止まった未読の行では押せない状態。次の未読（c01-012）は既読にしない', s.disabled && !(await page.evaluate(() => KIT.s.seen.has('c01-012#' + KitValidate.hashLine(KIT.byId.get('c01-012').line)))), JSON.stringify(s));
  check(size + '：止まった位置を保存する（つづきからの位置）', s.saved && s.saved.at === 'c01-011', JSON.stringify(s.saved));
  await page.waitForTimeout(1500);
  check(size + '：止まったあと、自動では進まない', (await ncState(page)).line === 'c01-011');
  // 連打・ダブルクリック・キーの押しっぱなし：1回分だけ。未読の行（c01-011）の前後を既読にして、止まった未読の行を2回目で飛ばさないことを確かめる
  const sandwich = async () => { await markRead(page, 'c01-001', 'c01-020', true); await page.evaluate(() => { KIT.s.seen = new Set([...KIT.s.seen].filter((k) => !k.startsWith('c01-011#'))); KIT.persist(); }); };
  await sandwich();
  await goTo('c01-003');
  await reveal(page, NC);
  await page.getByRole('button', { name: NC, exact: true }).dblclick();
  await page.getByRole('button', { name: NC, exact: true }).click({ force: true }).catch(() => {});
  await page.waitForTimeout(200); s = await ncState(page);
  check(size + '：ダブルクリック・連打でも未読の行（c01-011）で止まり、後ろの既読の行へ進まない（実行は1回。止まった未読の行では押せない）', s.line === 'c01-011' && s.runs === 1 && s.disabled, JSON.stringify(s));
  await sandwich();
  await goTo('c01-003');
  await reveal(page, NC);
  await page.getByRole('button', { name: NC, exact: true }).focus();
  for (let i = 0; i < 6; i++) await page.keyboard.down('Enter'); // 2回目以降は押しっぱなし（repeat）
  await page.keyboard.up('Enter');
  await page.waitForTimeout(200); s = await ncState(page);
  check(size + '：キーボード（フォーカスして Enter の押しっぱなし）でも1回だけ実行し、c01-011 で止まる', s.line === 'c01-011' && s.runs === 1, JSON.stringify(s));
  // 選択肢で止まる（自動では選ばない）
  await markRead(page, 'c01-001', 'c02-017');
  await goTo('c01-005');
  const flags0 = (await ncState(page)).flags;
  await ncPress(page); s = await ncState(page);
  check(size + '：次の選択肢（練習へ交ざる）で止まり、選択肢を出す', s.line === 'c02-017' && s.choices && s.disabled, JSON.stringify(s));
  await page.waitForTimeout(1500); s = await ncState(page);
  check(size + '：選択肢は自動で選ばない（待っても選択待ちのまま、フラグも変わらない）', s.choices && s.flags === flags0 && s.line === 'c02-017', JSON.stringify(s));
  await page.locator('.kit-choice').first().click(); s = await ncState(page);
  check(size + '：止まったあとの選択肢は通常どおり選べる', !s.choices && s.line !== 'c02-017', JSON.stringify(s));
  // AUTO・既読SKIP の作動中に押すと、両方を止める（そのあと自動で進まない）
  await markRead(page, 'c01-001', 'c01-010', true);
  await goTo('c01-003');
  await clickText(page, 'AUTO');
  await ncPress(page); s = await ncState(page);
  await page.waitForTimeout(2500);
  check(size + '：AUTO の作動中に押すと AUTO を止め、止まった行から自動で進まない', s.line === 'c01-011' && !s.auto && (await ncState(page)).line === 'c01-011', JSON.stringify(s));
  await markRead(page, 'c01-001', 'c01-010', true);
  await goTo('c01-003');
  await clickText(page, '既読SKIP');
  await ncPress(page).catch(() => {});
  await page.waitForTimeout(1200); s = await ncState(page);
  check(size + '：既読SKIP の作動中に押しても、送りが重ならず未読の行（c01-011）で止まり、既読SKIP は止まる', s.line === 'c01-011' && !s.skip && !s.skipTimer, JSON.stringify(s));
  if (full) {
    // 作品の最後：最後の行で止まり、終わりの処理（タイトルへ）はしない
    await markRead(page, 'c36-001', null);
    await goTo('c36-003'); await ncPress(page); s = await ncState(page);
    const lastId = await page.evaluate(() => [...KIT.byId.keys()].pop());
    await page.waitForTimeout(800);
    check(size + '：作品の最後の行（' + lastId + '）で止まり、タイトルへは移らない。最後の行では押せない', s.line === lastId && s.screen === 'play' && s.disabled && (await ncState(page)).screen === 'play', JSON.stringify(s));
    // 一枚絵の導入：未読なら導入を省かずに止まる。既読なら通り抜けて、隠した状態を残さない
    await page.evaluate(() => { KIT.s.seen = new Set([...KIT.s.seen].filter((k) => !k.startsWith('c20-004#'))); KIT.persist(); });
    await markRead(page, 'c20-001', 'c20-003');
    await goTo('c20-001'); await ncPress(page);
    await page.waitForFunction(() => GAME_REVEAL.phase === 'hidden', null, { timeout: 8000 }).catch(() => {});
    s = await ncState(page);
    check(size + '：未読の一枚絵の導入（c20-004）で止まり、導入（本文枠を隠して絵を見せる）を省かない', s.line === 'c20-004' && s.reveal === 'hidden' && s.revealHidden && s.disabled && !s.readNow, JSON.stringify(s));
    await page.evaluate(() => KIT.next()); s = await ncState(page);
    check(size + '：導入のあと、次の入力で同じ行の本文を出す（通常の送りと同じ）', s.line === 'c20-004' && s.reveal === 'none' && s.prose === s.text, JSON.stringify(s));
    await markRead(page, 'c20-001', 'c20-020');
    await goTo('c20-002'); await ncPress(page); s = await ncState(page);
    check(size + '：既読の一枚絵の導入は通り抜け、止まった行（' + s.line + '）に隠した状態・タイマーを残さない', s.reveal === 'none' && !s.revealHidden && s.shownOk && s.line !== 'c20-004', JSON.stringify(s));
    // 回想：通り抜けたあと現在の行で止まると、札と色調を残さない。回想の途中で止まると回想の表示
    await page.evaluate(() => { KIT.s.seen = new Set([...KIT.s.seen].filter((k) => !/^c15-(010|014)#/.test(k))); KIT.persist(); });
    await markRead(page, 'c15-001', 'c15-009');
    await goTo('c15-003'); await ncPress(page); s = await ncState(page);
    check(size + '：回想の途中の未読の行（c15-010）で止まると、回想の表示', s.line === 'c15-010' && s.flashback && s.scene === '回想｜名簿提出の前日｜校舎の廊下', JSON.stringify(s));
    await markRead(page, 'c15-010', 'c15-013');
    await goTo('c15-009'); await ncPress(page); s = await ncState(page);
    check(size + '：回想を通り抜けて現在の未読の行（c15-014）で止まると、札と色調を残さない', s.line === 'c15-014' && !s.flashback && !/^回想/.test(s.scene) && s.shownOk, JSON.stringify(s));
  }
  await ctx.close();
}

// 経路（フラグ）ごとに、通常の送りと同じ位置・フラグ・一枚絵の解放になる
async function nextChoiceRoutes(browser, viewport) {
  section('次の選択肢まで：経路と通常の送りの比較（' + viewport.width + '×' + viewport.height + '）');
  const cases = [
    ['ryusei-prepared の先頭（準備あり）', 'ryusei-prepared', { ryuseiPrep: true }],
    ['ryusei-unprepared の先頭（準備なし → 立て直しの選択）', 'ryusei-unprepared', {}],
    ['ryusei-recovered の先頭（立て直しあり）', 'ryusei-recovered', { ryuseiRecovery: true }],
    ['ryusei-unrecovered の先頭（どちらもなし → 敗退の経路）', 'ryusei-unrecovered', {}],
    ['aotake-unprepared の先頭（準決勝の立て直しの選択へ）', 'aotake-unprepared', { ryuseiPrep: true, konanPrep: true }],
    ['teirei-recovered の先頭（決勝・立て直しあり）', 'teirei-recovered', { ryuseiPrep: true, konanPrep: true, aotakePrep: true, teireiRecovery: true }],
  ];
  for (const [name, scene, flags] of cases) {
    const results = [];
    for (const mode of ['next-choice', 'normal']) {
      const ctx = await browser.newContext({ viewport });
      const page = await openGame(ctx, { speedZero: true });
      await clickText(page, 'はじめから'); await settled(page);
      await markRead(page, null, null);
      await page.evaluate(([key, sc, f]) => { const raw = JSON.parse(localStorage.getItem(key)); raw.auto.at = KIT_GAME.scenes[sc].lines[0].id; raw.auto.flags = Object.assign({}, raw.auto.flags, f); raw.gallery = {}; localStorage.setItem(key, JSON.stringify(raw)); }, [SAVE_KEY, scene, flags]);
      await resumeHere(page);
      if (mode === 'next-choice') { await ncPress(page); }
      else {
        // 通常の送り：1行ずつ next。一枚絵の導入（既読でも通常の送りでは一拍ある）は、絵が出るのを待ってから同じ入力で本文を出す
        await page.evaluate(async () => {
          let last = KIT.s.lineId;
          for (let i = 0; i < 20000 && KIT.s.screen === 'play' && !KIT.s.choicesVisible; i++) {
            while (GAME_REVEAL.phase === 'waiting' || KIT_STAGE.pending) await new Promise((r) => setTimeout(r, 20));
            if (GAME_REVEAL.phase === 'none') last = KIT.s.lineId;
            KIT.next();
          }
          window.__last = KIT.s.screen === 'play' ? KIT.s.lineId : last;
        });
        if (await page.evaluate(() => KIT.s.screen !== 'play')) await page.evaluate(() => KIT.goLine(window.__last, { jump: true, instant: true }));
      }
      const s = await ncState(page);
      results.push(s);
      if (mode === 'next-choice') {
        await resumeHere(page);
        const r = await ncState(page);
        check(name + '：止まった位置で保存され、つづきから同じ行・フラグで再開する', r.line === s.line && r.flags === s.flags, s.line + ' / ' + r.line);
      }
      await ctx.close();
    }
    const [a, b] = results;
    check(name + '：通常の送りと同じ位置（' + a.line + (a.choices ? '・選択肢' : '') + '）・フラグ・一枚絵の解放・画面の状態', a.line === b.line && a.choices === b.choices && a.flags === b.flags && a.gallery === b.gallery && a.shownOk, JSON.stringify({ a: [a.line, a.choices, a.flags, a.gallery], b: [b.line, b.choices, b.flags, b.gallery] }));
  }
}

// 場面案内（docs/04-system.md、game-scene-label.js）。行ごとの案内（場面の表示名＋途中の切り替え）を、作品データから求めて画面と照らす
const SCENE_SW = (() => { const w = { KIT_GAME: G }; new Function('window', fs.readFileSync(path.join(ROOT, 'game-scene-label.js'), 'utf8'))(w); return w.GAME_SCENE_SWITCHES; })();
const GUIDE = (() => {
  const at = Object.fromEntries(SCENE_SW.map((s) => [s.at, s])); const label = {}, fb = {}, prev = {};
  let last = null;
  for (const k of Object.keys(G.scenes)) { let lab = G.scenes[k].title, f = false; for (const l of G.scenes[k].lines) { if (at[l.id]) { lab = at[l.id].label; f = !!at[l.id].flashback; } label[l.id] = lab; fb[l.id] = f; prev[l.id] = last; last = l.id; } }
  return { label, fb, prev };
})();
async function sceneGuideFlow(browser, viewport, allSwitches) {
  const size = viewport.width + '×' + viewport.height;
  section('場面案内（' + size + '）');
  const ctx = await browser.newContext({ viewport });
  const page = await openGame(ctx, { speedZero: true });
  await clickText(page, 'はじめから');
  await settled(page);
  const goTo = async (id) => {
    await page.evaluate(([key, at]) => { const raw = JSON.parse(localStorage.getItem(key)); raw.auto.at = at; localStorage.setItem(key, JSON.stringify(raw)); }, [SAVE_KEY, id]);
    await resumeHere(page);
  };
  const guide = () => settled(page).then(() => page.waitForTimeout(60)).then(() => page.evaluate(() => {
    const R = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; };
    const sc = document.querySelector('.kit-scene'), d = document.querySelector('.kit-dialogue'), bar = document.querySelector('.kit-bar'), ch = document.querySelector('.kit-choices');
    const a = R(sc), dd = R(d), bb = R(bar), cc = ch.hidden ? null : R(ch);
    const hit = (x, y) => x && y && x.left < y.right - 0.5 && y.left < x.right - 0.5 && x.top < y.bottom - 0.5 && y.top < x.bottom - 0.5;
    return { line: KIT.s.lineId, label: sc.textContent, on: KIT.host.classList.contains('game-flashback'), fits: sc.scrollWidth <= sc.clientWidth + 1 && a.left >= 0 && a.right <= innerWidth && a.top >= 0,
      clear: !hit(a, dd) && !hit(a, bb) && !hit(a, cc), choices: !!cc, fontPx: parseFloat(getComputedStyle(sc).fontSize), dialogueTop: dd.top };
  }));
  const ok = (g, id) => g.line === id && g.label === GUIDE.label[id] && g.on === GUIDE.fb[id] && g.fits && g.clear && g.fontPx >= 12;
  // 全行：その行へ移ったときの札が、作品データから求めた案内と一致し、見切れない
  const all = await page.evaluate(() => { const out = {}; let w = 0; for (const id of KIT.byId.keys()) { KIT.goLine(id, { jump: true, instant: true }); const sc = document.querySelector('.kit-scene'); out[id] = sc.textContent; if (sc.scrollWidth > sc.clientWidth + 1 || sc.getBoundingClientRect().right > document.querySelector('.kit-dialogue').getBoundingClientRect().right) w++; } return { out, clipped: w }; });
  const wrong = Object.keys(GUIDE.label).filter((id) => all.out[id] !== GUIDE.label[id]);
  check(size + '：全 ' + Object.keys(GUIDE.label).length + ' 行で、札が行ごとの案内と一致し、見切れない', wrong.length === 0 && all.clipped === 0, wrong.slice(0, 5).join(',') + ' clipped=' + all.clipped);
  // 場面の途中の切り替え：直前の行から通常の送りで入り、札・回想の色調が切り替わる。その行の保存から再開しても同じ
  const list = allSwitches ? SCENE_SW.filter((s) => GUIDE.prev[s.at] && G.scenes[Object.keys(G.scenes).find((k) => G.scenes[k].lines.some((l) => l.id === s.at))].lines[0].id !== s.at)
    : SCENE_SW.filter((s) => ['c02-006', 'c15-008', 'c15-014', 'c17-007', 'c18-001', 'c32b-007'].includes(s.at));
  const bad = [];
  for (const s of list) {
    const p = GUIDE.prev[s.at];
    await goTo(p);
    const g0 = await guide();
    if (!ok(g0, p)) { bad.push('前 ' + p + ' ' + JSON.stringify(g0)); continue; }
    await advance(page);
    const g1 = await guide();
    if (!ok(g1, s.at)) bad.push('送り ' + s.at + ' ' + JSON.stringify(g1));
    await goTo(s.at);
    const g2 = await guide();
    if (!ok(g2, s.at)) bad.push('再開 ' + s.at + ' ' + JSON.stringify(g2));
    if ((await page.evaluate((id) => KIT.describe({ at: id }), s.at)) !== GUIDE.label[s.at] + '（' + ((G.scenes[Object.keys(G.scenes).find((k) => G.scenes[k].lines.some((l) => l.id === s.at))].lines.findIndex((l) => l.id === s.at)) + 1) + '行目）') bad.push('セーブ一覧 ' + s.at);
  }
  check(size + '：場面の途中の切り替え ' + list.length + ' か所で、通常の送り・保存からの再開・セーブ一覧の表記が、その行の案内と回想の色調になる', bad.length === 0, bad.slice(0, 3).join(' / '));
  // セーブ一覧（実際のモーダル）：同じ場面でも、途中で移った先（神条家）と回想の保存は、その行の案内
  await goTo('c17-003');
  await clickText(page, 'セーブ');
  await page.locator('.kit-slot').nth(0).getByRole('button', { name: '保存', exact: true }).click();
  await clickText(page, '閉じる');
  await page.evaluate(() => { for (let i = 0; i < 4; i++) KIT.next(); });
  await settled(page);
  await clickText(page, 'セーブ');
  await page.locator('.kit-slot').nth(1).getByRole('button', { name: '保存', exact: true }).click();
  const rows = await page.evaluate(() => [...document.querySelectorAll('.kit-slot')].slice(0, 2).map((r) => r.querySelector('span').textContent));
  await clickText(page, '閉じる');
  check(size + '：セーブ一覧は、回想の途中（c17-003）と、同じ場面で移った神条家（c17-007）を別の案内で示す', rows[0] === '1　回想｜北陵戦のベンチ（3行目）' && rows[1] === '2　1年目・県大会準決勝の前夜｜神条家（7行目）', JSON.stringify(rows));
  await page.locator('.kit-slot').count(); // モーダルは閉じた
  // 読込：保存した回想の途中へ戻ると、回想の案内と色調。現在の行の保存へ戻ると残らない
  await clickText(page, 'セーブ');
  await page.locator('.kit-slot').nth(0).getByRole('button', { name: '読込', exact: true }).click();
  let g = await guide();
  check(size + '：セーブ一覧から回想の途中（c17-003）を読み込むと、回想の案内と色調に戻る', ok(g, 'c17-003') && g.on, JSON.stringify(g));
  await clickText(page, 'セーブ');
  await page.locator('.kit-slot').nth(1).getByRole('button', { name: '読込', exact: true }).click();
  g = await guide();
  check(size + '：続けて現在の行（c17-007）を読み込むと、回想の表示が残らない', ok(g, 'c17-007') && !g.on, JSON.stringify(g));
  // 選択肢と重ならない：宿の食堂の選択（c32b-008）
  await goTo('c32b-008'); await advance(page); g = await guide();
  check(size + '：選択肢の表示中も、札（' + g.label + '）は選択肢・本文枠・操作ボタンに重ならない', g.choices && g.fits && g.clear && g.label === GUIDE.label['c32b-008'], JSON.stringify(g));
  if (allSwitches) {
    // AUTO：回想から神条家へ
    await goTo('c17-005');
    await clickText(page, 'AUTO');
    await page.waitForFunction(() => KIT.s.lineId === 'c17-007', null, { timeout: 30000 }).catch(() => {});
    await clickText(page, 'AUTO');
    g = await guide();
    check(size + '：AUTO で回想から神条家へ移ると、札が切り替わり、色調が残らない', ok(g, 'c17-007') && !g.on, JSON.stringify(g));
    // 既読SKIP：練習・大山の家を通り抜け、未読の試合の行で止まる
    await page.evaluate(() => { const ids = [...KIT.byId.keys()]; KIT.s.seen = new Set(); for (const id of ids.slice(ids.indexOf('c18-pre-a'), ids.indexOf('c18-002') + 1)) KIT.s.seen.add(id + '#' + KitValidate.hashLine(KIT.byId.get(id).line)); KIT.persist(); });
    await goTo('c18-pre-a');
    await clickText(page, '既読SKIP');
    await page.waitForFunction(() => !KIT.s.skip_on, null, { timeout: 20000 }).catch(() => {});
    g = await guide();
    check(size + '：既読SKIP で止まった行（' + g.line + '）の札が、その行の案内（清峰戦）', ok(g, 'c18-003') && g.label === '1年目・夏の県大会準決勝｜清峰戦', JSON.stringify(g));
    // 「次の選択肢まで」：準々決勝から、その晩の宿の食堂の選択肢で止まる
    await page.evaluate(() => { const ids = [...KIT.byId.keys()]; for (const id of ids.slice(ids.indexOf('c32b-001'), ids.indexOf('c32b-008') + 1)) KIT.s.seen.add(id + '#' + KitValidate.hashLine(KIT.byId.get(id).line)); KIT.persist(); });
    await goTo('c32b-002');
    await reveal(page, '次の選択肢まで（既読の文章だけを進めます）');
    await page.getByRole('button', { name: '次の選択肢まで（既読の文章だけを進めます）', exact: true }).click();
    g = await guide();
    check(size + '：「次の選択肢まで」で到着した行（' + g.line + '）の札が、その行の案内（宿の食堂）', ok(g, 'c32b-008') && g.choices && g.label === '夏の甲子園・準々決勝の夜｜宿の食堂', JSON.stringify(g));
    // タイトルへ移っても札と色調が残らない
    await goTo('c11m-010');
    await clickText(page, 'タイトル');
    await page.waitForFunction(() => KIT.s.screen === 'title');
    const leak = await page.evaluate(() => KIT.host.classList.contains('game-flashback'));
    await clickText(page, 'はじめから'); g = await guide();
    check(size + '：回想の途中からタイトルへ移り、はじめからで最初の案内に戻る（回想の色調は残らない）', !leak && ok(g, 'c01-001') && !g.on, JSON.stringify(g));
  }
  await ctx.close();
}

// 人物名の変更（新庄柔斗 → 斎藤柔斗）：表示・立ち絵（saito-）・旧い保存からの再開（位置・フラグ・既読・CG 解放）
async function renameSaitoFlow(browser, viewport) {
  const size = viewport.width + '×' + viewport.height;
  section('斎藤への改名（' + size + '）');
  const ctx = await browser.newContext({ viewport });
  const requested = [];
  const page = await openGame(ctx, { speedZero: true });
  page.on('request', (r) => requested.push(r.url()));
  await clickText(page, 'はじめから');
  await settled(page);
  // 旧版の保存を作る：旧表記（新庄）の本文で既読だった行・決勝の途中の位置・フラグ・CG 解放
  const OLD = '新' + '庄';
  const made = await page.evaluate(([key, OLD]) => {
    const raw = JSON.parse(localStorage.getItem(key));
    const seen = []; let renamed = 0;
    for (const [id, e] of KIT.byId) {
      const l = e.line;
      if (l.text.includes('斎藤')) { seen.push(id + '#' + KitValidate.hashLine({ speaker: l.speaker, text: l.text.split('斎藤').join(OLD) })); renamed++; }
      else if (/^c(13|26e|33)/.test(id)) seen.push(id + '#' + KitValidate.hashLine(l));
    }
    raw.seen = seen;
    raw.auto = { at: 'c33h-002', flags: { ...raw.auto.flags, ryuseiPrep: true, konanPrep: true, aotakeRecovery: true, teireiPrep: true }, dataVersion: raw.dataVersion };
    raw.slots = [{ at: 'c13-023', flags: { ...raw.auto.flags }, dataVersion: raw.dataVersion, savedAt: 1 }, null, null];
    raw.gallery = { 'c04-misora-arrival': true, 'c16-sasaki-daydream-bride': true, 'c13-shinjo-daydream-dinner': true };
    localStorage.setItem(key, JSON.stringify(raw));
    return { renamed, total: seen.length };
  }, [SAVE_KEY, OLD]);
  await page.reload();
  await page.waitForFunction(() => window.KIT && window.KIT.s);
  const carried = await page.evaluate(() => { const ids = [...KIT.byId.keys()].filter((id) => KIT.byId.get(id).line.text.includes('斎藤')); return { added: window.GAME_SEEN_CARRY && GAME_SEEN_CARRY.added, read: ids.filter((id) => KIT.s.seen.has(id + '#' + KitValidate.hashLine(KIT.byId.get(id).line))).length, n: ids.length }; });
  check(size + '：旧表記（' + made.renamed + ' 行）で既読だった行は、斎藤の本文でも既読のまま', carried.n === made.renamed && carried.read === carried.n && carried.added === carried.n, JSON.stringify(carried));
  await clickText(page, 'つづきから');
  await page.waitForFunction(() => KIT.s.screen === 'play');
  await settled(page);
  let st = await page.evaluate(() => ({ line: KIT.s.lineId, flags: KIT.s.flags, gallery: Object.keys(KIT.s.gallery).filter((k) => KIT.s.gallery[k]).sort(), scene: document.querySelector('.kit-scene').textContent, read: KIT.s.readAtShow }));
  check(size + '：旧い保存から「つづきから」で、位置（c33h-002）・フラグ・CG 解放・既読を保って再開する', st.line === 'c33h-002' && st.flags.ryuseiPrep && st.flags.konanPrep && st.flags.aotakeRecovery && st.flags.teireiPrep && !st.flags.teireiRecovery
    && st.gallery.includes('c04-misora-arrival') && st.gallery.includes('c16-sasaki-daydream-bride') && st.read && st.scene === '夏の甲子園・決勝｜帝嶺学院戦', JSON.stringify(st));
  // 既読SKIP：引き継いだ既読の行は送られる（未読扱いで止まらない）
  await page.evaluate(() => { KIT.s.speed = 0; KIT.goLine('c13-014', { jump: true, instant: true }); });
  await settled(page);
  await clickText(page, '既読SKIP');
  await page.waitForFunction(() => !KIT.s.skip_on || KIT.s.lineId === 'c13-028', null, { timeout: 15000 }).catch(() => {});
  st = await page.evaluate(() => ({ line: KIT.s.lineId, skip: KIT.s.skip_on }));
  await page.evaluate(() => { if (KIT.s.skip_on) KIT.toggleSkip(); });
  const passed = await page.evaluate(() => { const ids = [...KIT.byId.keys()]; return ids.indexOf(KIT.s.lineId) > ids.indexOf('c13-023'); });
  check(size + '：既読SKIP で、名前の変わった既読の行（c13-015〜c13-023）を止まらずに送る', passed, JSON.stringify(st));
  // 手動保存の一覧と読込（旧い保存の枠）
  await clickText(page, 'セーブ');
  const row = await page.evaluate(() => document.querySelector('.kit-slot span').textContent);
  await page.locator('.kit-slot').nth(0).getByRole('button', { name: '読込', exact: true }).click();
  await settled(page); await waitPortraitLoaded(page);
  const view = () => page.evaluate(() => {
    const sp = document.querySelector('.kit-speaker');
    return { line: KIT.s.lineId, speaker: sp.hidden ? '' : sp.textContent, prose: document.querySelector('.kit-prose').textContent,
      imgs: [...document.querySelectorAll('.kit-portrait img')].map((i) => ({ file: i.getAttribute('src'), ok: i.complete && i.naturalWidth > 0 })) };
  });
  let v = await view();
  check(size + '：旧い手動保存（c13-023）が一覧に「1年目・5月｜帝嶺との練習試合（…行目）」と出て、読込で斎藤の名乗りと立ち絵（saito-）が出る', /^1　1年目・5月｜帝嶺との練習試合（\d+行目）$/.test(row) && v.line === 'c13-023' && v.speaker === '斎藤' && v.prose.includes('帝嶺の斎藤です') && v.imgs.some((i) => i.file === 'assets/portraits/saito-game-uniform-normal.webp' && i.ok), JSON.stringify({ row, v }));
  // 各場面：登場・表彰のあと・優勝インタビューで（翌年5月の挨拶は版 2026.12-5 で削除）、話者「斎藤」と立ち絵が正しく出る
  const bad = [];
  for (const id of ['c13-015', 'c33l-002', 'c33l-005', 'c35-017']) {
    await page.evaluate((id) => KIT.goLine(id, { jump: true, instant: true }), id);
    await settled(page); await waitPortraitLoaded(page);
    v = await view();
    if (v.speaker !== '斎藤' || !v.imgs.some((i) => i.file === 'assets/portraits/saito-game-uniform-normal.webp' && i.ok) || v.prose.includes(OLD)) bad.push(id + JSON.stringify(v));
  }
  check(size + '：登場・表彰のあと・優勝インタビューで、話者「斎藤」と立ち絵（saito-game-uniform-normal.webp）が読み込まれて出る', bad.length === 0, bad.join(' / '));
  // 画面のどこにも旧名がない（本文・話者・場面名・セーブ一覧・CG 鑑賞）
  await clickText(page, 'タイトル');
  await page.waitForFunction(() => KIT.s.screen === 'title');
  await clickText(page, 'CG鑑賞');
  const cgText = await page.evaluate(() => document.querySelector('.kit-modal').textContent + [...document.querySelectorAll('.kit-cg-card')].map((b) => b.getAttribute('aria-label')).join(''));
  await clickText(page, '閉じる');
  check(size + '：CG 鑑賞・セーブ一覧の表示に旧名がない', !cgText.includes(OLD) && !row.includes(OLD));
  check(size + '：旧画像パス（shinjo-….webp）への読み込み要求がない', !requested.some((u) => /shinjo-[a-z-]+\.webp/.test(u)), requested.filter((u) => /shinjo/.test(u)).join(' '));
  await ctx.close();
}

// 平野の自主練（1年目の夏）と、連休の練習試合（対北陵）での出場（2年目の5月）。選択・分岐・旧い保存・既読SKIP・「次の選択肢まで」・表示
async function hiranoPlayerFlow(browser, viewport, full) {
  const size = viewport.width + '×' + viewport.height;
  section('平野の自主練と出場（' + size + '）');
  const ctx = await browser.newContext({ viewport });
  const page = await openGame(ctx, { speedZero: true });
  await clickText(page, 'はじめから');
  await settled(page);
  const F0 = Object.fromEntries(Object.entries(G.flags).map(([k, d]) => [k, d.default]));
  const goTo = async (id, flags) => {
    await page.evaluate(([key, at, f]) => { const raw = JSON.parse(localStorage.getItem(key)); raw.auto.at = at; if (f) raw.auto.flags = f; localStorage.setItem(key, JSON.stringify(raw)); }, [SAVE_KEY, id, flags || null]);
    await resumeHere(page);
  };
  const st = () => settled(page).then(() => page.evaluate(() => {
    const R = (e) => e.getBoundingClientRect(); const d = R(document.querySelector('.kit-dialogue')), sc = R(document.querySelector('.kit-scene')), bar = R(document.querySelector('.kit-bar'));
    const hit = (a, c) => a.left < c.right - 0.5 && c.left < a.right - 0.5 && a.top < c.bottom - 0.5 && c.top < a.bottom - 0.5;
    const cs = [...document.querySelectorAll('.kit-choice')];
    return { line: KIT.s.lineId, scene: KIT.s.scene, choices: KIT.s.choicesVisible, flags: { ...KIT.s.flags }, label: document.querySelector('.kit-scene').textContent,
      portraits: document.querySelectorAll('.kit-portrait img').length, texts: cs.map((c) => c.textContent),
      choicesOk: cs.every((c) => { const a = R(c); return c.scrollWidth <= c.clientWidth + 1 && a.left >= 0 && a.right <= innerWidth && a.top >= 0 && !hit(a, d) && !hit(a, sc) && !hit(a, bar); }) };
  }));
  // 名簿の場面の最後（その晩の神条家 csummer-025）から、通常の送りで別の日の練習へ。選択肢は2つで、画面に収まる
  await goTo('csummer-025');
  await advance(page);
  let s = await st();
  check(size + '：名簿の場面（その晩の神条家 csummer-025 まで）のあと、別の日の自主練（cxp-001）へ進み、厳の立ち絵を残さない', s.line === 'cxp-001' && s.label === '1年目・夏の県大会前｜鳳翔グラウンド' && s.portraits === 0, JSON.stringify(s));
  for (let i = 0; i < 20 && !(await page.evaluate(() => KIT.s.choicesVisible)); i++) await advance(page);
  s = await st();
  check(size + '：自主練の選択肢（守備・打撃）が出て、見切れず、本文枠・場面名・操作ボタンに重ならない', s.choices && JSON.stringify(s.texts) === JSON.stringify(['先輩のノックで、セカンドに入る', '岡田と交代で、置きティーを打つ']) && s.choicesOk, JSON.stringify(s));
  // マウス：守備を選ぶ → 北陵戦へ合流
  await page.locator('.kit-choice').first().click();
  s = await st();
  const seenF = [s.line];
  for (let i = 0; i < 30 && s.scene !== 'regional-quarterfinal'; i++) { await advance(page); s = await st(); seenF.push(s.line); }
  check(size + '：守備（先輩のノック）を選ぶと hiranoFieldWork だけが立ち、ノックの本文を通って北陵戦（c14-001）へ合流する', seenF[0] === 'cxf-001' && seenF.includes('cxf-010') && s.line === 'c14-001' && s.flags.hiranoFieldWork && !s.flags.hiranoBatWork && !s.flags.ryuseiPrep, seenF.join(','));
  if (full) {
    // キーボード：打撃を選ぶ
    await goTo('cxp-009', F0);
    await page.keyboard.press('Space');
    await page.waitForFunction(() => KIT.s.choicesVisible);
    await page.keyboard.press('Tab'); // キーボードで出した選択肢は、最初の選択肢にフォーカスがある（game-ui.js）。Tab で2つ目へ
    const focused = await page.evaluate(() => document.activeElement && document.activeElement.textContent);
    await page.keyboard.press('Enter');
    s = await st();
    check(size + '：キーボード（Space で選択肢を出し、Tab・Enter）で打撃を選ぶと、置きティーの本文（cxb-001）へ進み hiranoBatWork だけが立つ', focused === '岡田と交代で、置きティーを打つ' && s.line === 'cxb-001' && s.flags.hiranoBatWork && !s.flags.hiranoFieldWork, focused + ' ' + JSON.stringify(s));
    // 「次の選択肢まで」：既読の自主練の本文を進めて選択肢で止まる（自動では選ばない）
    await markRead(page, 'cxp-001', 'cxp-009');
    await goTo('cxp-002', F0);
    await reveal(page, '次の選択肢まで（既読の文章だけを進めます）');
    await page.getByRole('button', { name: '次の選択肢まで（既読の文章だけを進めます）', exact: true }).click();
    s = await st();
    await page.waitForTimeout(800);
    check(size + '：「次の選択肢まで」で、自主練の選択肢で止まり、自動では選ばない', s.choices && s.line === 'cxp-009' && (await st()).choices && !(await st()).flags.hiranoFieldWork, JSON.stringify(s));
    // AUTO：選択肢で止まる
    await goTo('cxp-008', F0);
    await clickText(page, 'AUTO');
    await page.waitForFunction(() => KIT.s.choicesVisible, null, { timeout: 15000 }).catch(() => {});
    s = await st();
    check(size + '：AUTO は自主練の選択肢で止まる（AUTO は切れる）', s.choices && !(await page.evaluate(() => KIT.s.auto_on)), JSON.stringify(s));
  }
  // 連休の練習試合（対北陵）：出場前の美空とのやり取り → 経路ごとのプレー → 試合のあとへ合流
  const routes = [['守備', { ...F0, hiranoFieldWork: true }, 'teirei-scrimmage-fielding', 'c26f-001'], ['打撃', { ...F0, hiranoBatWork: true }, 'teirei-scrimmage-batting', 'c26g-001'], ['未選択（旧い保存）', F0, 'teirei-scrimmage-plain', 'c26h-001']];
  for (const [name, flags, scene, first] of routes) {
    await goTo('c26e-002', flags);
    const path = []; let sawMisora = false, playPortraits = 0;
    for (let i = 0; i < 40; i++) {
      await advance(page); s = await st(); path.push(s.line);
      if (s.line === 'c26e-002-p8') sawMisora = (await page.evaluate(() => [...document.querySelectorAll('.kit-portrait img')].map((i) => i.getAttribute('src')).join(','))).includes('misora');
      if (/^c26[fgh]-/.test(s.line)) playPortraits += s.portraits;
      if (s.line === 'c26e-010') break;
    }
    const sceneOk = path.includes(first) && !routes.filter((r) => r[3] !== first).some((r) => path.includes(r[3]));
    check(size + '：' + name + 'の経路は、美空とのやり取り（c26e-002-p8〜p11）から ' + scene + ' を通り、試合のあと（c26e-002-z1〜c26e-010）へ合流する。プレー中は立ち絵なし',
      sceneOk && path.includes('c26e-002-p9') && path.includes('c26e-002-z1') && s.line === 'c26e-010' && s.label === '2年目・5月の連休｜鳳翔グラウンド' && sawMisora && playPortraits === 0 && JSON.stringify(s.flags) === JSON.stringify(flags), path.join(','));
  }
  // 旧い保存（2026.11-5、自主練のフラグなし）から再開：移行され、位置・フラグ・既読・CG 解放を保ち、共通の描写へ進む
  const oldFlags = { ryuseiPrep: false, ryuseiRecovery: false, konanPrep: false, konanRecovery: false, aotakePrep: false, aotakeRecovery: false, teireiPrep: false, teireiRecovery: false };
  await page.evaluate(([key, f]) => {
    const raw = JSON.parse(localStorage.getItem(key));
    const schema = { ...raw.flagSchema }; delete schema.hiranoFieldWork; delete schema.hiranoBatWork;
    const seen = ['c26e-001-p1', 'c26e-002'].map((id) => id + '#' + KitValidate.hashLine(KIT.byId.get(id).line));
    localStorage.setItem(key, JSON.stringify({ ...raw, dataVersion: '2026.11-5', flagSchema: schema, auto: { at: 'c26e-002', flags: f, dataVersion: '2026.11-5' }, slots: [{ at: 'c13-002', flags: f, dataVersion: '2026.11-5' }, null, null], seen, gallery: { 'c04-misora-arrival': true } }));
  }, [SAVE_KEY, oldFlags]);
  await page.reload();
  await page.waitForFunction(() => window.KIT && window.KIT.s);
  const mode = await page.evaluate(() => KIT.s.saveMode);
  await clickText(page, 'つづきから');
  await page.waitForFunction(() => KIT.s.screen === 'play');
  s = await st();
  const kept = await page.evaluate(() => ({ seen: ['c26e-001-p1', 'c26e-002'].every((id) => KIT.s.seen.has(id + '#' + KitValidate.hashLine(KIT.byId.get(id).line))), gallery: !!KIT.s.gallery['c04-misora-arrival'], slot: KIT.s.slots[0] && KIT.s.slots[0].at }));
  check(size + '：旧版の保存は移行され、位置（c26e-002）・既読・CG 解放・手動保存を保ち、自主練は未選択（両方 false）', mode === 'migrated' && s.line === 'c26e-002' && kept.seen && kept.gallery && kept.slot === 'c13-002' && s.flags.hiranoFieldWork === false && s.flags.hiranoBatWork === false, JSON.stringify({ mode, s, kept }));
  const p2 = [];
  for (let i = 0; i < 30 && s.line !== 'c26e-002-z1'; i++) { await advance(page); s = await st(); p2.push(s.line); }
  check(size + '：旧い保存から進むと、選択を前提にしない共通の描写（c26h-001〜）を通る', p2.includes('c26h-001') && !p2.some((id) => /^c26[fg]-/.test(id)), p2.join(','));
  if (full) {
    // 既読SKIP・「次の選択肢まで」：分岐の先の未読の行で止まる（経路どおり）
    for (const [name, flags, first, stop] of [['守備', { ...F0, hiranoFieldWork: true }, 'c26f-001', 'c26f-004'], ['打撃', { ...F0, hiranoBatWork: true }, 'c26g-001', 'c26g-004'], ['未選択', F0, 'c26h-001', 'c26h-002']]) {
      const setReads = () => page.evaluate(([first, stop]) => { const ids = [...KIT.byId.keys()]; KIT.s.seen = new Set(); const mark = (a, b) => { for (const id of ids.slice(ids.indexOf(a), ids.indexOf(b) + 1)) KIT.s.seen.add(id + '#' + KitValidate.hashLine(KIT.byId.get(id).line)); }; mark('c26e-002-p1', 'c26e-002-p14'); mark(first, ids[ids.indexOf(stop) - 1]); KIT.persist(); }, [first, stop]);
      await setReads();
      await goTo('c26e-002-p2', flags);
      await reveal(page, '次の選択肢まで（既読の文章だけを進めます）');
    await page.getByRole('button', { name: '次の選択肢まで（既読の文章だけを進めます）', exact: true }).click();
      s = await st();
      const okNc = s.line === stop;
      await setReads(); // 止まった未読の行は表示で既読になるので、既読SKIP の前に同じ既読へ戻す
      await goTo('c26e-002-p2', flags);
      await clickText(page, '既読SKIP');
      await page.waitForFunction(() => !KIT.s.skip_on, null, { timeout: 15000 }).catch(() => {});
      const s2 = await st();
      check(size + '：' + name + 'の経路：「次の選択肢まで」と既読SKIP は、分岐の先の最初の未読の行（' + stop + '）で止まる', okNc && s2.line === stop && JSON.stringify(s2.flags) === JSON.stringify(flags), s.line + ' / ' + s2.line);
    }
  }
  await ctx.close();
}

// 高さの小さい表示領域（docs/04-system.md「5.3」、game-layout.js）。横向きのスマホでブラウザのアドレスバー・タブ表示が出た状態を、
// 実機の画面写真から求めた表示領域の大きさで再現する（エミュレーション。実機の Safari・Chrome そのものではない）。
//   874×293：iPhone 17 の Safari（タブ表示あり）　750×346：iPhone 17 の Chrome（左右は安全領域の外）　812×280・667×260：さらに低い画面
const LOW_VIEWPORTS = [{ width: 874, height: 293 }, { width: 750, height: 346 }, { width: 812, height: 280 }, { width: 667, height: 260 }];
const hitOk = (page, sel, i) => page.evaluate(([sel, i]) => {
  const el = document.querySelectorAll(sel)[i]; if (!el) return false;
  const r = el.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2;
  const top = document.elementFromPoint(x, y);
  return r.left >= -0.5 && r.top >= -0.5 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5 && !!top && (top === el || el.contains(top)) && el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1;
}, [sel, i]);
// タッチのタップのあと、次の入力の前に、タップの処理が終わるのを待つ（開閉などの結果は待たず、そのあとの確認で見る）
// - タップから生まれる click は、tap() が返ったあとに非同期で届く（負荷が高いと、直後のキー入力より遅れる）
// - タップしたボタンには、押した表示（:active）がしばらく残り、ブラウザのタイマーで外れる。そのタイマーが直後の Space の
//   keydown と keyup の間に動くと、Space で付いた押下も外れ、ボタンが押されない（並行実行の CI で観測。実際の操作でタップから
//   数ミリ秒で Space を押すことはない）
async function tapUntilClick(page, tap, sel) {
  await page.evaluate(() => { window.__tapClicks = 0; if (!window.__tapClickHook) { window.__tapClickHook = true; window.addEventListener('click', () => { window.__tapClicks++; }, true); } });
  await tap();
  await page.waitForFunction(() => window.__tapClicks > 0);
  if (sel) await page.waitForFunction((sel) => !document.querySelector(sel).matches(':active'), sel);
}
async function lowViewportFlow(browser, viewport, full) {
  const size = viewport.width + '×' + viewport.height;
  section('高さの小さい表示領域（' + size + '、タッチ）');
  const ctx = await browser.newContext({ viewport, isMobile: true, hasTouch: true });
  const page = await openGame(ctx, { speedZero: true });
  const L = () => page.evaluate(() => JSON.parse(JSON.stringify(window.GAME_LAYOUT)));
  // 初回の読み込み（小さい表示領域のまま）：タイトルのメニューがすべて画面内で押せる
  const titleBtns = await page.evaluate(() => document.querySelectorAll('.kit-title .kit-btn:not([hidden])').length);
  const titleOk = [];
  for (let i = 0; i < titleBtns; i++) titleOk.push(await hitOk(page, '.kit-title .kit-btn:not([hidden])', i));
  check(size + '：初回の読み込みで高さの小さい配置になり、タイトルのメニュー（' + titleBtns + '個）がすべて画面内で押せる', (await L()).compact && titleOk.every(Boolean) && titleBtns === 6, JSON.stringify(titleOk)); // 6個：未解放の登場人物紹介は隠す（解放後の7個は profilesFlow）
  await page.getByRole('button', { name: 'はじめから', exact: true }).tap();
  await settled(page);
  // 全行：本文が本文枠に収まり（切り捨てなし）、場面名・操作の行・本文枠が画面内で重ならない。本文枠の位置と高さは行によって変わらない
  const all = await page.evaluate(() => {
    const bad = []; const frames = new Set();
    const R = (e) => e.getBoundingClientRect();
    const hit = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
    for (const id of KIT.byId.keys()) {
      KIT.goLine(id, { jump: true, instant: true });
      const d = document.querySelector('.kit-dialogue'), p = document.querySelector('.kit-prose'), sc = document.querySelector('.kit-scene'), bar = document.querySelector('.kit-bar');
      const dr = R(d), pr = R(p), sr = R(sc), br = R(bar);
      frames.add([Math.round(dr.top), Math.round(dr.height)].join(','));
      const ok = pr.bottom <= dr.bottom - 4 + 0.5 && d.scrollHeight <= d.clientHeight + 1 && dr.bottom <= innerHeight && sr.left >= 0 && sr.top >= 0 && sc.scrollWidth <= sc.clientWidth + 1
        && br.right <= innerWidth + 0.5 && !hit(sr, br) && !hit(sr, dr) && !hit(br, dr);
      if (!ok) bad.push(id);
    }
    return { bad, frames: [...frames] };
  });
  check(size + '：全 ' + Object.keys(GUIDE.label).length + ' 行で、本文が本文枠に収まり（切り捨てなし）、場面名・操作の行・本文枠が画面内で重ならない。本文枠の位置と高さは1通り', all.bad.length === 0 && all.frames.length === 1, all.bad.slice(0, 6).join(',') + ' ' + all.frames.join('|'));
  // 立ち絵：顔（元画像の上から約 250px まで）が場面名と操作の行より上に入る（通常・2人・専用の表情差分）
  const faces = [];
  for (const id of ['c01-015', 'c04-022', 'c07-005', 'c08-041', 'c09e-008', 'c13-020', 'c17-012', 'c32i-004']) {
    await page.evaluate((id) => KIT.goLine(id, { jump: true, instant: true }), id);
    await settled(page); await waitPortraitLoaded(page);
    const f = await page.evaluate(() => { const rowTop = document.querySelector('.kit-bar').getBoundingClientRect().top;
      return [...document.querySelectorAll('.kit-portrait img')].map((i) => { const r = i.getBoundingClientRect(); return { file: i.getAttribute('src').split('/').pop(), headTop: r.top, chin: r.top + 250 / 1280 * r.height, rowTop, h: r.height }; }); });
    faces.push([id, f]);
  }
  const SPECIAL = /rage|shock|confronting|hush|flustered|angry/; // 構図が違う差分（顔の位置は個別の配置。docs/03-assets-and-staging.md）
  const badFace = faces.filter(([, f]) => f.some((x) => !SPECIAL.test(x.file) && (x.chin > x.rowTop + 1)));
  check(size + '：通常の立ち絵と2人の場面で、顔と顎が場面名・操作の行より上に入る（縮める場合は全員一様）', badFace.length === 0, JSON.stringify(badFace).slice(0, 300));
  // 全16か所の選択画面：選択肢がすべて画面内で読めて押せる（入りきらない場合は本文枠の上の層）。本文の確認と戻り、タッチ・キーボードでの確定
  const points = Object.keys(G.scenes).filter((k) => G.scenes[k].choices);
  const choiceBad = []; let covers = 0;
  for (const [n, key] of points.entries()) {
    await page.evaluate((key) => { const ls = KIT_GAME.scenes[key].lines; KIT.goLine(ls[ls.length - 1].id, { jump: true, instant: true }); KIT.s.flags = {}; }, key);
    await page.evaluate(() => { KIT.s.flags = Object.fromEntries(Object.entries(KIT_GAME.flags).map(([k, d]) => [k, d.default])); });
    await advance(page);
    await page.waitForFunction(() => KIT.s.choicesVisible);
    await page.waitForTimeout(80);
    const lay = await L();
    const okAll = [await hitOk(page, '.kit-choice', 0), await hitOk(page, '.kit-choice', 1)];
    if (!okAll.every(Boolean)) choiceBad.push(key + ' 画面内' + JSON.stringify(okAll));
    if (lay.cover) {
      covers++;
      await page.getByRole('button', { name: '本文を見る', exact: true }).tap();
      const peek = await page.evaluate(() => ({ hidden: getComputedStyle(document.querySelector('.kit-choices')).visibility === 'hidden', prose: document.querySelector('.kit-prose').textContent, line: KIT.s.lineId }));
      const want = G.scenes[key].lines.at(-1).text;
      const backOk = await hitOk(page, '.game-choices-toggle', 0);
      await page.tap('.kit-dialogue', { force: true, position: { x: 40, y: 40 } });
      const after = await page.evaluate(() => [KIT.s.choicesVisible, KIT.s.lineId]);
      await page.getByRole('button', { name: '選択肢に戻る', exact: true }).tap();
      const back = await page.evaluate(() => getComputedStyle(document.querySelector('.kit-choices')).visibility);
      if (!(peek.hidden && peek.prose === want && backOk && after[0] && after[1] === peek.line && back === 'visible')) choiceBad.push(key + ' 本文の確認' + JSON.stringify({ peek, backOk, after, back }));
    }
    const pick = n % 2;
    const target = G.scenes[key].choices[pick].to;
    if (n % 3 === 2) { await page.locator('.kit-choice').nth(pick).focus(); await page.keyboard.press('Enter'); }
    else await page.locator('.kit-choice').nth(pick).tap();
    await settled(page);
    const arrived = await page.evaluate(() => KIT.s.scene);
    if (arrived !== target || (await L()).cover) choiceBad.push(key + ' 確定 ' + arrived);
  }
  check(size + '：全16か所の選択肢が画面内で読めて押せ（文字の欠けなし）、タッチ・キーボードで従来どおりの分岐へ進む。本文枠の上の層では、本文を確認して戻れ、確認中の本文枠のタップで選択・送りが起きない（重ねた画面 ' + covers + ' か所）', points.length === 16 && choiceBad.length === 0, choiceBad.slice(0, 3).join(' / '));
  // メニュー：開閉と、開閉の入力が本文の送りへ流れないこと。項目の操作。AUTO・既読SKIP は表に残り、作動中の表示とその場での停止
  await page.evaluate(() => KIT.goLine('c04-010', { jump: true, instant: true }));
  await settled(page);
  const line0 = await page.evaluate(() => KIT.s.lineId);
  const menuTap = () => tapUntilClick(page, () => page.getByRole('button', { name: 'メニュー', exact: true }).tap(), '.game-menu-btn');
  await menuTap();
  const items = ['次の選択肢まで（既読の文章だけを進めます）', 'セーブ', 'タイトル'];
  const itemsOk = [];
  for (let i = 0; i < items.length; i++) itemsOk.push(await hitOk(page, '.game-menu-panel > *', i));
  // 音を使わない作品なので、音のオン・オフはメニューにも置かない。3項目を1行に並べ、空き枠を作らない（game-silent.js・game.css）
  const menuShape = await page.evaluate(() => { const b = [...document.querySelectorAll('.game-menu-panel > *')]; return { names: b.map((e) => e.getAttribute('aria-label') || e.textContent).join('|'), row: b.every((e) => Math.abs(e.getBoundingClientRect().top - b[0].getBoundingClientRect().top) < 1), sound: document.querySelectorAll('.kit-sound').length }; });
  await tapUntilClick(page, () => page.tap('.kit-dialogue', { force: true, position: { x: 30, y: 50 } }));
  const m1 = await page.evaluate(() => [GAME_LAYOUT.menuOpen, KIT.s.lineId]);
  await menuTap();
  await page.keyboard.press('Space');
  const m2 = await page.evaluate(() => [GAME_LAYOUT.menuOpen, KIT.s.lineId]);
  await menuTap();
  await page.keyboard.press('Escape');
  const m3 = await page.evaluate(() => [GAME_LAYOUT.menuOpen, document.activeElement && document.activeElement.textContent]);
  check(size + '：メニューの3項目（次の選択肢まで・セーブ・タイトル。音の切り替えはない）が1行に並んで画面内で押せ、メニューの外のタップ・Space・Escape で閉じても本文は進まない', menuShape.names === items.join('|') && menuShape.row && menuShape.sound === 0 && itemsOk.every(Boolean) && !m1[0] && m1[1] === line0 && !m2[0] && m2[1] === line0 && !m3[0] && m3[1] === 'メニュー', JSON.stringify({ menuShape, itemsOk, m1, m2, m3, line0 }));
  await page.getByRole('button', { name: 'メニュー', exact: true }).tap();
  await page.getByRole('button', { name: 'セーブ', exact: true }).tap();
  const modal = await page.evaluate(() => { const m = document.querySelector('.kit-modal'); const r = m.getBoundingClientRect(); const b = document.querySelector('.kit-modal-body'); return { open: m.open, inside: r.top >= -0.5 && r.bottom <= innerHeight + 0.5, scroll: b.scrollHeight <= b.clientHeight + 1 || getComputedStyle(b).overflowY === 'auto', menu: GAME_LAYOUT.menuOpen }; });
  await page.locator('.kit-slot').nth(0).getByRole('button', { name: '保存', exact: true }).tap();
  await page.getByRole('button', { name: '閉じる', exact: true }).tap();
  check(size + '：メニューのセーブで、セーブ・読込が画面内に開き（中はスクロール）、メニューは閉じる。保存できる', modal.open && modal.inside && modal.scroll && !modal.menu && (await page.evaluate(() => !!KIT.s.slots[0])), JSON.stringify(modal));
  await page.getByRole('button', { name: 'AUTO', exact: true }).tap();
  const autoOn = await page.evaluate(() => [KIT.s.auto_on, KIT.ui.autoBtn.getAttribute('aria-pressed')]);
  await page.getByRole('button', { name: 'AUTO', exact: true }).tap();
  await page.waitForTimeout(2200);
  const autoOff = await page.evaluate(() => [KIT.s.auto_on, KIT.s.lineId]);
  await page.evaluate(() => { const ids = [...KIT.byId.keys()]; for (const id of ids.slice(ids.indexOf('c04-010'), ids.indexOf('c04-030'))) KIT.s.seen.add(id + '#' + KitValidate.hashLine(KIT.byId.get(id).line)); KIT.goLine('c04-010', { jump: true, instant: true }); });
  await page.getByRole('button', { name: '既読SKIP', exact: true }).tap();
  const skipOn = await page.evaluate(() => KIT.ui.skipBtn.getAttribute('aria-pressed'));
  await page.waitForTimeout(500); // 既読の行を送らせてから、表の行の既読SKIP で止める
  await page.getByRole('button', { name: '既読SKIP', exact: true }).tap();
  const skipLine = await page.evaluate(() => KIT.s.lineId);
  await page.waitForTimeout(900);
  const skipOff = await page.evaluate(() => [KIT.s.skip_on, KIT.ui.skipBtn.getAttribute('aria-pressed'), KIT.s.lineId]);
  check(size + '：AUTO・既読SKIP は表の行で作動中（aria-pressed）が分かり、その場で止められ、止めたあとに進まない', autoOn[0] && autoOn[1] === 'true' && !autoOff[0] && autoOff[1] === 'c04-010' && skipOn === 'true' && skipLine !== 'c04-010' && !skipOff[0] && skipOff[1] === 'false' && skipOff[2] === skipLine, JSON.stringify({ autoOn, autoOff, skipOn, skipLine, skipOff }));
  if (full) {
    // 一枚絵の導入：本文枠と操作の行を隠して絵を見せ、次の入力で戻す
    await page.evaluate(() => { KIT.s.seen = new Set([...KIT.s.seen].filter((k) => !k.startsWith('c04-005#'))); KIT.goLine('c04-004', { jump: true, instant: true }); });
    await advance(page);
    await page.waitForFunction(() => GAME_REVEAL.phase === 'hidden', null, { timeout: 8000 }).catch(() => {});
    const rv = await page.evaluate(() => ({ phase: GAME_REVEAL.phase, dlg: getComputedStyle(document.querySelector('.kit-dialogue')).visibility, bar: getComputedStyle(document.querySelector('.kit-bar')).visibility }));
    await page.tap('.kit-bg', { force: true, position: { x: 100, y: 40 } });
    const rv2 = await page.evaluate(() => ({ phase: GAME_REVEAL.phase, dlg: getComputedStyle(document.querySelector('.kit-dialogue')).visibility, line: KIT.s.lineId }));
    check(size + '：一枚絵の導入で本文枠と操作の行を隠し、タップで同じ行の本文枠を戻す', rv.phase === 'hidden' && rv.dlg === 'hidden' && rv.bar === 'hidden' && rv2.phase === 'none' && rv2.dlg === 'visible' && rv2.line === 'c04-005', JSON.stringify({ rv, rv2 }));
    // バーの開閉相当（高さが変わる）・回転：配置が追従し、往復で元へ戻る。測り直しは循環しない
    await page.evaluate(() => KIT.goLine('c01-015', { jump: true, instant: true }));
    const snap = () => page.evaluate(() => { const r = (s) => { const b = document.querySelector(s).getBoundingClientRect(); return [Math.round(b.top), Math.round(b.bottom)]; }; return { d: r('.kit-dialogue'), bar: r('.kit-bar'), compact: GAME_LAYOUT.compact, m: GAME_LAYOUT.measures }; });
    const s0 = await snap();
    await page.setViewportSize({ width: viewport.width, height: 402 }); await page.waitForTimeout(250);
    const s1 = await snap();
    await page.setViewportSize(viewport); await page.waitForTimeout(250);
    const s2 = await snap();
    await page.waitForTimeout(500);
    const s3 = await snap();
    check(size + '：バーを隠した高さ（402px）とバーを出した高さの往復で、配置が追従して元に戻り、測り直しが続かない', s1.d[1] - s0.d[1] === 402 - viewport.height && JSON.stringify(s2.d) === JSON.stringify(s0.d) && s3.m === s2.m, JSON.stringify({ s0, s1, s2, s3 }));
    await page.setViewportSize({ width: viewport.height, height: viewport.width }); await page.waitForTimeout(250);
    const rot = await page.evaluate(() => !document.querySelector('.kit-rotate').hidden);
    await page.setViewportSize(viewport); await page.waitForTimeout(250);
    const back = await snap();
    check(size + '：縦向きで案内を出し、横向きへ戻ると同じ配置で続けられる', rot && JSON.stringify(back.d) === JSON.stringify(s0.d) && (await page.evaluate(() => KIT.s.lineId)) === 'c01-015', JSON.stringify(back));
    // 再読み込み・バックグラウンドからの復帰
    await page.reload(); await page.waitForFunction(() => window.KIT && window.KIT.s);
    await page.getByRole('button', { name: 'つづきから', exact: true }).tap();
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await page.waitForTimeout(200);
    const rl = await snap();
    check(size + '：再読み込み・復帰のあとも同じ配置で続けられる', rl.compact && JSON.stringify(rl.d) === JSON.stringify(s0.d), JSON.stringify(rl));
    // 設定・CG 鑑賞・通知（タイトルから）
    await page.getByRole('button', { name: 'メニュー', exact: true }).tap();
    await page.getByRole('button', { name: 'タイトル', exact: true }).tap();
    for (const name of ['設定', 'CG鑑賞', 'セーブ・読込']) {
      await page.getByRole('button', { name, exact: true }).tap();
      const mo = await page.evaluate(() => { const m = document.querySelector('.kit-modal').getBoundingClientRect(); return m.top >= -0.5 && m.bottom <= innerHeight + 0.5 && m.right <= innerWidth + 0.5; });
      const closeOk = await hitOk(page, '.kit-modal-top .kit-btn', 0);
      await page.getByRole('button', { name: '閉じる', exact: true }).tap();
      check(size + '：タイトルの「' + name + '」が画面内に開き、閉じるが押せる', mo && closeOk);
    }
  }
  await ctx.close();
}

// 野球の表現の考査（docs/01-story-guide.md）：削除したバント守備の4行（c06-009a-j1〜j4）で保存した旧い保存（版 2026.12-1）から再開する
async function bareJokeRemovedFlow(browser, viewport) {
  const size = viewport.width + '×' + viewport.height;
  section('削除した行からの再開（' + size + '）');
  const ctx = await browser.newContext({ viewport });
  const page = await openGame(ctx, { speedZero: true });
  await clickText(page, 'はじめから');
  await settled(page);
  const f = { ryuseiPrep: false, ryuseiRecovery: false, konanPrep: false, konanRecovery: false, aotakePrep: false, aotakeRecovery: false, teireiPrep: false, teireiRecovery: false, hiranoFieldWork: true, hiranoBatWork: false };
  await page.evaluate(([key, f]) => {
    const raw = JSON.parse(localStorage.getItem(key));
    const seen = ['c06-009a'].map((id) => id + '#' + KitValidate.hashLine(KIT.byId.get(id).line));
    // 音を使っていた時期の設定（音：オン、音量）が残った保存。音の項目はそのまま読み、消すための移行はしない
    localStorage.setItem(key, JSON.stringify({ ...raw, dataVersion: '2026.12-1', auto: { at: 'c06-009a-j3', flags: f, dataVersion: '2026.12-1' }, slots: [{ at: 'c06-009a-j1', flags: f, dataVersion: '2026.12-1' }, null, null], seen, gallery: { 'c04-misora-arrival': true }, settings: { speed: 0, sound: true, mix: { bgm: 40, amb: 70, se: 90 } } }));
  }, [SAVE_KEY, f]);
  await page.reload();
  await page.waitForFunction(() => window.KIT && window.KIT.s);
  const mode = await page.evaluate(() => KIT.s.saveMode);
  await clickText(page, 'つづきから');
  await page.waitForFunction(() => KIT.s.screen === 'play');
  const s = await show(page);
  const kept = await page.evaluate(() => ({ flags: KIT.s.flags, slot: KIT.s.slots[0] && KIT.s.slots[0].at, cg: !!KIT.s.gallery['c04-misora-arrival'], seen: KIT.s.seen.has('c06-009a#' + KitValidate.hashLine(KIT.byId.get('c06-009a').line)) }));
  check(size + '：削除した行（c06-009a-j3）の旧い保存は移行され、続きの c06-009b から再開する。フラグ（自主練の選択）・手動保存・既読・CG 解放は保つ', mode === 'migrated' && s.lineId === 'c06-009b' && kept.flags.hiranoFieldWork === true && kept.slot === 'c06-009b' && kept.cg && kept.seen, JSON.stringify({ mode, line: s.lineId, kept }));
  await page.evaluate(() => KIT.goLine('c06-009a', { jump: true, instant: true }));
  await advance(page);
  check(size + '：c06-009a の次は c06-009b（削除した4行は出ない）', (await show(page)).lineId === 'c06-009b');
  const snd = await page.evaluate((key) => ({ ctx: !!KIT.audio.ctx, buttons: document.querySelectorAll('.kit-sound').length, saved: JSON.parse(localStorage.getItem(key)).settings }), SAVE_KEY);
  check(size + '：音の設定（音：オン・音量）が残った旧い保存でも開いて進め、音声を初期化せず、音のボタンも出ない。保存の音の項目は書き換えない', !snd.ctx && snd.buttons === 0 && snd.saved.sound === true && JSON.stringify(snd.saved.mix) === '{"bgm":40,"amb":70,"se":90}', JSON.stringify(snd));
  await ctx.close();
}

// 第8便：就任初日（c11m-misora-first-impression、docs/03-assets-and-staging.md）。c11m-001k の1行だけ、台詞と同時に出す
async function batch08Flow(browser, viewport) {
  const size = viewport.width + '×' + viewport.height;
  section('第8便：就任初日（' + size + '）');
  const ctx = await browser.newContext({ viewport });
  const page = await openGame(ctx, { speedZero: true });
  await clickText(page, 'はじめから');
  await settled(page);
  const ID = 'c11m-misora-first-impression';
  const goTo = async (id) => {
    await page.evaluate(([key, at]) => { const raw = JSON.parse(localStorage.getItem(key)); raw.auto.at = at; localStorage.setItem(key, JSON.stringify(raw)); }, [SAVE_KEY, id]);
    await resumeHere(page);
  };
  const st = () => settled(page).then(() => page.waitForTimeout(60)).then(() => page.evaluate(() => {
    const cg = document.querySelector('.kit-cg');
    const m = /url\("?([^"]+)"?\)/.exec(document.querySelector('.kit-bg').style.backgroundImage);
    return { line: KIT.s.lineId, cg: cg.hidden ? '' : cg.getAttribute('src').split('/').pop(), cgFilter: getComputedStyle(cg).filter, bg: m ? m[1].split('/').pop() : '',
      portraits: [...document.querySelectorAll('.kit-portrait img')].map((i) => i.getAttribute('src').split('/').pop()).join('+'), flashback: KIT.host.classList.contains('game-flashback'),
      dialogue: getComputedStyle(document.querySelector('.kit-dialogue')).visibility, reveal: GAME_REVEAL.phase, prose: document.querySelector('.kit-prose').textContent, unlocked: !!KIT.s.gallery['c11m-misora-first-impression'] };
  }));
  const NORMAL = 'misora-pantsuit-first-day.webp';
  await goTo('c11m-001j');
  let s = await st();
  check(size + '：c11m-001j（未到達）では CG 鑑賞に解放されず、通常の回想の画面（美空・回想の色調）', !s.unlocked && s.cg === '' && s.portraits === NORMAL && s.flashback, JSON.stringify(s));
  // 通常の送り：1行だけ一枚絵。台詞と同時（本文枠は隠さない）。立ち絵は重ねない。回想の色調は一枚絵に掛けない
  const seq = [];
  for (let i = 0; i < 3; i++) {
    await advance(page);
    await waitPortraitLoaded(page);
    seq.push(await st());
  }
  check(size + '：c11m-001k で一枚絵と台詞「……う、美しい……。」が同時に出る（本文枠は見えたまま、立ち絵なし、色調は一枚絵に掛けない）。CG 鑑賞に解放',
    seq[0].line === 'c11m-001k' && seq[0].cg === ID + '.webp' && seq[0].portraits === '' && seq[0].dialogue === 'visible' && seq[0].reveal === 'none' && seq[0].prose === '……う、美しい……。' && seq[0].cgFilter === 'none' && seq[0].flashback && seq[0].unlocked, JSON.stringify(seq[0]));
  check(size + '：c11m-002 で一枚絵を解除し、その行本来の背景と美空（就任初日のスーツ）へ戻る。c11m-003 も同じ', seq[1].line === 'c11m-002' && seq[1].cg === '' && seq[1].portraits === NORMAL && seq[1].bg === 'hosho-field-afternoon.webp' && seq[2].line === 'c11m-003' && seq[2].cg === '' && seq[2].portraits === NORMAL, JSON.stringify(seq.slice(1)));
  // 保存からの再開：前後と同じ表示
  const resumeBad = [];
  for (const [id, cg, por] of [['c11m-001j', '', NORMAL], ['c11m-001k', ID + '.webp', ''], ['c11m-002', '', NORMAL]]) {
    await goTo(id); await waitPortraitLoaded(page);
    s = await st();
    if (s.line !== id || s.cg !== cg || s.portraits !== por || !s.flashback || s.dialogue !== 'visible') resumeBad.push(id + ' ' + JSON.stringify(s));
  }
  check(size + '：c11m-001j・c11m-001k・c11m-002 の保存から「つづきから」で同じ表示に戻る', resumeBad.length === 0, resumeBad.join(' / '));
  // AUTO・既読SKIP・「次の選択肢まで」で通り抜けても、一枚絵と立ち絵の状態が残らない
  await goTo('c11m-001j');
  await clickText(page, 'AUTO');
  await page.waitForFunction(() => KIT.s.lineId === 'c11m-002', null, { timeout: 20000 }).catch(() => {});
  await clickText(page, 'AUTO');
  await waitPortraitLoaded(page);
  s = await st();
  check(size + '：AUTO で c11m-001k を通り、c11m-002 で一枚絵が残らない', s.line === 'c11m-002' && s.cg === '' && s.portraits === NORMAL, JSON.stringify(s));
  await page.evaluate(() => { const ids = [...KIT.byId.keys()]; KIT.s.seen = new Set(); for (const id of ids.slice(ids.indexOf('c11m-001'), ids.indexOf('c11m-003') + 1)) KIT.s.seen.add(id + '#' + KitValidate.hashLine(KIT.byId.get(id).line)); KIT.persist(); });
  await goTo('c11m-001h');
  await clickText(page, '既読SKIP');
  await page.waitForFunction(() => !KIT.s.skip_on, null, { timeout: 15000 }).catch(() => {});
  await waitPortraitLoaded(page);
  s = await st();
  check(size + '：既読SKIP で c11m-001k を通り抜け、未読の行（' + s.line + '）で止まると一枚絵が残らない', s.line === 'c11m-004' && s.cg === '' && s.portraits === NORMAL, JSON.stringify(s));
  await page.evaluate(() => { const ids = [...KIT.byId.keys()]; KIT.s.seen = new Set(); for (const id of ids.slice(ids.indexOf('c11m-001'), ids.indexOf('c11m-003') + 1)) KIT.s.seen.add(id + '#' + KitValidate.hashLine(KIT.byId.get(id).line)); KIT.persist(); });
  await goTo('c11m-001h');
  await clickText(page, '次の選択肢まで（既読の文章だけを進めます）');
  await waitPortraitLoaded(page);
  s = await st();
  check(size + '：「次の選択肢まで」で c11m-001k を通り抜け、未読の行（' + s.line + '）で止まると一枚絵が残らない', s.line === 'c11m-004' && s.cg === '' && s.portraits === NORMAL, JSON.stringify(s));
  // CG 鑑賞：到達後は「就任初日」として解放
  await clickText(page, 'タイトル');
  await page.waitForFunction(() => KIT.s.screen === 'title');
  await clickText(page, 'CG鑑賞');
  const cards = await page.evaluate(() => [...document.querySelectorAll('.kit-cg-card')].map((b) => (b.classList.contains('locked') ? '-' : '+') + b.getAttribute('aria-label')));
  await clickText(page, '閉じる');
  check(size + '：CG 鑑賞は14項目で、到達後は「就任初日」が解放されている', cards.length === 14 && cards.includes('+就任初日'), cards.join(' '));
  await ctx.close();
  // 未到達の新しい保存では未解放
  const ctx2 = await browser.newContext({ viewport });
  const p2 = await openGame(ctx2, { speedZero: true });
  await p2.getByRole('button', { name: 'CG鑑賞', exact: true }).click();
  const cards2 = await p2.evaluate(() => [...document.querySelectorAll('.kit-cg-card')].map((b) => (b.classList.contains('locked') ? '-' : '+') + b.getAttribute('aria-label')));
  check(size + '：未到達では「就任初日」は未解放（題名を出さない）', cards2.length === 14 && !cards2.includes('+就任初日') && cards2.every((c) => c === '-未解放'), cards2.join(' '));
  await ctx2.close();
}

// 河本の証言・平野が聞き返す分岐の末尾（c11a-007）：大山「平野、お前モテねえだろ。」の話者と本文が、どの進め方でも正しく出る
async function oyamaRetortFlow(browser, viewport) {
  const size = viewport.width + '×' + viewport.height;
  section('平野が聞き返す分岐の末尾（' + size + '）');
  const ctx = await browser.newContext({ viewport });
  const page = await openGame(ctx, { speedZero: true });
  await clickText(page, 'はじめから');
  await settled(page);
  const goTo = async (id) => {
    await page.evaluate(([key, at]) => { const raw = JSON.parse(localStorage.getItem(key)); raw.auto.at = at; localStorage.setItem(key, JSON.stringify(raw)); }, [SAVE_KEY, id]);
    await resumeHere(page);
  };
  const view = () => settled(page).then(() => page.evaluate(() => {
    const sp = document.querySelector('.kit-speaker'), pr = document.querySelector('.kit-prose'), d = document.querySelector('.kit-dialogue');
    const r = (e) => e.getBoundingClientRect();
    return { line: KIT.s.lineId, speaker: sp.hidden ? '' : sp.textContent, prose: pr.textContent, fits: r(sp).right <= r(d).right && r(pr).bottom <= r(d).bottom && d.scrollHeight <= d.clientHeight + 1 && r(d).bottom <= innerHeight };
  }));
  const ok = (v) => v.line === 'c11a-007' && v.speaker === '大山' && v.prose === '平野、お前モテねえだろ。' && v.fits;
  const bad = [];
  await goTo('c11a-006'); await advance(page);
  let v = await view(); if (!ok(v)) bad.push('送り ' + JSON.stringify(v));
  await advance(page); v = await view(); if (v.line !== 'c11e-001') bad.push('合流 ' + v.line);
  await goTo('c11a-007'); v = await view(); if (!ok(v)) bad.push('再開 ' + JSON.stringify(v));
  await goTo('c11a-006');
  await clickText(page, 'AUTO');
  await page.waitForFunction(() => KIT.s.lineId === 'c11a-007', null, { timeout: 15000 }).catch(() => {});
  await clickText(page, 'AUTO');
  v = await view(); if (!ok(v)) bad.push('AUTO ' + JSON.stringify(v));
  // 既読SKIP・「次の選択肢まで」：c11a-001〜006 を既読にして、未読の c11a-007 で止まる
  await page.evaluate(() => { const ids = [...KIT.byId.keys()]; KIT.s.seen = new Set(); for (const id of ids.slice(ids.indexOf('c11a-001'), ids.indexOf('c11a-006') + 1)) KIT.s.seen.add(id + '#' + KitValidate.hashLine(KIT.byId.get(id).line)); KIT.persist(); });
  await goTo('c11a-002');
  await clickText(page, '既読SKIP');
  await page.waitForFunction(() => !KIT.s.skip_on, null, { timeout: 15000 }).catch(() => {});
  v = await view(); if (!ok(v)) bad.push('既読SKIP ' + JSON.stringify(v));
  await page.evaluate(() => { KIT.s.seen = new Set([...KIT.s.seen].filter((k) => !k.startsWith('c11a-007#'))); KIT.persist(); });
  await goTo('c11a-002');
  await clickText(page, '次の選択肢まで（既読の文章だけを進めます）');
  v = await view(); if (!ok(v)) bad.push('次の選択肢まで ' + JSON.stringify(v));
  check(size + '：c11a-007 は話者「大山」・本文「平野、お前モテねえだろ。」で、通常の送り・保存からの再開・AUTO・既読SKIP・「次の選択肢まで」のどれでも欠けずに出て、合流（c11e-001）へ進む', bad.length === 0, bad.join(' / '));
  await ctx.close();
}

// 第9便：田原と武藤の立ち絵（docs/03-assets-and-staging.md「5.5」）。田原は2枚共通で通常の92%、武藤は既定のまま。顔が読め、操作の行・本文枠に顎が隠れず、隣の顔に重ならない
async function batch09Flow(browser, viewport, full) {
  const size = viewport.width + '×' + viewport.height;
  section('第9便：田原と武藤（' + size + '）');
  const ctx = await browser.newContext({ viewport });
  const page = await openGame(ctx, { speedZero: true });
  await clickText(page, 'はじめから');
  await settled(page);
  const measure = () => settled(page).then(() => page.waitForFunction(() => [...document.querySelectorAll('.kit-portrait img')].every((i) => i.complete), null, { timeout: 8000 }).catch(() => {})).then(() => page.evaluate(() => {
    const lim = Math.min(document.querySelector('.kit-bar').getBoundingClientRect().top, document.querySelector('.kit-dialogue').getBoundingClientRect().top);
    return { line: KIT.s.lineId, lim, imgs: [...document.querySelectorAll('.kit-portrait img')].map((i) => { const r = i.getBoundingClientRect(); return { file: i.getAttribute('src').split('/').pop(), ok: i.complete && i.naturalWidth === 859 && i.naturalHeight === 1280, top: r.top, h: r.height, left: r.left, right: r.right }; }) };
  }));
  // 顔の範囲（元画像の上から、髪・帽子の上端〜顎）。田原 21〜250px、武藤 28〜265px（第9便の素材で確認）
  const FACE = { 'tahara-practice-normal.webp': [21, 250], 'tahara-game-uniform-normal.webp': [21, 250], 'muto-game-uniform-normal.webp': [28, 265] };
  const bad = []; const rects = {};
  for (const id of ['c26-001', 'c26a-001', 'c26a-008', 'c26a-009a', 'c32i-001', 'c33e-001', 'c19-019', 'c29d-004']) {
    await page.evaluate((id) => KIT.goLine(id, { jump: true, instant: true }), id);
    const m = await measure();
    for (const im of m.imgs) {
      if (!im.ok) bad.push(id + ' 読み込み ' + im.file);
      const f = FACE[im.file]; if (!f) continue;
      rects[id] = im;
      const top = im.top + f[0] / 1280 * im.h, chin = im.top + f[1] / 1280 * im.h;
      if (top < -1) bad.push(id + ' 頭が切れる ' + im.file);
      if (chin > m.lim + 1) bad.push(id + ' 顎が操作の行・本文枠に隠れる ' + im.file + ' ' + Math.round(chin) + '>' + Math.round(m.lim));
    }
  }
  check(size + '：田原（初対面・捕球・求婚・試合）と武藤（初登場・野原との場面）の立ち絵が読み込まれ、頭が切れず、顎が操作の行と本文枠より上に入る', bad.length === 0, bad.slice(0, 4).join(' / '));
  const a = rects['c26a-001'], g = rects['c32i-001'];
  check(size + '：田原の練習着と試合用で、位置と大きさが同じ（衣装の切り替えで体が跳ねない）', a && g && ['top', 'h', 'left', 'right'].every((k) => Math.abs(a[k] - g[k]) < 1), JSON.stringify([a, g]));
  if (full) {
    // 進め方と再開：同じ画像と配置
    const goTo = async (id) => { await page.evaluate(([key, at]) => { const raw = JSON.parse(localStorage.getItem(key)); raw.auto.at = at; localStorage.setItem(key, JSON.stringify(raw)); }, [SAVE_KEY, id]); await resumeHere(page); };
    const sig = (m) => m.imgs.map((i) => i.file + '@' + Math.round(i.top) + ',' + Math.round(i.left) + ',' + Math.round(i.h)).join('+');
    await page.evaluate(() => KIT.goLine('c26-001', { jump: true, instant: true }));
    const base = sig(await measure());
    await goTo('c26-001'); const r1 = sig(await measure());
    await goTo('c25-019'); for (let i = 0; i < 60 && (await page.evaluate(() => KIT.s.lineId)) !== 'c26-001'; i++) await advance(page);
    const r2 = sig(await measure());
    // c26-001 の手前までを既読にする（c26-001 は未読のまま。既読SKIP と「次の選択肢まで」はそこで止まる）
    const seenUpTo = () => page.evaluate(() => { const ids = [...KIT.byId.keys()]; KIT.s.seen = new Set(); for (const id of ids.slice(ids.indexOf('csecond-001'), ids.indexOf('c26-001'))) KIT.s.seen.add(id + '#' + KitValidate.hashLine(KIT.byId.get(id).line)); KIT.persist(); });
    await seenUpTo();
    await goTo('csecond-001'); await clickText(page, '既読SKIP');
    await page.waitForFunction(() => !KIT.s.skip_on, null, { timeout: 15000 }).catch(() => {});
    const r3 = sig(await measure()); const l3 = await page.evaluate(() => KIT.s.lineId);
    await seenUpTo();
    await goTo('csecond-001'); await clickText(page, '次の選択肢まで（既読の文章だけを進めます）');
    const r4 = sig(await measure()); const l4 = await page.evaluate(() => KIT.s.lineId);
    check(size + '：c26-001 の田原と大山は、保存からの再開・通常の送り・既読SKIP・「次の選択肢まで」で同じ画像と配置になる', [r1, r2, r3, r4].every((r) => r === base) && l3 === 'c26-001' && l4 === 'c26-001', JSON.stringify({ base, r1, r2, r3, r4, l3, l4 }));
  }
  await ctx.close();
}

// 一枚絵の導入で絵だけを見せる間は、ゲーム内の UI をすべて隠し、操作もできない（game-reveal.js、docs/04-system.md）
async function revealUiFlow(browser, viewport, full) {
  const size = viewport.width + '×' + viewport.height;
  section('一枚絵の導入：絵だけの間は UI をすべて隠す（' + size + '）');
  const ctx = await browser.newContext({ viewport });
  const page = await openGame(ctx, { speedZero: true });
  await clickText(page, 'はじめから');
  await settled(page);
  const goTo = async (id) => {
    await page.evaluate(([key, at]) => { const raw = JSON.parse(localStorage.getItem(key)); raw.auto.at = at; localStorage.setItem(key, JSON.stringify(raw)); }, [SAVE_KEY, id]);
    await resumeHere(page);
  };
  const waitPhase = (ph) => page.waitForFunction((p) => GAME_REVEAL.phase === p, ph, { timeout: 10000 }).catch(() => {});
  // 作品画面の UI の表示状態・位置と、入力の結果
  const st = () => page.evaluate(() => {
    const R = (e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map((v) => Math.round(v * 10) / 10).join(','); };
    const vis = (e) => getComputedStyle(e).visibility === 'visible' && !e.closest('[hidden]') && e.getClientRects().length > 0;
    const play = KIT.ui.play;
    const ctrls = [...play.querySelectorAll('.kit-bar button')];
    const shown = ctrls.filter((b) => !b.closest('[hidden]') && b.getClientRects().length > 0); // 通常時に表に出ているボタン
    const line = KIT.byId.get(KIT.s.lineId).line;
    const a = document.activeElement;
    return {
      line: KIT.s.lineId, phase: GAME_REVEAL.phase, timer: !!GAME_REVEAL.timer, inert: play.inert,
      scene: vis(KIT.ui.scene), dialogue: vis(KIT.ui.dialogue), page: vis(KIT.ui.page), pageText: KIT.ui.page.textContent,
      buttons: shown.map((b) => (b.getAttribute('aria-label') || b.textContent.trim()) + ':' + (vis(b) ? 'v' : 'h')).join(' '),
      anyVisible: [...play.querySelectorAll('*')].some(vis), menuOpen: !!(window.GAME_LAYOUT && GAME_LAYOUT.menuOpen),
      focusIn: !!(a && a !== document.body && play.contains(a)),
      prose: KIT.ui.prose.textContent === line.text, seen: KIT.s.seen.has(line.id + '#' + KitValidate.hashLine(line)),
      auto: KIT.s.auto_on, skip: KIT.s.skip_on, modal: KIT.isModalOpen(), screen: KIT.s.screen,
      rects: [KIT.ui.dialogue, KIT.ui.scene, KIT.ui.page, ...shown].map(R).join('|'), autoRect: (() => { const r = KIT.ui.autoBtn.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })(),
      k: window.GAME_LAYOUT ? GAME_LAYOUT.k : 1, ph: KIT.host.style.getPropertyValue('--ph'),
      cgRect: KIT.ui.cg.hidden ? '' : R(KIT.ui.cg),
    };
  });
  const targets = [['c04-004', 'c04-005', '美空の登場'], ['c20-003', 'c20-004', '美空の涙'], ['c29h-011', 'c29h-012', '影の笑み'], ['c35-018', 'c35-019', '満面の笑み']];
  for (const [prev, at, name] of targets) {
    await goTo(prev);
    const before = await st();
    await advance(page);
    await waitPhase('hidden');
    const h = await st();
    check(size + '：' + name + '（' + at + '）の絵だけの間は、本文枠・場面名・ページ数・AUTO・既読SKIP・メニューなど作品画面の UI がすべて見えず、作品画面は inert', h.line === at && h.phase === 'hidden' && !h.scene && !h.dialogue && !h.page && !h.anyVisible && h.inert && !/:v/.test(h.buttons) && h.buttons.length > 0, JSON.stringify({ h: [h.line, h.phase, h.scene, h.dialogue, h.page, h.anyVisible, h.inert], b: h.buttons }));
    check(size + '：' + name + '：隠しても UI の位置・大きさ、一枚絵、立ち絵の尺度は変わらず、本文は既読にしない', h.rects === before.rects && h.k === before.k && h.ph === before.ph && !h.seen && !h.prose, JSON.stringify({ b: before.rects, h: h.rects, k: [before.k, h.k] }));
    if (at === 'c04-005') await snap(page, 'reveal-ui-' + viewport.width + 'x' + viewport.height + '-hidden');
    // Tab：見えないボタンへフォーカスが移らない
    await page.keyboard.press('Tab'); await page.keyboard.press('Tab');
    const t = await st();
    check(size + '：' + name + '：絵だけの間は Tab でも見えないボタンにフォーカスが移らない', !t.focusIn && t.phase === 'hidden', JSON.stringify({ focusIn: t.focusIn, phase: t.phase }));
    // 元の AUTO ボタンの位置をクリック：AUTO は入らず、同じ行の本文と UI を戻す
    await page.mouse.click(before.autoRect.x, before.autoRect.y);
    await page.waitForTimeout(100);
    const v = await st();
    check(size + '：' + name + '：元の AUTO ボタンの位置を押すと、AUTO は入らず、同じ行の本文と UI を戻す（次の行へ進まない）', v.line === at && v.phase === 'none' && !v.auto && !v.skip && !v.modal && !v.inert && v.dialogue && v.scene && v.page && !/:h/.test(v.buttons) && v.prose && v.seen && !v.timer, JSON.stringify(v));
    check(size + '：' + name + '：戻したとき、本文枠・操作の行・一枚絵の位置と大きさが跳ねず、立ち絵の尺度も同じ', v.rects === before.rects && v.cgRect === h.cgRect && v.k === before.k && v.ph === before.ph, JSON.stringify({ b: before.rects, v: v.rects }));
    if (at === 'c04-005') await snap(page, 'reveal-ui-' + viewport.width + 'x' + viewport.height + '-shown');
  }
  // 送りキー：フォーカスしていたボタンを押さず、同じ行を戻す
  await goTo('c20-003');
  await page.evaluate(() => KIT.ui.skipBtn.focus());
  await page.evaluate(() => KIT.next());
  await waitPhase('hidden');
  let k = await st();
  check(size + '：ボタンにフォーカスがあっても、絵だけの間はフォーカスを外す', k.phase === 'hidden' && !k.focusIn, JSON.stringify(k.focusIn));
  await page.keyboard.press('Enter'); await page.waitForTimeout(80);
  k = await st();
  check(size + '：絵だけの間の Enter は、ボタンを押さず（既読SKIP が入らない）、同じ行の本文と UI を戻す', k.line === 'c20-004' && k.phase === 'none' && !k.skip && !k.auto && k.prose && k.page && !k.inert, JSON.stringify(k));
  await page.keyboard.press('Space'); await page.waitForTimeout(80);
  check(size + '：戻したあとの送りキーで、次の行（c20-005）へ進む（本文を読み飛ばさない）', (await st()).line === 'c20-005');
  // 通常の一枚絵（剛 c24-011）・本文と同時に出す一枚絵（就任初日 c11m-001k）は UI を隠さない
  for (const [prev, at] of [['c24-010', 'c24-011'], ['c11m-001j', 'c11m-001k']]) {
    await goTo(prev); await advance(page); await settled(page);
    k = await st();
    check(size + '：通常の一枚絵の行（' + at + '）では UI が見え、作品画面は inert にならない', k.line === at && k.phase === 'none' && k.cgRect !== '' && k.dialogue && k.page && !/:h/.test(k.buttons) && !k.inert, JSON.stringify(k));
  }
  if (full) {
    // メニューを開いた状態から導入へ：メニューを閉じ、戻したときに開き直さない
    const compact = await page.evaluate(() => GAME_LAYOUT.compact);
    if (compact) {
      await goTo('c35-018');
      await page.getByRole('button', { name: 'メニュー', exact: true }).click();
      await page.evaluate(() => KIT.next());
      await waitPhase('hidden');
      const m1 = await st();
      await page.mouse.click(Math.round(viewport.width / 2), Math.round(viewport.height * 0.3)); await page.waitForTimeout(80);
      const m2 = await st();
      check(size + '：メニューを開いたまま導入に入ると、メニューは閉じて見えず、戻したあとも開き直さない', !m1.menuOpen && !m1.anyVisible && m2.phase === 'none' && !m2.menuOpen && m2.line === 'c35-019' && m2.prose, JSON.stringify({ m1: [m1.menuOpen, m1.anyVisible], m2: [m2.phase, m2.menuOpen, m2.line] }));
      // 元のメニューボタンの位置を押しても、メニューは開かず、同じ行を戻す
      await goTo('c35-018'); await advance(page); await waitPhase('hidden');
      const box = await page.evaluate(() => { const r = document.querySelector('.game-menu-btn').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
      await page.mouse.click(box.x, box.y); await page.waitForTimeout(80);
      k = await st();
      check(size + '：元のメニューボタンの位置を押すと、メニューは開かず、同じ行の本文と UI を戻す', k.line === 'c35-019' && k.phase === 'none' && !k.menuOpen && k.prose, JSON.stringify(k));
    } else {
      // PC：元のセーブ・タイトルの位置を押しても、モーダル・タイトルへ移らない
      for (const label of ['セーブ', 'タイトル']) {
        await goTo('c35-018'); await advance(page); await waitPhase('hidden');
        const box = await page.evaluate((label) => { const b = [...document.querySelectorAll('.kit-bar .kit-btn')].find((x) => x.textContent.trim() === label); const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, label);
        await page.mouse.click(box.x, box.y); await page.waitForTimeout(80);
        k = await st();
        check(size + '：元の「' + label + '」の位置を押すと、その機能は動かず、同じ行の本文と UI を戻す', k.screen === 'play' && !k.modal && k.line === 'c35-019' && k.phase === 'none' && k.prose, JSON.stringify(k));
      }
    }
    // AUTO：約1秒で戻り、手で先に戻すとタイマーを残さない（タイマーは同時に1本）
    await goTo('c29h-011');
    await clickText(page, 'AUTO');
    await page.waitForFunction(() => KIT.s.lineId === 'c29h-012', null, { timeout: 15000 });
    await waitPhase('hidden');
    const a1 = await st();
    await waitPhase('none');
    const a2 = await st();
    check(size + '：AUTO：絵だけの間は UI が見えず、約1秒後に同じ行の本文と UI を戻す', a1.phase === 'hidden' && !a1.anyVisible && a1.timer && a2.line === 'c29h-012' && a2.page && a2.dialogue && !a2.inert, JSON.stringify({ a1: [a1.phase, a1.anyVisible, a1.timer], a2: [a2.line, a2.page] }));
    await clickText(page, 'AUTO');
    // 既読SKIP：既読の対象行は導入を省き、UI を隠さない
    await goTo('c20-003');
    await page.evaluate(() => { window.__hid = 0; const tick = () => { if (KIT.ui.play.classList.contains('game-reveal-hidden') || KIT.ui.play.inert) window.__hid++; if (KIT.s.skip_on) requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
    await clickText(page, '既読SKIP');
    await page.waitForFunction(() => !KIT.s.skip_on, null, { timeout: 30000 }).catch(() => {});
    if (await page.evaluate(() => KIT.s.skip_on)) await clickText(page, '既読SKIP');
    await settled(page);
    k = await st();
    check(size + '：既読SKIP：既読の対象行では導入を省き、UI を隠さない（止まったあとも隠れたままにならない）', (await page.evaluate(() => window.__hid)) === 0 && k.phase === 'none' && !k.inert && k.page, JSON.stringify(k));
    // 保存からの再開：絵だけの間に保存 → 再開は本文と UI が見える
    await goTo('c35-018'); await advance(page); await waitPhase('hidden');
    await resumeHere(page);
    k = await st();
    check(size + '：絵だけの間の保存から再開すると、本文と UI が見える状態から始まる', k.line === 'c35-019' && k.phase === 'none' && !k.inert && k.page && k.dialogue && k.prose, JSON.stringify(k));
    // タイトル往復（キットの関数で移る）
    await goTo('c35-018'); await advance(page); await waitPhase('hidden');
    await page.evaluate(() => KIT.showTitle());
    await page.waitForFunction(() => KIT.s.screen === 'title');
    const tt = await st();
    await clickText(page, 'つづきから'); await page.waitForFunction(() => KIT.s.screen === 'play'); await settled(page);
    k = await st();
    check(size + '：絵だけの間にタイトルへ移ると、隠した状態と inert を残さず、つづきからは本文と UI が見える', tt.phase === 'none' && !tt.inert && !tt.timer && k.phase === 'none' && !k.inert && k.page && k.prose, JSON.stringify({ tt: [tt.phase, tt.inert], k: [k.phase, k.inert, k.page] }));
    // 回転：縦向きの案内が出たら、隠した状態を残さず同じ行の本文と UI を戻す
    await goTo('c20-003'); await advance(page); await waitPhase('hidden');
    await page.setViewportSize({ width: viewport.height, height: viewport.width }); await page.waitForTimeout(200);
    const rot = await st();
    await page.setViewportSize(viewport); await page.waitForTimeout(250);
    k = await st();
    check(size + '：絵だけの間に回転すると、隠した状態を残さず、横向きに戻すと同じ行の本文と UI が見え、配置も元どおり', rot.phase === 'none' && !rot.inert && !rot.timer && k.line === 'c20-004' && k.phase === 'none' && k.prose && k.page && !k.inert && k.k === (await st()).k, JSON.stringify({ rot: [rot.phase, rot.inert], k: [k.line, k.phase, k.prose, k.page] }));
    // 表示領域の高さの変化（ブラウザのバーの開閉に相当）：UI は隠したまま再表示されず、タップで戻せる
    await goTo('c35-018'); await advance(page); await waitPhase('hidden');
    await page.setViewportSize({ width: viewport.width, height: viewport.height + 40 }); await page.waitForTimeout(200);
    const rs = await st();
    await page.setViewportSize(viewport); await page.waitForTimeout(200);
    const rs2 = await st();
    await page.mouse.click(Math.round(viewport.width / 2), Math.round(viewport.height * 0.3)); await page.waitForTimeout(80);
    k = await st();
    check(size + '：絵だけの間に表示領域の高さが変わっても、操作の行やページ数だけが再表示されず、タップで同じ行の本文と UI を戻す', rs.phase === 'hidden' && !rs.anyVisible && rs.inert && rs2.phase === 'hidden' && !rs2.anyVisible && k.line === 'c35-019' && k.phase === 'none' && k.page && !k.inert, JSON.stringify({ rs: [rs.phase, rs.anyVisible], k: [k.line, k.phase] }));
  }
  await ctx.close();
}

// 佐々木の本塁打から翌朝・北陵戦の回想まで（docs/scenario/02-first-summer.md、docs/03-assets-and-staging.md）
async function sasakiMorningFlow(browser, viewport, full) {
  const size = viewport.width + '×' + viewport.height;
  section('本塁打後と翌朝の佐々木（' + size + '）');
  const ctx = await browser.newContext({ viewport });
  const page = await openGame(ctx, { speedZero: true });
  await clickText(page, 'はじめから');
  await settled(page);
  const goTo = async (id) => {
    await page.evaluate(([key, at]) => { const raw = JSON.parse(localStorage.getItem(key)); raw.auto.at = at; localStorage.setItem(key, JSON.stringify(raw)); }, [SAVE_KEY, id]);
    await resumeHere(page);
  };
  // 表示：立ち絵（ファイル・枠）、顔（元画像の上から 30〜260px）が画面内で本文枠・操作の行より上にあるか、左右の顔が重ならないか、本文が枠に収まるか
  const st = () => settled(page).then(() => page.waitForFunction(() => [...document.querySelectorAll('.kit-portrait img')].every((i) => i.complete), null, { timeout: 8000 }).catch(() => {})).then(() => page.evaluate(() => {
    const lim = Math.min(document.querySelector('.kit-bar').getBoundingClientRect().top, KIT.ui.dialogue.getBoundingClientRect().top);
    const imgs = [...document.querySelectorAll('.kit-portrait img')].map((i) => { const r = i.getBoundingClientRect(); return { file: i.getAttribute('src').split('/').pop().replace('.webp', ''), slot: i.closest('.kit-portrait-left') ? 'L' : 'R', top: r.top + 30 / 1280 * r.height, chin: r.top + 260 / 1280 * r.height, left: r.left + 0.2 * r.width, right: r.right - 0.2 * r.width, faceL: r.left + 0.3 * r.width, faceR: r.right - 0.3 * r.width, vw: innerWidth }; });
    const pr = KIT.ui.prose, d = KIT.ui.dialogue.getBoundingClientRect(), p = pr.getBoundingClientRect();
    return { line: KIT.s.lineId, ports: imgs.map((i) => i.slot + ':' + i.file).sort().join('+'), faceOk: imgs.every((i) => i.top >= -1 && i.chin <= lim + 1 && i.left >= -1 && i.right <= i.vw + 1),
      apart: imgs.length < 2 || imgs[0].faceR <= imgs[1].faceL || imgs[1].faceR <= imgs[0].faceL, // 顔の幅（中央の4割）で判定。肩・腕の端の重なりは従来の2人の場面と同じく許容 cg: KIT.ui.cg.hidden ? '' : KIT.ui.cg.getAttribute('src').split('/').pop(),
      fb: KIT.host.classList.contains('game-flashback'), scene: KIT.ui.scene.textContent, textFits: p.bottom <= d.bottom + 1 && pr.scrollWidth <= pr.clientWidth + 1 && p.top >= d.top - 1 };
  }));
  const D = 'R:sasaki-game-uniform-daydream', M = 'L:sasaki-game-uniform-daydream+R:oyama-practice-normal';
  const WANT = { 'c16-014': '', 'c16-015': D, 'c16-016': '', 'c16-017': '', 'cnews-013': 'R:oyama-practice-normal', 'cnews-013a': M, 'cnews-013b': M, 'cnews-014': 'R:oyama-practice-normal', 'cnews-015': '', 'cnews-016': '', 'c17-001': '', 'c17-002': 'R:misora-game-uniform-normal' };
  // 通常送り：c16-014〜c16-017、cnews-013〜c17-002
  const bad = [];
  for (const [from, to] of [['c16-014', 'c16-017'], ['cnews-013', 'c17-002']]) {
    await goTo(from);
    for (let i = 0; i < 12; i++) {
      const s = await st();
      if (WANT[s.line] !== undefined && s.ports !== WANT[s.line]) bad.push(s.line + ' ' + s.ports);
      if (!s.faceOk || !s.apart || !s.textFits) bad.push(s.line + ' 見切れ・重なり ' + JSON.stringify(s));
      if (s.line === 'c16-015' || s.line === 'cnews-013a') await snap(page, 'sasaki-' + viewport.width + 'x' + viewport.height + '-' + s.line);
      if (s.line === to) break;
      await advance(page);
    }
  }
  check(size + '：通常送りで、陶酔の佐々木は c16-015（右）と cnews-013a〜cnews-013b（左、右は大山）だけに出て、c16-016・cnews-014 で消える。顔と本文は見切れず、左右の顔は重ならない', bad.length === 0, bad.slice(0, 3).join(' / '));
  // 回想への入り：c17-001 は通常、c17-002 から回想（色調）、神条家（c17-007）で現在へ戻る
  await goTo('c17-001'); const r1 = await st();
  await advance(page); const r2 = await st();
  await goTo('c17-007'); const r3 = await st();
  check(size + '：翌朝のスコアブック（cnews-016 → c17-001）から北陵戦の回想（c17-002）へ入り、神条家（c17-007）で現在へ戻る。回想の色調と場面案内は従来どおり', !r1.fb && r2.line === 'c17-002' && r2.fb && /回想/.test(r2.scene) && !r3.fb && /神条家/.test(r3.scene) && !r1.ports.includes('sasaki'), JSON.stringify([r1, r2, r3].map((r) => [r.line, r.fb, r.scene, r.ports])));
  if (full) {
    // 保存からの再開
    const rb = [];
    for (const id of ['c16-015', 'c16-016', 'cnews-013a', 'cnews-013b', 'cnews-014', 'c17-001']) { await goTo(id); const s = await st(); if (s.line !== id || s.ports !== WANT[id]) rb.push(id + ' ' + s.ports); }
    check(size + '：c16-015・c16-016・cnews-013a・cnews-013b・cnews-014・c17-001 の保存から再開すると、同じ立ち絵（差分の有無）になる', rb.length === 0, rb.join(' / '));
    // AUTO・既読SKIP・次の選択肢まで：表示した行ごとの立ち絵を記録し、差分が範囲外に出ない
    const record = () => page.evaluate(() => { window.__rec = []; window.__recOn = true; const tick = () => { if (KIT.s.screen === 'play' && !KIT_STAGE.pending) { const k = KIT.s.lineId + '|' + [...document.querySelectorAll('.kit-portrait img')].map((p) => p.getAttribute('src').split('/').pop()).join('+'); if (window.__rec.at(-1) !== k) window.__rec.push(k); } if (window.__recOn) requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
    const leaks = async () => (await page.evaluate(() => { window.__recOn = false; return window.__rec; })).filter((k) => { const [id, p] = k.split('|'); return p.includes('daydream') && !['c16-004a', 'c16-015', 'cnews-013a', 'cnews-013b'].includes(id); });
    const ALLOWED = ['c16-004a', 'c16-015', 'cnews-013a', 'cnews-013b'];
    const markSeen = (a, b) => page.evaluate(([a, b]) => { const ids = [...KIT.byId.keys()]; for (const id of ids.slice(ids.indexOf(a), ids.indexOf(b))) KIT.s.seen.add(id + '#' + KitValidate.hashLine(KIT.byId.get(id).line)); KIT.persist(); }, [a, b]);
    await goTo('cnews-012'); await page.evaluate(() => { KIT.s.speed = 30; });
    await record(); await clickText(page, 'AUTO');
    await page.waitForFunction(() => KIT.s.lineId === 'c17-001', null, { timeout: 60000 }).catch(() => {});
    await clickText(page, 'AUTO'); await page.evaluate(() => { KIT.s.speed = 0; });
    const la = await leaks(); const sa = await st();
    check(size + '：AUTO で cnews-012 から c17-001 まで進めても、差分は二言の間だけで、回想の前に残らない', la.length === 0 && sa.line === 'c17-001' && !sa.ports.includes('sasaki'), la.join(' / ') + ' ' + sa.line);
    await markSeen('c16-001', 'c17-003');
    await goTo('c16-014'); await record(); await clickText(page, '既読SKIP');
    await page.waitForFunction(() => !KIT.s.skip_on, null, { timeout: 60000 }).catch(() => {});
    if (await page.evaluate(() => KIT.s.skip_on)) await clickText(page, '既読SKIP');
    const ls = await leaks(); const ss = await st();
    check(size + '：既読SKIP で c16-014 から回想（c17-003）まで送り抜けても、差分が後の行に残らない', ls.length === 0 && ss.line === 'c17-003' && !ss.ports.includes('sasaki'), ls.join(' / ') + ' ' + ss.line + ' ' + ss.ports);
    await page.evaluate(() => { KIT.s.seen = new Set([...KIT.s.seen].filter((k) => !k.startsWith('c17-003#'))); KIT.persist(); }); // 既読SKIP で表示した c17-003 を未読に戻す
    await goTo('c16-014'); await clickText(page, '次の選択肢まで（既読の文章だけを進めます）');
    const sn = await st();
    check(size + '：「次の選択肢まで」で c16-014 から最初の未読（c17-003）まで進めても、差分は残らない', sn.line === 'c17-003' && !sn.ports.includes('sasaki'), sn.line + ' ' + sn.ports);
    // 変えた本文（c16-004・cnews-016・c17-001）は、古い本文で読んだ記録があっても未読。追加の二言は既読にならない
    const ss2 = await page.evaluate((key) => {
      const raw = JSON.parse(localStorage.getItem(key));
      const H = (text, speaker) => KitValidate.hashLine(speaker ? { speaker, text } : { text });
      const old = { 'c16-004': '佐々木の目には、打席の白線の先で白いヴェールが揺れていた。\n花嫁姿の美空が、さっきベンチで見せたのと同じ小さなうなずきで、\n佐々木を迎えていた。', 'cnews-016': '新聞の切れ端を重ねて机の端に寄せ、次の試合のページを開いた。', 'c17-001': '北陵戦のスコアを清書していて、\n試合の途中で美空監督が笑ったのを思い出した。' };
      raw.seen = raw.seen.filter((k) => !/^(c16-004|cnews-016|c17-001|cnews-013a|cnews-013b)#/.test(k)).concat(Object.entries(old).map(([id, t]) => id + '#' + H(t)));
      raw.auto.at = 'cnews-012';
      localStorage.setItem(key, JSON.stringify(raw));
      return raw.seen.length;
    }, SAVE_KEY);
    await resumeHere(page);
    const rs = await page.evaluate(() => { const has = (id) => KIT.s.seen.has(id + '#' + KitValidate.hashLine(KIT.byId.get(id).line)); return { c16004: has('c16-004'), cnews016: has('cnews-016'), c17001: has('c17-001'), a: has('cnews-013a'), b: has('cnews-013b'), keep: has('c16-005') && has('cnews-015'), line: KIT.s.lineId }; });
    check(size + '：古い本文で読んだ c16-004・cnews-016・c17-001 は未読として扱い、追加の二言も未読。ほかの既読と保存位置は残る', ss2 > 0 && !rs.c16004 && !rs.cnews016 && !rs.c17001 && !rs.a && !rs.b && rs.keep && rs.line === 'cnews-012', JSON.stringify(rs));
    await clickText(page, '既読SKIP');
    await page.waitForFunction(() => !KIT.s.skip_on, null, { timeout: 30000 }).catch(() => {});
    const st2 = await st();
    check(size + '：既読SKIP は追加の二言（未読の cnews-013a）で止まり、既読にしない', st2.line === 'cnews-013a' && st2.ports === M, st2.line + ' ' + st2.ports);
  }
  await ctx.close();
}

// 本文の点検（docs/01-story-guide.md）：龍成戦の大山の心の声（c29h-013a）と、変更した本文の表示
async function proofreadFlow(browser, viewport, full) {
  const size = viewport.width + '×' + viewport.height;
  section('本文の点検と龍成戦の大山の心の声（' + size + '）');
  const ctx = await browser.newContext({ viewport });
  const page = await openGame(ctx, { speedZero: true });
  await clickText(page, 'はじめから');
  await settled(page);
  const goTo = async (id, flags = {}) => {
    await page.evaluate(([key, at, fl]) => { const raw = JSON.parse(localStorage.getItem(key)); raw.auto = { ...raw.auto, at, flags: { ...raw.auto.flags, ...fl } }; localStorage.setItem(key, JSON.stringify(raw)); }, [SAVE_KEY, id, flags]);
    await resumeHere(page);
  };
  const st = () => settled(page).then(() => page.waitForFunction(() => [...document.querySelectorAll('.kit-portrait img')].every((i) => i.complete), null, { timeout: 8000 }).catch(() => {})).then(() => page.evaluate(() => {
    const line = KIT.byId.get(KIT.s.lineId).line;
    const lim = Math.min(document.querySelector('.kit-bar').getBoundingClientRect().top, KIT.ui.dialogue.getBoundingClientRect().top);
    const pr = KIT.ui.prose, d = KIT.ui.dialogue.getBoundingClientRect(), p = pr.getBoundingClientRect();
    const imgs = [...document.querySelectorAll('.kit-portrait img')].map((i) => { const r = i.getBoundingClientRect(); return { file: i.getAttribute('src').split('/').pop().replace('.webp', ''), slot: i.closest('.kit-portrait-left') ? 'L' : 'R', top: r.top + 77 / 1280 * r.height, chin: r.top + 260 / 1280 * r.height }; });
    return { line: KIT.s.lineId, speaker: KIT.ui.speaker.hidden ? '' : KIT.ui.speaker.textContent, prose: pr.textContent === line.text, fits: p.bottom <= d.bottom + 1 && p.top >= d.top - 1 && pr.scrollWidth <= pr.clientWidth + 1 && pr.scrollHeight <= pr.clientHeight + 1,
      ports: imgs.map((i) => i.slot + ':' + i.file).join('+'), faceOk: imgs.every((i) => i.top >= -1 && i.chin <= lim + 1), cg: KIT.ui.cg.hidden ? '' : KIT.ui.cg.getAttribute('src').split('/').pop().replace('.webp', ''),
      seen: KIT.s.seen.has(line.id + '#' + KitValidate.hashLine(line)), phase: window.GAME_REVEAL ? GAME_REVEAL.phase : 'none' };
  }));
  // 変更・追加した本文が本文枠に収まる（はみ出し・欠けがない）
  const bad = [];
  for (const id of ['c06-009b', 'c08-024', 'c09t-009', 'csecond-009', 'c19-001', 'c29h-011', 'c29h-013a', 'c30-010e', 'c33j-003']) {
    await page.evaluate((id) => KIT.goLine(id, { jump: true, instant: true }), id);
    const s = await st();
    if (s.line !== id || !s.prose || !s.fits) bad.push(id + ' ' + JSON.stringify(s));
  }
  check(size + '：変更・追加した本文（c06-009b ほか9行）が、本文枠に欠けずに収まる', bad.length === 0, bad.slice(0, 2).join(' / '));
  // 採用した本文修正（5-3 大山の初球、5-6 美空の口調、5-13 帝嶺学院の紹介と斎藤・大山の会話、5-26 田原・小宮と平野の評価）
  const ADOPTED = ['c03-042-p1', 'c03-042-p1a', 'c03-042-p1b', 'c03-042-p1c', 'c03-042-p2', 'c06e-006', 'c13-001', 'c13-001a', 'c13-001b', 'c13-001c', 'c13-001d', 'c13-002',
    'c13-017', 'c13-018', 'c13-019', 'c26a-003', 'c26a-006a', 'c26a-008', 'c26b-005a', 'c26b-007',
    // 本文の微調整（地の文の心の声・河本の8勝と15勝への平野の反応）
    'c05-012', 'c06a-004', 'c09e-006', 'c10-012-p1', 'c10-030', 'c10-033-p1', 'c12-016', 'c21-009', 'c24a-005',
    // 本文の微調整（初練習の返事と同級生の会話、試合中の配球・捕手・短い報告の言葉）
    'c02-011', 'c02-012', 'c02e-009-p1', 'c30-010g-p3', 'c32a-002', 'c32e-001-p4', 'c32i-004', 'c33g-001-p2', 'c33i-003a', 'c33k-001n', 'c33k-001o'];
  const badA = [];
  for (const id of ADOPTED) {
    await page.evaluate((id) => KIT.goLine(id, { jump: true, instant: true }), id);
    const s = await st();
    if (s.line !== id || !s.prose || !s.fits || !s.faceOk) badA.push(id + ' ' + JSON.stringify(s));
  }
  check(size + '：採用した本文修正の変更・追加行（' + ADOPTED.length + '行）が、本文枠に欠けずに収まり、立ち絵の顔が隠れない', badA.length === 0, badA.slice(0, 2).join(' / '));
  // 通常送り：追加行は既存の行の間に順に出て、立ち絵は直前の行と同じ（追加行のための画像の指定はない）
  const walkA = async (from, to) => {
    await goTo(from);
    const got = [];
    for (let i = 0; i < 20; i++) {
      const s = await st();
      got.push(s);
      if (s.line === to) break;
      await advance(page);
    }
    return got;
  };
  const routesA = [['c03-042', 'c03-042-p3', ['c03-042', 'c03-042-p1', 'c03-042-p1a', 'c03-042-p1b', 'c03-042-p1c', 'c03-042-p2', 'c03-042-p3'], ['c03-042-p1a', 'c03-042-p1b', 'c03-042-p1c']],
    ['c13-001', 'c13-003', ['c13-001', 'c13-001a', 'c13-001b', 'c13-001c', 'c13-001d', 'c13-002', 'c13-003'], ['c13-001a', 'c13-001b', 'c13-001c', 'c13-001d']],
    ['c26a-005', 'c26a-007', ['c26a-005', 'c26a-006', 'c26a-006a', 'c26a-007'], ['c26a-006a']],
    ['c26b-005', 'c26b-006', ['c26b-005', 'c26b-005a', 'c26b-006'], ['c26b-005a']],
    ['c10-012', 'c10-013', ['c10-012', 'c10-012-p1', 'c10-013'], ['c10-012-p1']],
    ['c10-033', 'c10-033-p1', ['c10-033', 'c10-033-p1'], ['c10-033-p1']]];
  const seqBad = [];
  const portsAt = {};
  for (const [from, to, want, added] of routesA) {
    const got = await walkA(from, to);
    got.forEach((x) => { portsAt[x.line] = x.ports; });
    const ids = got.map((x) => x.line);
    if (JSON.stringify(ids) !== JSON.stringify(want)) seqBad.push(from + ' ' + ids.join(','));
    for (const id of added) { const i = ids.indexOf(id); if (i < 1 || got[i].ports !== got[i - 1].ports || !got[i].prose || !got[i].fits) seqBad.push(id + ' ' + JSON.stringify(got[i])); }
  }
  check(size + '：通常送りで、追加行（c03-042-p1a〜p1c・c13-001a〜d・c26a-006a・c26b-005a・c10-012-p1・c10-033-p1）が既存の行の間に順に出て、立ち絵は直前の行と同じ', seqBad.length === 0, seqBad.slice(0, 3).join(' / '));
  await goTo('c26a-006a');
  const evalTahara = await st();
  await goTo('c26b-005a');
  const evalKomiya = await st();
  check(size + '：平野の評価（c26a-006a・c26b-005a）は平野の台詞として出る', evalTahara.speaker === '平野' && evalKomiya.speaker === '平野', evalTahara.speaker + ' / ' + evalKomiya.speaker);
  // 地の文の心の声（c05-012・c06a-004・c10-030・c24a-005）と、追加の地の文（c10-012-p1）は話者なし。8勝・15勝への反応（c10-033-p1・c12-016）は平野の心の声
  const spk = {};
  for (const id of ['c05-012', 'c06a-004', 'c10-012-p1', 'c10-030', 'c24a-005', 'c21-009', 'c10-033-p1', 'c12-016']) { await goTo(id); spk[id] = (await st()).speaker; }
  check(size + '：c05-012・c06a-004・c10-012-p1・c10-030・c24a-005・c21-009 は地の文（話者なし）、c10-033-p1・c12-016 は平野', ['c05-012', 'c06a-004', 'c10-012-p1', 'c10-030', 'c24a-005', 'c21-009'].every((id) => spk[id] === '') && spk['c10-033-p1'] === '平野' && spk['c12-016'] === '平野', JSON.stringify(spk));
  if (full) {
    // 保存からの再開：追加行の保存から、同じ行・同じ立ち絵で始まる
    const resumeBad = [];
    for (const id of ['c03-042-p1b', 'c13-001b', 'c26a-006a', 'c26b-005a', 'c10-012-p1', 'c10-033-p1']) {
      await goTo(id);
      const s = await st();
      if (s.line !== id || !s.prose || s.ports !== portsAt[id]) resumeBad.push(id + ' ' + JSON.stringify(s));
    }
    check(size + '：追加行（c03-042-p1b・c13-001b・c26a-006a・c26b-005a・c10-012-p1・c10-033-p1）の保存から再開すると、同じ行・同じ立ち絵で始まる', resumeBad.length === 0, resumeBad.join(' / '));
    // 既読：変更前の本文で読んだ行は未読に戻り、追加行も未読。ほかの既読と保存位置は残る。既読SKIP は最初の変更行で止まる
    await page.evaluate((key) => {
      const raw = JSON.parse(localStorage.getItem(key));
      const ids = [...KIT.byId.keys()];
      const H = (id) => id + '#' + KitValidate.hashLine(KIT.byId.get(id).line);
      const old = (id, text) => id + '#' + KitValidate.hashLine({ ...KIT.byId.get(id).line, text });
      raw.seen = ids.slice(ids.indexOf('c13-003'), ids.indexOf('c13-017')).map(H)
        .concat([old('c13-017', 'うん。最後まで曲げなかったね。'), old('c13-018', '次も曲げねえよ。'), old('c13-019', 'じゃあ、楽しみにしてる。'), H('c13-020'),
          old('c26a-003', 'そうですか。わりと普通の球だっぺ。'), H('c26a-004'), H('c26a-006'), H('c26a-007')]);
      raw.auto.at = 'c13-014';
      localStorage.setItem(key, JSON.stringify(raw));
    }, SAVE_KEY);
    await resumeHere(page);
    const rs = await page.evaluate(() => { const has = (id) => KIT.s.seen.has(id + '#' + KitValidate.hashLine(KIT.byId.get(id).line)); return { changed: ['c13-017', 'c13-018', 'c13-019', 'c26a-003'].filter(has), added: ['c13-001a', 'c26a-006a'].filter(has), keep: ['c13-016', 'c13-020', 'c26a-004', 'c26a-007'].every(has), line: KIT.s.lineId }; });
    check(size + '：変更前の本文で読んだ c13-017〜c13-019・c26a-003 は未読、追加行も未読。ほかの既読と保存位置（c13-014）は残る', rs.changed.length === 0 && rs.added.length === 0 && rs.keep && rs.line === 'c13-014', JSON.stringify(rs));
    await clickText(page, '既読SKIP');
    await page.waitForFunction(() => !KIT.s.skip_on, null, { timeout: 30000 }).catch(() => {});
    const sk = await st();
    check(size + '：既読SKIP は c13-014 から送り、変更した c13-017（未読）で止まる', sk.line === 'c13-017', sk.line);
    // 本文の微調整：変更前の本文（c12-016 は話者なしの地の文）で読んだ行は未読、追加行も未読。ほかの既読と保存位置は残り、既読SKIP は追加行で止まる
    await page.evaluate((key) => {
      const raw = JSON.parse(localStorage.getItem(key));
      const ids = [...KIT.byId.keys()];
      const H = (id) => id + '#' + KitValidate.hashLine(KIT.byId.get(id).line);
      const old = (id, line) => id + '#' + KitValidate.hashLine(line);
      raw.seen = ids.slice(ids.indexOf('c10-001'), ids.indexOf('c12-020')).filter((id) => !['c10-012-p1', 'c10-030', 'c10-033-p1', 'c12-016'].includes(id)).map(H)
        .concat([old('c10-030', { id: 'c10-030', text: '河本さんが大山の正面に回った。\nカゴを持ったままの先輩が、場所を空けるように足をずらした。\n止めに入るつもりはなさそうだった。' }),
          old('c12-016', { id: 'c12-016', text: '新聞に載っていた数字は8勝だった。\nあの記事が出るだけでもすごいのに、そこからあと7つ。\nあんな小さな声で言ったのに、\n河本さんがいなくなっても、俺の耳には15という数字が残っていた。' })]);
      raw.auto.at = 'c10-008';
      localStorage.setItem(key, JSON.stringify(raw));
    }, SAVE_KEY);
    await resumeHere(page);
    const rt = await page.evaluate(() => { const has = (id) => KIT.s.seen.has(id + '#' + KitValidate.hashLine(KIT.byId.get(id).line)); return { unread: ['c10-012-p1', 'c10-030', 'c10-033-p1', 'c12-016'].filter(has), keep: ['c10-012', 'c10-013', 'c10-033', 'c12-015', 'c12-017'].every(has), line: KIT.s.lineId }; });
    check(size + '：変更前の本文で読んだ c10-030・c12-016 と追加行 c10-012-p1・c10-033-p1 は未読。ほかの既読と保存位置（c10-008）は残る', rt.unread.length === 0 && rt.keep && rt.line === 'c10-008', JSON.stringify(rt));
    await clickText(page, '既読SKIP');
    await page.waitForFunction(() => !KIT.s.skip_on, null, { timeout: 30000 }).catch(() => {});
    const sk2 = await st();
    check(size + '：既読SKIP は c10-008 から送り、追加した c10-012-p1（未読）で止まる', sk2.line === 'c10-012-p1', sk2.line);
  }
  // 採用した台詞の修正（7件：c02e-003-p15・c08b-006・cwinter-028・cwinter-032・c26e-002-p3・c26e-002-p5・c30-025-p6）と、
  // 日和の「練習の記録」と監督の「選手交代の表」を呼び分けるための前後の地の文（c26e-002-p1・c26e-002-p10）
  const LINES7 = { 'c02e-003-p15': '平野', 'c08b-006': '日和', 'cwinter-028': '平野', 'cwinter-032': '大山', 'c26e-002-p1': '', 'c26e-002-p3': '日和', 'c26e-002-p5': '日和', 'c26e-002-p10': '', 'c30-025-p6': '三浦' };
  const bad7 = [];
  for (const [id, who] of Object.entries(LINES7)) {
    await page.evaluate((id) => KIT.goLine(id, { jump: true, instant: true }), id);
    const s = await st();
    if (s.line !== id || !s.prose || !s.fits || !s.faceOk || s.speaker !== who) bad7.push(id + ' ' + JSON.stringify(s));
  }
  check(size + '：修正した台詞7件と前後の地の文2行（' + Object.keys(LINES7).length + '行）が、元の話者のまま本文枠に欠けずに収まり、立ち絵の顔が隠れない', bad7.length === 0, bad7.slice(0, 2).join(' / '));
  // 通常送り：前後の行の順序は変わらず、修正した行は前の行と同じ立ち絵のまま（画像の指定を変えていない）
  const routes7 = [['c02e-003-p14', 'c02e-003-p16', 'c02e-003-p15'], ['c08b-005', 'c08b-007', 'c08b-006'], ['cwinter-027', 'cwinter-029', 'cwinter-028'], ['cwinter-031', 'cwinter-033', 'cwinter-032'],
    ['c26e-002', 'c26e-002-p2', 'c26e-002-p1'], ['c26e-002-p2', 'c26e-002-p6', 'c26e-002-p3'], ['c26e-002-p9', 'c26e-002-p11', 'c26e-002-p10'], ['c30-025-p5', 'c30-025-p7', 'c30-025-p6']];
  const seq7 = [];
  for (const [from, to, mid] of routes7) {
    const got = await walkA(from, to);
    const ids = got.map((x) => x.line);
    const i = ids.indexOf(mid);
    const order = Object.values(G.scenes).flatMap((sc) => sc.lines.map((l) => l.id));
    const want = order.slice(order.indexOf(from), order.indexOf(to) + 1);
    if (JSON.stringify(ids) !== JSON.stringify(want) || i < 1 || !got[i].prose || !got[i].fits) seq7.push(from + ' ' + ids.join(','));
    else {
      // 立ち絵は、その行の演出の指定から求めたものと同じ（画像の指定は変えていない）
      const wantPorts = (await expectedShown(page, mid)).split('|')[2].split('+').filter(Boolean).sort().join('+');
      const gotPorts = got[i].ports.split('+').filter(Boolean).map((x) => x.slice(2) + '.webp').sort().join('+');
      if (wantPorts !== gotPorts) seq7.push(mid + ' 立ち絵 ' + gotPorts + ' / 指定 ' + wantPorts);
    }
  }
  check(size + '：通常送りで、修正した行は前後の行のあいだに元の順で出て、本文枠に収まり、立ち絵はその行の演出の指定どおり', seq7.length === 0, seq7.slice(0, 3).join(' / '));
  if (full) {
    // 保存からの再開：修正した行の保存から、同じ行・同じ本文で始まる
    const resume7 = [];
    for (const id of ['c08b-006', 'cwinter-032', 'c26e-002-p3', 'c30-025-p6']) { await goTo(id); const s = await st(); if (s.line !== id || !s.prose || s.speaker !== LINES7[id]) resume7.push(id + ' ' + JSON.stringify(s)); }
    check(size + '：修正した行（c08b-006・cwinter-032・c26e-002-p3・c30-025-p6）の保存から再開すると、同じ行・修正後の本文・同じ話者で始まる', resume7.length === 0, resume7.join(' / '));
    // 既読：変更前の本文で読んだ行は未読に戻り、ほかの既読と保存位置は残る。既読SKIP は最初の変更行で止まる
    await page.evaluate((key) => {
      const raw = JSON.parse(localStorage.getItem(key));
      const ids = [...KIT.byId.keys()];
      const H = (id) => id + '#' + KitValidate.hashLine(KIT.byId.get(id).line);
      const old = (id, text) => id + '#' + KitValidate.hashLine({ ...KIT.byId.get(id).line, text });
      const OLD = {
        'c02e-003-p15': 'きた。捕る形は同じなのに、\n止まってからの重さが残る。',
        'c08b-006': '平野くんが、机を拭いてから書いてた日から。',
        'cwinter-028': '中学で、ベースの手前で捕って、踏むのが遅れたことがある。\nそれから毎日、入る足だけやってた。',
        'cwinter-032': 'こいつは入る場所がずれねえ。投げやすい。\n捕りにくいとこに入るやつと組むと、俺の練習が減る。',
        'c26e-002-p1': '7回の守りが終わると、監督が膝の上の組分け表を開いた。\n練習試合の後半は、控えの2年と1年を順に出すと、\n前から決まっていた。',
        'c26e-002-p3': '練習の組分け表、監督に渡してあるの。\n誰がいつ、どこで何をしてたか、全部書いてあるよ。',
        'c26e-002-p5': '代わるね。打球の方向は、私の字で書くから。',
        'c26e-002-p10': '監督は手元の組分け表と俺の顔を、一度ずつ見た。\n自分で読み上げたばかりの表だった。',
        'c30-025-p6': '外野フライで1点、っていうのも数に入れとかないとな。\n1本でつなぐのを待ってたら、9回が来る。',
      };
      raw.seen = ids.slice(ids.indexOf('c08b-001'), ids.indexOf('c08b-007') + 1).filter((id) => !OLD[id]).map(H)
        .concat(['c02e-003-p14', 'c02e-003-p16', 'cwinter-027', 'cwinter-029', 'cwinter-031', 'cwinter-033', 'c26e-002-p2', 'c26e-002-p4', 'c26e-002-p6', 'c26e-002-p9', 'c26e-002-p11', 'c30-025-p5', 'c30-025-p7'].map(H))
        .concat(Object.entries(OLD).map(([id, text]) => old(id, text)));
      raw.auto.at = 'c08b-001';
      localStorage.setItem(key, JSON.stringify(raw));
    }, SAVE_KEY);
    await resumeHere(page);
    const r7 = await page.evaluate((ids) => { const has = (id) => KIT.s.seen.has(id + '#' + KitValidate.hashLine(KIT.byId.get(id).line));
      return { changed: ids.filter(has), keep: ['c08b-005', 'c08b-007', 'c02e-003-p14', 'cwinter-033', 'c26e-002-p4', 'c30-025-p7'].every(has), line: KIT.s.lineId }; }, Object.keys(LINES7));
    check(size + '：変更前の本文で読んだ9行は未読に戻り、ほかの既読と保存位置（c08b-001）は残る', r7.changed.length === 0 && r7.keep && r7.line === 'c08b-001', JSON.stringify(r7));
    await clickText(page, '既読SKIP');
    await page.waitForFunction(() => !KIT.s.skip_on, null, { timeout: 30000 }).catch(() => {});
    const sk7 = await st();
    check(size + '：既読SKIP は c08b-001 から送り、変更した c08b-006（未読）で止まる', sk7.line === 'c08b-006' && sk7.prose, sk7.line);
  }
  // 採用した本文修正（5-5「先輩に聞く」の先輩の本気、5-6 守備のファイル、全編の物の呼び方：質問のメモ・書き写した記録・コピー・組分け表・練習メニューなど）
  const PROPS = ['c05s-003', 'c05s-005', 'c05s-006', 'c05s-007', 'c05s-008a', 'c05s-008b', 'c05s-009', 'c05s-013a', 'c05s-013b', 'c06-002', 'c06-002a', 'c06-002b', 'c06-002c', 'c06-002d',
    'c06a-007', 'c06b-001', 'c08-001', 'c08-001b', 'c08-010', 'c08-002', 'c08-019', 'c08-026', 'c08-027', 'c08-032', 'c08-033', 'c08-034', 'c08-037', 'c08b-001', 'c10-008', 'c10-010',
    'c10-014', 'c10-016', 'c10-028', 'c11s-002', 'c12-017', 'csummer-002', 'csummer-005', 'csummer-015', 'csummer-016', 'csummer-019', 'c15-008', 'c15-020', 'c15-021', 'c16-019', 'c16-024',
    'c22-013a', 'c23-022', 'cwinter-001', 'cwinter-002', 'cwinter-006', 'cwinter-019', 'cwinter-022', 'cwinter-033', 'c26e-002-p1', 'c26e-002-p3', 'c26e-002-p10', 'c29a-001-p2',
    'c29a-001-p17', 'c29a-003', 'c29c-001', 'c29h-005', 'c30-001', 'c32a-004', 'c32k-005', 'c33a-004'];
  const badP = [];
  for (const id of PROPS) {
    await page.evaluate((id) => KIT.goLine(id, { jump: true, instant: true }), id);
    const s = await st();
    if (s.line !== id || !s.prose || !s.fits || !s.faceOk) badP.push(id + ' ' + JSON.stringify(s));
  }
  check(size + '：先輩の本気・守備のファイル・物の呼び方の変更・追加行（' + PROPS.length + '行）が、本文枠に欠けずに収まり、立ち絵の顔が隠れない', badP.length === 0, badP.slice(0, 2).join(' / '));
  const routesP = [['c05s-001', 'c05e-001', ['c05s-001', 'c05s-002', 'c05s-003', 'c05s-004', 'c05s-005', 'c05s-006', 'c05s-007', 'c05s-008', 'c05s-008a', 'c05s-008b', 'c05s-009', 'c05s-010', 'c05s-011', 'c05s-012', 'c05s-013', 'c05s-013a', 'c05s-013b', 'c05s-014', 'c05e-001'], ['c05s-008a', 'c05s-008b', 'c05s-013a', 'c05s-013b']],
    ['c06-001', 'c06-003', ['c06-001', 'c06-002', 'c06-002a', 'c06-002b', 'c06-002c', 'c06-002d', 'c06-003'], ['c06-002a', 'c06-002b', 'c06-002c', 'c06-002d']]];
  const seqP = [];
  const portsP = {};
  for (const [from, to, want, added] of routesP) {
    const got = [];
    await goTo(from);
    for (let i = 0; i < 24; i++) { const s = await st(); got.push(s); if (s.line === to) break; await advance(page); }
    got.forEach((x) => { portsP[x.line] = x.ports; });
    const ids = got.map((x) => x.line);
    if (JSON.stringify(ids) !== JSON.stringify(want)) seqP.push(from + ' ' + ids.join(','));
    for (const id of added) { const i = ids.indexOf(id); if (i < 1 || got[i].ports !== got[i - 1].ports || !got[i].prose || !got[i].fits) seqP.push(id + ' ' + JSON.stringify(got[i])); }
  }
  const mergeP = portsP['c05e-001'];
  check(size + '：通常送りで、「先輩に聞く」の追加行（c05s-008a・b、c05s-013a・b）と守備のファイル（c06-002a〜d）が既存の行の間に順に出て、立ち絵は直前の行と同じ。先輩の分岐から合流（c05e-001、大山の立ち絵）へ進む', seqP.length === 0 && mergeP === 'R:oyama-practice-normal', seqP.slice(0, 3).join(' / ') + ' ' + mergeP);
  if (full) {
    const resumeP = [];
    for (const id of ['c05s-008b', 'c05s-013b', 'c06-002c', 'c08-002']) {
      await goTo(id);
      const s = await st();
      if (s.line !== id || !s.prose || (portsP[id] !== undefined && s.ports !== portsP[id]) || (id === 'c08-002' && s.ports !== 'R:misora-game-uniform-normal')) resumeP.push(id + ' ' + JSON.stringify(s));
    }
    check(size + '：c05s-008b・c05s-013b・c06-002c・c08-002 の保存から再開すると、同じ行・同じ立ち絵で始まる', resumeP.length === 0, resumeP.join(' / '));
    // 既読：変更前の本文で読んだ行は未読に戻り、追加行も未読。ほかの既読と保存位置は残る。既読SKIP は最初の変更行で止まる
    await page.evaluate((key) => {
      const raw = JSON.parse(localStorage.getItem(key));
      const ids = [...KIT.byId.keys()];
      const H = (id) => id + '#' + KitValidate.hashLine(KIT.byId.get(id).line);
      const old = (id, text) => id + '#' + KitValidate.hashLine({ ...KIT.byId.get(id).line, text });
      raw.seen = ['c05s-001', 'c05s-002', 'c05s-004', 'c05s-008', 'c05s-010', 'c05s-011', 'c05s-012', 'c05s-013', 'c05s-014', 'c06-001', 'c06-003'].map(H)
        .concat([old('c05s-003', '入ってから。俺も最初は知らなかったよ。'), old('c05s-006', '野球のことで？'), old('c05s-007', '最初はな。'),
          old('c06-002', '俺はベンチから、打球を拾った選手と送球先を書いていた。\n部室の棚にある守備練習のファイルを見ておくと、\n誰がどこへ動くのか追いやすい。')]);
      raw.auto.at = 'c05s-001';
      localStorage.setItem(key, JSON.stringify(raw));
    }, SAVE_KEY);
    await resumeHere(page);
    const rp = await page.evaluate(() => { const has = (id) => KIT.s.seen.has(id + '#' + KitValidate.hashLine(KIT.byId.get(id).line)); return { changed: ['c05s-003', 'c05s-006', 'c05s-007', 'c06-002'].filter(has), added: ['c05s-008a', 'c05s-013b', 'c06-002a'].filter(has), keep: ['c05s-002', 'c05s-008', 'c05s-013', 'c06-001', 'c06-003'].every(has), line: KIT.s.lineId }; });
    check(size + '：変更前の本文で読んだ c05s-003・c05s-006・c05s-007・c06-002 は未読、追加行も未読。ほかの既読と保存位置（c05s-001）は残る', rp.changed.length === 0 && rp.added.length === 0 && rp.keep && rp.line === 'c05s-001', JSON.stringify(rp));
    await clickText(page, '既読SKIP');
    await page.waitForFunction(() => !KIT.s.skip_on, null, { timeout: 30000 }).catch(() => {});
    const skp = await st();
    check(size + '：既読SKIP は c05s-001 から送り、変更した c05s-003（未読）で止まる', skp.line === 'c05s-003', skp.line);
  }
  // 通常送り：c29h-011 → 一枚絵（c29h-012〜c29h-013）→ 大山の心の声（c29h-013a）→ 敗北の経路（c29j-001）
  const seq = async (flags, want) => {
    await goTo('c29h-011', flags);
    const got = [];
    for (let i = 0; i < 6; i++) {
      await page.waitForFunction(() => !window.GAME_REVEAL || GAME_REVEAL.phase !== 'waiting', null, { timeout: 10000 }).catch(() => {});
      if (await page.evaluate(() => GAME_REVEAL.phase === 'hidden')) await page.evaluate(() => KIT.next());
      const s = await st();
      got.push(s.line + '|' + s.cg + '|' + s.ports + '|' + s.speaker);
      if (s.line === 'c29h-013a' && (!s.faceOk || !s.fits)) got.push('見切れ ' + JSON.stringify(s));
      if (s.line === 'c29h-013a') await snap(page, 'ryusei-oyama-' + viewport.width + 'x' + viewport.height + (flags.ryuseiPrep ? '-win' : '-loss'));
      if (s.line === want.at(-1).split('|')[0]) break;
      await advance(page);
    }
    return { ok: JSON.stringify(got) === JSON.stringify(want), got };
  };
  const common = ['c29h-011||R:misora-game-uniform-normal|', 'c29h-012|c29h-misora-shadowed-smile||', 'c29h-013|c29h-misora-shadowed-smile||野原', 'c29h-013a||R:oyama-game-uniform-normal|大山'];
  const lose = await seq({ ryuseiPrep: false, ryuseiRecovery: false }, [...common, 'c29j-001|||']);
  check(size + '：敗北の経路：影の笑みは c29h-012〜c29h-013、c29h-013a で通常画面に戻って大山（試合用）の心の声、c29j-001 で大山が消える', lose.ok, JSON.stringify(lose.got));
  const win = await seq({ ryuseiPrep: true }, [...common, 'c29i-001||R:oyama-game-uniform-normal|']);
  check(size + '：勝利の経路：c29h-013a の大山から、c29i-001（打順表を差し出す）へ大山の立ち絵のまま続く（一枚絵は残らない）', win.ok, JSON.stringify(win.got));
  if (full) {
    // 保存からの再開
    await goTo('c29h-013a', { ryuseiPrep: false, ryuseiRecovery: false });
    let s = await st();
    check(size + '：c29h-013a の保存から再開すると、一枚絵なしで大山の心の声から始まる', s.line === 'c29h-013a' && s.cg === '' && s.ports === 'R:oyama-game-uniform-normal' && s.speaker === '大山' && s.prose, JSON.stringify(s));
    await goTo('c29h-013');
    s = await st();
    check(size + '：c29h-013 の保存から再開すると、影の笑みの一枚絵で野原の内心（立ち絵なし）', s.line === 'c29h-013' && s.cg === 'c29h-misora-shadowed-smile' && s.ports === '', JSON.stringify(s));
    const record = () => page.evaluate(() => { window.__rec = []; window.__recOn = true; const tick = () => { if (KIT.s.screen === 'play' && !KIT_STAGE.pending) { const cg = KIT.ui.cg; const k = KIT.s.lineId + '|' + (cg.hidden ? '' : cg.getAttribute('src').split('/').pop()) + '|' + [...document.querySelectorAll('.kit-portrait img')].map((p) => p.getAttribute('src').split('/').pop()).join('+'); if (window.__rec.at(-1) !== k) window.__rec.push(k); } if (window.__recOn) requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
    const wrong = async () => (await page.evaluate(() => { window.__recOn = false; return window.__rec; })).filter((k) => { const [id, cg, p] = k.split('|'); return (cg.includes('shadowed-smile') && !['c29h-012', 'c29h-013'].includes(id)) || (id === 'c29h-013a' && (cg || p !== 'oyama-game-uniform-normal.webp')) || (id === 'c29j-001' && p.includes('oyama')); });
    // AUTO（敗北の経路）
    await goTo('c29h-011', { ryuseiPrep: false, ryuseiRecovery: false }); await page.evaluate(() => { KIT.s.speed = 30; });
    await record(); await clickText(page, 'AUTO');
    await page.waitForFunction(() => KIT.s.lineId === 'c29j-001', null, { timeout: 60000 }).catch(() => {});
    await clickText(page, 'AUTO'); await page.evaluate(() => { KIT.s.speed = 0; });
    const wa = await wrong(); s = await st();
    check(size + '：AUTO で c29h-011 から敗北の経路へ進めても、一枚絵は c29h-012〜c29h-013 だけで、大山は c29h-013a で出て c29j-001 で消える', wa.length === 0 && s.line === 'c29j-001' && s.cg === '' && s.ports === '', wa.join(' / ') + ' ' + s.line);
    // 既読SKIP（勝利の経路）・次の選択肢まで
    const markSeen = (a, b) => page.evaluate(([a, b]) => { const ids = [...KIT.byId.keys()]; KIT.s.seen = new Set(); for (const id of ids.slice(ids.indexOf(a), ids.indexOf(b))) KIT.s.seen.add(id + '#' + KitValidate.hashLine(KIT.byId.get(id).line)); KIT.persist(); }, [a, b]);
    await markSeen('c29h-001', 'c29i-003');
    await goTo('c29h-010', { ryuseiPrep: true }); await record(); await clickText(page, '既読SKIP');
    await page.waitForFunction(() => !KIT.s.skip_on, null, { timeout: 60000 }).catch(() => {});
    const wsk = await wrong(); s = await st();
    check(size + '：既読SKIP で c29h-010 から勝利の経路の未読（c29i-003）まで送り抜けても、一枚絵と立ち絵が正しく切り替わる', wsk.length === 0 && s.line === 'c29i-003' && s.cg === '' && s.ports === 'R:oyama-game-uniform-normal', wsk.join(' / ') + ' ' + s.line + ' ' + s.ports);
    await markSeen('c29h-001', 'c29i-003');
    await goTo('c29h-010', { ryuseiPrep: true }); await clickText(page, '次の選択肢まで（既読の文章だけを進めます）');
    s = await st();
    check(size + '：「次の選択肢まで」で c29h-010 から最初の未読（c29i-003）まで進めても、一枚絵は残らず大山の立ち絵', s.line === 'c29i-003' && s.cg === '' && s.ports === 'R:oyama-game-uniform-normal', s.line + ' ' + s.ports);
    // 旧本文で読んだ記録は未読になり、追加の c29h-013a も未読。既読SKIP は c29h-011 で止まる
    await page.evaluate((key) => {
      const raw = JSON.parse(localStorage.getItem(key));
      const ids = [...KIT.byId.keys()];
      const H = (id) => id + '#' + KitValidate.hashLine(KIT.byId.get(id).line);
      const old = (id, text) => id + '#' + KitValidate.hashLine({ ...KIT.byId.get(id).line, text });
      raw.seen = ids.slice(ids.indexOf('c29h-001'), ids.indexOf('c29h-011')).map(H)
        .concat([old('c29h-011', '鳳翔ベンチ。美空は予約控えを鞄へしまった。\nまだ勝てば小遣いが入る。\n発売日に店へ行くところを思い浮かべると、口元が少し緩んだ。'), H('c29h-012'), H('c29h-013'), old('c19-001', '決勝の朝。日和が貼った打順表に、大山の名前はなかった。\nライトの欄には昨日、代わりに入った先輩の名前があった。')]);
      raw.auto.at = 'c29h-001';
      localStorage.setItem(key, JSON.stringify(raw));
    }, SAVE_KEY);
    await resumeHere(page);
    const rs = await page.evaluate(() => { const has = (id) => KIT.s.seen.has(id + '#' + KitValidate.hashLine(KIT.byId.get(id).line)); return { c11: has('c29h-011'), c13a: has('c29h-013a'), c19: has('c19-001'), keep: has('c29h-010') && has('c29h-013'), line: KIT.s.lineId }; });
    check(size + '：旧本文で読んだ c29h-011・c19-001 は未読として扱い、追加の c29h-013a も未読。ほかの既読と保存位置は残る', !rs.c11 && !rs.c13a && !rs.c19 && rs.keep && rs.line === 'c29h-001', JSON.stringify(rs));
    await clickText(page, '既読SKIP');
    await page.waitForFunction(() => !KIT.s.skip_on, null, { timeout: 30000 }).catch(() => {});
    s = await st();
    check(size + '：既読SKIP は変更した c29h-011（未読）で止まる', s.line === 'c29h-011', s.line);
  }
  // 日和と部員の関係（返礼・信頼の返答）、平野の心の声、北陵戦の朝の先輩の心の声（c14-001e の修正）
  const REL = { 'c08b-008': '平野', 'c14-001e': '先輩', 'csecond-007a': '平野', 'csecond-007b': '平野', 'c26e-002-p5a': '平野', 'c30-025-p13': '岡田', 'c15-015': '先輩' };
  const badR = [];
  for (const [id, who] of Object.entries(REL)) {
    await page.evaluate((id) => KIT.goLine(id, { jump: true, instant: true }), id);
    const s = await st();
    if (s.line !== id || !s.prose || !s.fits || !s.faceOk || s.speaker !== who) badR.push(id + ' ' + JSON.stringify(s));
  }
  check(size + '：日和との関係の追加行・平野の心の声・先輩の心の声（' + Object.keys(REL).length + '行）が、指定の話者で本文枠に欠けずに収まり、立ち絵の顔が隠れない', badR.length === 0, badR.slice(0, 2).join(' / '));
  const routesR = [['c08b-006', 'c09-001', 'c08b-008'], ['c14-001c', 'c14-002-p1', 'c14-001e'], ['csecond-006', 'csecond-008', 'csecond-007a'], ['csecond-006', 'csecond-008', 'csecond-007b'],
    ['c26e-002-p4', 'c26e-002-p6', 'c26e-002-p5a'], ['c30-025-p11', 'c31a-001', 'c30-025-p13']];
  const seqR = [];
  for (const [from, to, mid] of routesR) {
    const got = await walkA(from, to);
    const ids = got.map((x) => x.line);
    const i = ids.indexOf(mid);
    const order = Object.values(G.scenes).flatMap((sc) => sc.lines.map((l) => l.id));
    const want = order.slice(order.indexOf(from), order.indexOf(mid) + 1);
    if (JSON.stringify(ids.slice(0, want.length)) !== JSON.stringify(want) || ids[ids.length - 1] !== to || i < 1 || !got[i].prose || !got[i].fits) seqR.push(from + ' ' + ids.join(','));
    else {
      const wantPorts = (await expectedShown(page, mid)).split('|')[2].split('+').filter(Boolean).sort().join('+');
      const gotPorts = got[i].ports.split('+').filter(Boolean).map((x) => x.slice(2) + '.webp').sort().join('+');
      if (wantPorts !== gotPorts) seqR.push(mid + ' 立ち絵 ' + gotPorts + ' / 指定 ' + wantPorts);
    }
  }
  check(size + '：通常送りで、追加・修正した行は前後の行のあいだに順に出て、次の場面へつながり、立ち絵はその行の演出の指定どおり', seqR.length === 0, seqR.slice(0, 3).join(' / '));
  if (full) {
    const resumeR = [];
    for (const id of ['c08b-008', 'c14-001e', 'csecond-007a', 'c26e-002-p5a', 'c30-025-p13']) { await goTo(id); const s = await st(); if (s.line !== id || !s.prose || s.speaker !== REL[id]) resumeR.push(id + ' ' + JSON.stringify(s)); }
    check(size + '：追加・修正した行の保存から再開すると、同じ行・同じ本文・同じ話者で始まる', resumeR.length === 0, resumeR.join(' / '));
    // 既読：修正前の c14-001e で読んだ記録は未読に戻り、追加行も未読。ほかの既読は残り、既読SKIP は c14-001e で止まる
    await page.evaluate((key) => {
      const raw = JSON.parse(localStorage.getItem(key));
      const ids = [...KIT.byId.keys()];
      const H = (id) => id + '#' + KitValidate.hashLine(KIT.byId.get(id).line);
      raw.seen = ids.slice(ids.indexOf('c14-001'), ids.indexOf('c14-001e')).map(H).concat(['c14-002-p1', 'csecond-007', 'csecond-008', 'c08b-007'].map(H))
        .concat(['c14-001e#' + KitValidate.hashLine({ ...KIT.byId.get('c14-001e').line, text: '（大山ばっかりじゃない。\n俺たちのことも、ちゃんと見てくれてるんだな……。）' })]);
      raw.auto.at = 'c14-001';
      localStorage.setItem(key, JSON.stringify(raw));
    }, SAVE_KEY);
    await resumeHere(page);
    const rr = await page.evaluate(() => { const has = (id) => KIT.s.seen.has(id + '#' + KitValidate.hashLine(KIT.byId.get(id).line));
      return { changed: ['c14-001e', 'c08b-008', 'csecond-007a', 'csecond-007b', 'c26e-002-p5a', 'c30-025-p13'].filter(has), keep: ['c14-001d', 'c14-002-p1', 'csecond-007', 'c08b-007'].every(has), line: KIT.s.lineId }; });
    check(size + '：修正前の本文で読んだ c14-001e と追加行は未読、ほかの既読と保存位置（c14-001）は残る', rr.changed.length === 0 && rr.keep && rr.line === 'c14-001', JSON.stringify(rr));
    await clickText(page, '既読SKIP');
    await page.waitForFunction(() => !KIT.s.skip_on, null, { timeout: 30000 }).catch(() => {});
    const skR = await st();
    check(size + '：既読SKIP は c14-001 から送り、修正した c14-001e（未読）で止まる', skR.line === 'c14-001e' && skR.prose, skR.line);
  }
  await ctx.close();
}


// 2年目5月の連休の練習試合（対北陵。docs/01-story-guide.md、版 2026.12-5）：通常送り（3経路）・決勝前・保存と再開・旧版の移行・既読SKIP・「次の選択肢まで」・AUTO・表示
async function mayScrimmageFlow(browser, viewport, full) {
  const size = viewport.width + '×' + viewport.height;
  section('2年目5月の連休の練習試合（' + size + '）');
  const ctx = await browser.newContext({ viewport });
  const page = await openGame(ctx, { speedZero: true });
  await clickText(page, 'はじめから');
  await settled(page);
  const F0 = Object.fromEntries(Object.entries(G.flags).map(([k, d]) => [k, d.default]));
  const goTo = async (id, flags) => {
    await page.evaluate(([key, at, f]) => { const raw = JSON.parse(localStorage.getItem(key)); raw.auto = { ...raw.auto, at }; if (f) raw.auto.flags = f; localStorage.setItem(key, JSON.stringify(raw)); }, [SAVE_KEY, id, flags || null]);
    await resumeHere(page);
  };
  const st = () => settled(page).then(() => page.evaluate(() => {
    const line = KIT.byId.get(KIT.s.lineId).line;
    const pr = KIT.ui.prose, d = KIT.ui.dialogue.getBoundingClientRect(), p = pr.getBoundingClientRect();
    const cs = [...document.querySelectorAll('.kit-choice')];
    return { line: KIT.s.lineId, scene: KIT.s.scene, speaker: KIT.ui.speaker.hidden ? '' : KIT.ui.speaker.textContent, prose: pr.textContent === line.text, choices: KIT.s.choicesVisible,
      texts: cs.map((c) => c.textContent), choicesOk: cs.every((c) => { const a = c.getBoundingClientRect(); return c.scrollWidth <= c.clientWidth + 1 && a.left >= 0 && a.right <= innerWidth && a.top >= 0 && a.bottom <= innerHeight; }),
      label: document.querySelector('.kit-scene').textContent, flags: { ...KIT.s.flags },
      fits: p.bottom <= d.bottom + 1 && p.top >= d.top - 1 && pr.scrollWidth <= pr.clientWidth + 1 && pr.scrollHeight <= pr.clientHeight + 1 };
  }));
  const LABEL = '2年目・5月の連休｜鳳翔グラウンド';
  const MAY = await page.evaluate(() => Object.fromEntries(['rookies-teirei', 'teirei-scrimmage-fielding', 'teirei-scrimmage-batting', 'teirei-scrimmage-plain', 'rookies-teirei-after', 'finish-it-this-year'].map((k) => [k, KIT_GAME.scenes[k].lines.map((l) => l.id)])));
  const CHANGED = ['c26e-001-p1', 'c26e-001-q1', 'c26e-001-q2', 'c26e-001-p30', 'c26e-001', 'c26e-001-p31', 'c26f-001', 'c26g-001', 'c26h-003', 'c26e-010', 'c33a-002', 'c33a-003', 'c33b-001', 'c33f-003', 'c33g-001-p1', 'c33i-002', 'c33a-001-p10'];
  const bad = [];
  for (const id of CHANGED) {
    await page.evaluate((id) => KIT.goLine(id, { jump: true, instant: true }), id);
    const s = await st();
    if (s.line !== id || !s.prose || !s.fits) bad.push(id + ' ' + JSON.stringify(s));
  }
  check(size + '：変更・追加した行（' + CHANGED.length + '行）が本文枠に欠けずに収まる', bad.length === 0, bad.slice(0, 2).join(' / '));
  if (full) {
    for (const id of ['c26e-001-q1', 'c26e-001-q2', 'c26g-001', 'c33a-002']) { await goTo(id, { ...F0, hiranoBatWork: true }); await waitPortraitLoaded(page); await snap(page, 'may-scrimmage-' + id + '-' + viewport.width + 'x' + viewport.height); }
  }
  // 通常送り：連休の朝 → 試合 → 美空とのやり取り → 経路ごとの出場 → 試合のあと → 5-27
  const routes = [['守備', { ...F0, hiranoFieldWork: true }, 'teirei-scrimmage-fielding'], ['打撃', { ...F0, hiranoBatWork: true }, 'teirei-scrimmage-batting'], ['未選択（旧い保存）', F0, 'teirei-scrimmage-plain']];
  for (const [name, flags, scene] of full ? routes : routes.slice(0, 1)) {
    await goTo('c26e-001-p1', flags);
    const got = [], wrong = [];
    for (let i = 0; i < 70; i++) {
      const s = await st(); got.push(s.line);
      if (!s.prose || !s.fits) wrong.push('欠け ' + s.line);
      if (s.line !== MAY['finish-it-this-year'][0] && s.label !== LABEL) wrong.push('案内 ' + s.line + ' ' + s.label);
      if (s.line === MAY['finish-it-this-year'][0]) break;
      await advance(page);
    }
    const want = [...MAY['rookies-teirei'], ...MAY[scene], ...MAY['rookies-teirei-after'], MAY['finish-it-this-year'][0]];
    check(size + '：' + name + 'の経路を通常送りで、連休の朝（c26e-001-p1）から ' + scene + '・試合のあとを通って 5-27 へ進む。場面名は「' + LABEL + '」のまま', JSON.stringify(got) === JSON.stringify(want) && wrong.length === 0, wrong.slice(0, 3).join(' / ') + ' ' + got.join(','));
  }
  // 決勝前（5-33）：削除した行を通らず、「去年の春」の選択肢で止まる
  await goTo('c33a-001', F0);
  const fg = [];
  for (let i = 0; i < 20; i++) { const s = await st(); if (fg.at(-1) !== s.line) fg.push(s.line); if (s.choices) break; await advance(page); }
  const s33 = await st();
  check(size + '：決勝前（c33a-001〜c33a-004）は削除した行を通らず、選択肢「去年の春と今大会の斎藤の打席を比べる」が見切れずに出る',
    JSON.stringify(fg) === JSON.stringify(['c33a-001', 'c33a-001-p1', 'c33a-001-p2', 'c33a-001-p3', 'c33a-001-p4', 'c33a-001-p10', 'c33a-001-p11', 'c33a-001-p12', 'c33a-002', 'c33a-003', 'c33a-004'])
    && JSON.stringify(s33.texts) === JSON.stringify(['去年の春と今大会の斎藤の打席を比べる', '投手陣全体の記録を整理する']) && s33.choicesOk, fg.join(',') + ' ' + JSON.stringify(s33.texts));
  if (full) {
    // 保存と再開
    const rb = [];
    for (const id of ['c26e-001-q1', 'c26e-002-z2', 'c26e-010', 'c33a-001-p10']) { await goTo(id, F0); const s = await st(); if (s.line !== id || !s.prose) rb.push(id + ' ' + JSON.stringify(s)); }
    check(size + '：c26e-001-q1・c26e-002-z2・c26e-010・c33a-001-p10 の保存から、同じ行で再開する', rb.length === 0, rb.join(' / '));
    // 旧版（2026.12-4）の保存：削除した行の位置は流れの続きへ。フラグ・手動保存・既読・CG 解放を保ち、本文を変えた行は未読
    const OLD = {"c26e-001-p1":"5月。帝嶺学院との練習試合を翌日に控えた日の、練習のあと。\nベンチの端で、日和がタブレットの画面を送っては戻していた。","c26e-001-p30":"日和は返事をせずに、3本の動画を打席ごとに分け始めた。\n俺はスコアブックの新しいページに、帝嶺の打順を書く欄を空けた。","c26e-001":"翌日の練習試合は、大山の先発で始まった。\n最初の回、田原のミットが鳴るたび、\n帝嶺の次の打者が素振りをやめてマウンドを見た。\n田原は1球受けるごとに、大山の胸へ球を返した。","c26e-001-p31":"3塁の岡田が、帝嶺の打者がバットを短く持つのを見て、\nマウンドへ「打たせていいぞ！」と声を張った。","c26f-001":"8回表、1アウト1塁。打席には帝嶺の8番が入った。\nマウンドは、大山から2年の先輩に替わっていた。","c26g-001":"8回裏、2アウト走者なし。打席に入ると、\n帝嶺は投手を替えていた。真っすぐの速い、背の高い投手だった。","c26h-003":"その裏、2アウトで打席が回ってきた。帝嶺は投手を替えていた。\n初球の真っすぐをファウルにして、\n3球目の真っすぐに詰まった。セカンドゴロだった。","c26e-010":"俺は新しいスコアブックを開いて、途中から入った小宮の名前を確かめた。\n田原の名前は、先発の欄に最初から書いてあった。","c33a-002":"春にうちとやったときの映像もあるよ。","c33a-003":"春の練習試合で、大山の外寄りの直球に振り遅れた斎藤は、\n次の打席では足を早く踏み出し、同じコースをライトへ打った。\n昨日の映像でも、斎藤の前足が、投手の腕が出るより先に土を踏んでいる。"};
    const f = { ...F0, hiranoFieldWork: true, teireiPrep: true };
    const seedOld = (at, extra) => page.evaluate(([key, at, OLD, f, extra]) => {
      const raw = JSON.parse(localStorage.getItem(key));
      const ids = [...KIT.byId.keys()];
      const span = (a, b) => ids.slice(ids.indexOf(a), ids.indexOf(b) + 1);
      const read = [...span('c26e-001-p1', 'c26e-010'), ...span('c33a-001', 'c33a-004')].filter((id) => !['c26e-001-q1', 'c26e-001-q2'].includes(id)); // 新しい行は旧版になかった
      raw.seen = read.map((id) => id + '#' + KitValidate.hashLine(OLD[id] ? { ...KIT.byId.get(id).line, text: OLD[id] } : KIT.byId.get(id).line))
        .concat(['c26e-001-p15#00000000', 'c26e-005#00000000']);
      Object.assign(raw, extra || {});
      raw.auto = { ...raw.auto, at, flags: f };
      localStorage.setItem(key, JSON.stringify(raw));
    }, [SAVE_KEY, at, OLD, f, extra || null]);
    const fs0 = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)).flagSchema, SAVE_KEY);
    await seedOld('c26e-001-p15', { dataVersion: '2026.12-4', flagSchema: fs0, slots: [{ at: 'c26e-005', flags: f, dataVersion: '2026.12-4' }, { at: 'c33a-001-p7', flags: f, dataVersion: '2026.12-4' }, null], gallery: { 'c04-misora-arrival': true } });
    await page.evaluate((key) => { const raw = JSON.parse(localStorage.getItem(key)); raw.auto.dataVersion = '2026.12-4'; localStorage.setItem(key, JSON.stringify(raw)); }, SAVE_KEY);
    await page.reload();
    await page.waitForFunction(() => window.KIT && window.KIT.s);
    const mode = await page.evaluate(() => KIT.s.saveMode);
    const kept = await page.evaluate((OLD) => { const has = (id) => KIT.s.seen.has(id + '#' + KitValidate.hashLine(KIT.byId.get(id).line)); return { slots: KIT.s.slots.map((x) => x && x.at), gallery: !!KIT.s.gallery['c04-misora-arrival'], changed: Object.keys(OLD).filter(has), keep: ['c26e-002', 'c26e-002-p8', 'c26e-002-z1', 'c33a-001-p10'].every(has), newRead: ['c26e-001-q1', 'c26e-001-q2'].filter(has) }; }, OLD);
    await clickText(page, 'つづきから');
    await page.waitForFunction(() => KIT.s.screen === 'play');
    let s = await st();
    check(size + '：旧版 2026.12-4 の保存は移行され、c26e-001-p15 → c26e-001-p1 から再開。手動保存（c26e-005 → c26e-010、c33a-001-p7 → c33a-001-p10）・フラグ・CG 解放を保つ',
      mode === 'migrated' && s.line === 'c26e-001-p1' && kept.slots[0] === 'c26e-010' && kept.slots[1] === 'c33a-001-p10' && kept.gallery && JSON.stringify(s.flags) === JSON.stringify(f), mode + ' ' + JSON.stringify(s) + JSON.stringify(kept));
    check(size + '：移行後、本文を変えた行・新しい行は未読、変えていない行の既読は残る', kept.changed.length === 0 && kept.newRead.length === 0 && kept.keep, JSON.stringify(kept));
    // 既読SKIP・「次の選択肢まで」：変えていない既読の行は送り、本文を変えた最初の行で止まる
    await goTo('c26e-002-p1', f);
    await clickText(page, '既読SKIP');
    await page.waitForFunction(() => !KIT.s.skip_on, null, { timeout: 30000 }).catch(() => {});
    s = await st();
    check(size + '：既読SKIP は c26e-002-p1〜p14（既読）を送り抜け、守備の経路の変更行 c26f-001（未読）で止まる', s.line === 'c26f-001', s.line);
    await page.evaluate((key) => { const raw = JSON.parse(localStorage.getItem(key)); raw.seen = raw.seen.filter((x) => !x.startsWith('c26f-001#')); localStorage.setItem(key, JSON.stringify(raw)); }, SAVE_KEY); // 止まった行は表示で既読になるので、未読へ戻す
    await goTo('c26e-002-p1', f);
    await reveal(page, '次の選択肢まで（既読の文章だけを進めます）');
    await page.getByRole('button', { name: '次の選択肢まで（既読の文章だけを進めます）', exact: true }).click();
    s = await st();
    check(size + '：「次の選択肢まで」も c26f-001（未読）で止まる', s.line === 'c26f-001', s.line);
    // AUTO：試合のあとから 5-27 まで、同じ順に進む
    await goTo('c26e-002-z1', f);
    await page.evaluate(() => { KIT.s.speed = 30; window.__ids = []; window.__on = true; const tick = () => { if (KIT.s.screen === 'play' && window.__ids.at(-1) !== KIT.s.lineId) window.__ids.push(KIT.s.lineId); if (window.__on) requestAnimationFrame(tick); }; tick(); });
    await clickText(page, 'AUTO');
    await page.waitForFunction((to) => KIT.s.lineId === to, MAY['finish-it-this-year'][0], { timeout: 60000 }).catch(() => {});
    await clickText(page, 'AUTO');
    const ai = await page.evaluate(() => { window.__on = false; KIT.s.speed = 0; return window.__ids; });
    check(size + '：AUTO で試合のあと（c26e-002-z1）から 5-27 の最初の行まで、同じ順に進む', JSON.stringify(ai) === JSON.stringify([...MAY['rookies-teirei-after'], MAY['finish-it-this-year'][0]]), ai.join(','));
  }
  await ctx.close();
}

// 美空の確認と口止め→父への質問（5-8。docs/scenario/01-first-spring.md、版 2026.12-3 で簡潔にした）と、道具と情報の表現の点検（docs/01-story-guide.md）で変えた本文
async function addressFlow(browser, viewport, full) {
  const size = viewport.width + '×' + viewport.height;
  section('呼称・敬語の修正（' + size + '）');
  const ctx = await browser.newContext({ viewport });
  const page = await openGame(ctx, { speedZero: true });
  await clickText(page, 'はじめから');
  await settled(page);
  const goTo = async (id) => {
    await page.evaluate(([key, at]) => { const raw = JSON.parse(localStorage.getItem(key)); raw.auto = { ...raw.auto, at }; localStorage.setItem(key, JSON.stringify(raw)); }, [SAVE_KEY, id]);
    await resumeHere(page);
  };
  const st = () => settled(page).then(() => page.evaluate(() => {
    const line = KIT.byId.get(KIT.s.lineId).line;
    const pr = KIT.ui.prose, d = KIT.ui.dialogue.getBoundingClientRect(), p = pr.getBoundingClientRect();
    return { line: KIT.s.lineId, speaker: KIT.ui.speaker.hidden ? '' : KIT.ui.speaker.textContent, prose: pr.textContent === line.text,
      fits: p.bottom <= d.bottom + 1 && p.top >= d.top - 1 && pr.scrollWidth <= pr.clientWidth + 1 && pr.scrollHeight <= pr.clientHeight + 1 };
  }));
  const CHANGED = ['c01-015', 'c08-039', 'c08-042', 'c14-010', 'c18-pre-d', 'c33a-001-p3'];
  const bad = [];
  for (const id of CHANGED) {
    await page.evaluate((id) => KIT.goLine(id, { jump: true, instant: true }), id);
    const s = await st();
    if (s.line !== id || !s.prose || !s.fits || !s.speaker) bad.push(id + ' ' + JSON.stringify(s));
  }
  check(size + '：呼称を直した台詞（' + CHANGED.length + '行）が話者名つきで本文枠に欠けずに収まる', bad.length === 0, bad.slice(0, 2).join(' / '));
  if (full) await page.evaluate(() => KIT.goLine('c08-042', { jump: true, instant: true })).then(() => snap(page, 'address-' + viewport.width + 'x' + viewport.height));
  await goTo('c08-035');
  const got = [];
  for (let i = 0; i < 12; i++) { const s = await st(); got.push(s.line + ':' + s.speaker); if (s.line === 'c08-043') break; await advance(page); }
  const want = ['c08-035:美空', 'c08-036:平野', 'c08-037:', 'c08-038:', 'c08-039:美空', 'c08-040:平野', 'c08-041:', 'c08-042:中田', 'c08-043:'];
  check(size + '：名前を覚える場面（c08-035〜c08-043）が、美空「平野くん」→ 中田の反応の順に通常送りで進む', JSON.stringify(got) === JSON.stringify(want), got.join(','));
  if (full) {
    const rb = [];
    for (const id of ['c08-039', 'c18-pre-d', 'c33a-001-p3']) { await goTo(id); const s = await st(); if (s.line !== id || !s.prose) rb.push(id + ' ' + JSON.stringify(s)); }
    check(size + '：c08-039・c18-pre-d・c33a-001-p3 の保存から、同じ行で再開する', rb.length === 0, rb.join(' / '));
    const OLD = { 'c08-039': '平野。この前の記録、ある？', 'c08-042': '……今、平野って言ったよな。' };
    const seedOld = () => page.evaluate(([key, OLD]) => {
      const raw = JSON.parse(localStorage.getItem(key));
      const ids = [...KIT.byId.keys()];
      raw.seen = ids.slice(ids.indexOf('c08-030'), ids.indexOf('c08b-001'))
        .map((id) => id + '#' + KitValidate.hashLine(OLD[id] ? { ...KIT.byId.get(id).line, text: OLD[id] } : KIT.byId.get(id).line));
      raw.auto.at = 'c08-030';
      localStorage.setItem(key, JSON.stringify(raw));
    }, [SAVE_KEY, OLD]);
    await seedOld(); await resumeHere(page);
    const sv = await page.evaluate((OLD) => { const has = (id) => KIT.s.seen.has(id + '#' + KitValidate.hashLine(KIT.byId.get(id).line)); return { changed: Object.keys(OLD).filter(has), keep: ['c08-035', 'c08-040', 'c08-043'].every(has) }; }, OLD);
    check(size + '：旧本文で読んだ c08-039・c08-042 は未読。変えていない行の既読は残る', sv.changed.length === 0 && sv.keep, JSON.stringify(sv));
    await clickText(page, '既読SKIP');
    await page.waitForFunction(() => !KIT.s.skip_on, null, { timeout: 30000 }).catch(() => {});
    let s = await st();
    check(size + '：既読SKIP は c08-030 から送り抜け、変更行 c08-039（未読）で止まる', s.line === 'c08-039', s.line);
    await seedOld(); await resumeHere(page);
    await clickText(page, '次の選択肢まで（既読の文章だけを進めます）');
    s = await st();
    check(size + '：「次の選択肢まで」も c08-039（未読）で止まる', s.line === 'c08-039', s.line);
  }
  await ctx.close();
}

async function pressInterviewFlow(browser, viewport, full) {
  const size = viewport.width + '×' + viewport.height;
  section('秋の取材場面（5-25）と保留候補の修正（' + size + '）');
  const ctx = await browser.newContext({ viewport });
  const page = await openGame(ctx, { speedZero: true });
  await clickText(page, 'はじめから');
  await settled(page);
  const goTo = async (id) => {
    await page.evaluate(([key, at]) => { const raw = JSON.parse(localStorage.getItem(key)); raw.auto = { ...raw.auto, at }; localStorage.setItem(key, JSON.stringify(raw)); }, [SAVE_KEY, id]);
    await resumeHere(page);
  };
  const st = () => settled(page).then(() => page.evaluate(() => {
    const line = KIT.byId.get(KIT.s.lineId).line;
    const pr = KIT.ui.prose, d = KIT.ui.dialogue.getBoundingClientRect(), p = pr.getBoundingClientRect();
    return { line: KIT.s.lineId, prose: pr.textContent === line.text,
      fits: p.bottom <= d.bottom + 1 && p.top >= d.top - 1 && pr.scrollWidth <= pr.clientWidth + 1 && pr.scrollHeight <= pr.clientHeight + 1,
      ports: [...document.querySelectorAll('.kit-portrait img')].map((i) => (i.closest('.kit-portrait-left') ? 'L:' : 'R:') + i.getAttribute('src').split('/').pop().replace('.webp', '')).join('+'),
      bg: getComputedStyle(document.querySelector('.kit-bg') || document.body).backgroundImage };
  }));
  const SCENE = await page.evaluate(() => KIT_GAME.scenes['parents-and-press'].lines.map((l) => l.id));
  const CHANGED = [...SCENE, 'c08-013', 'c04-024', 'csummer-015', 'c23-006', 'c23-009', 'c26e-010', 'c27-024', 'c30-010g-p4'];
  const bad = [];
  for (const id of CHANGED) {
    await page.evaluate((id) => KIT.goLine(id, { jump: true, instant: true }), id);
    const s = await st();
    if (s.line !== id || !s.prose || !s.fits) bad.push(id + ' ' + JSON.stringify(s));
  }
  check(size + '：秋の取材場面と、変更した行（' + CHANGED.length + '行）が本文枠に欠けずに収まる', bad.length === 0, bad.slice(0, 2).join(' / '));
  if (full) await page.evaluate(() => KIT.goLine('c25-004a', { jump: true, instant: true })).then(() => snap(page, 'press-interview-' + viewport.width + 'x' + viewport.height));
  const TSU = await page.evaluate(() => KIT_GAME.scenes['tsuyoshi-end'].lines.map((l) => l.id));
  const want = [...TSU, ...SCENE, 'cwinter-001'];
  await goTo(TSU[0]);
  const got = [];
  for (let i = 0; i < 40; i++) { const s = await st(); got.push(s.line); if (!s.prose || !s.fits) got.push('欠け ' + s.line); if (s.line === 'cwinter-001') break; await advance(page); }
  check(size + '：通常送りで、剛の目撃の終わりから 5-25（導入→記者の質問→母親2人→記者のまとめ→「もう帰っていい？」）を通って冬の章間へ進む', JSON.stringify(got) === JSON.stringify(want), got.join(','));
  if (full) {
    const rb = [];
    for (const id of ['c25-012', 'c25-004a', 'c25-018']) { await goTo(id); const s = await st(); if (s.line !== id || s.ports !== 'R:misora-windbreaker-normal' || !s.prose) rb.push(id + ' ' + JSON.stringify(s)); }
    check(size + '：c25-012・c25-004a・c25-018 の保存から再開すると、同じ行から美空（右・ウインドブレーカー）の画面で始まる', rb.length === 0, rb.join(' / '));
    await goTo('c25-001'); await page.evaluate(() => { KIT.s.speed = 30; window.__ids = []; window.__on = true; const tick = () => { if (KIT.s.screen === 'play' && window.__ids.at(-1) !== KIT.s.lineId) window.__ids.push(KIT.s.lineId); if (window.__on) requestAnimationFrame(tick); }; tick(); });
    await clickText(page, 'AUTO');
    await page.waitForFunction(() => KIT.s.lineId === 'cwinter-001', null, { timeout: 90000 }).catch(() => {});
    await clickText(page, 'AUTO');
    const ai = await page.evaluate(() => { window.__on = false; KIT.s.speed = 0; return window.__ids; });
    check(size + '：AUTO で c25-001 から冬の章間（cwinter-001）まで、同じ順に進む', JSON.stringify(ai) === JSON.stringify([...SCENE, 'cwinter-001']), ai.join(','));
    const OLD = {"c25-001":"秋の練習試合が終わると、日和に頼まれて、\n俺は球場の記録係にスコアの写しを届けに行った。\n戻ってくる途中、スタンド下の通路で、美空監督が記者につかまっていた。","c25-002":"記者は取材を始める前に、\nちょうど通りかかった鳳翔の保護者にも話を聞いていた。","c25-003":"うちの子、あの決勝の日は帰ってきても何も言わなかったんです。\n次の朝には、もう練習に行きましたけど。","c25-004":"監督があんなに泣いてくれたでしょう。\nあの子たちも、ちゃんと見てもらえてたんだなって思いますよね。","c25-005":"「あんなに泣いてくれた」と聞こえたところで、監督が顔を上げた。\nそれから、壁の時計を見た。","c25-012":"夏はあと1勝でした。来年に向けて、もう動き出しているんですね。","c25-014":"……朝からなんですよね。"};
    const seedOld = (at) => page.evaluate(([key, at, OLD, from]) => {
      const raw = JSON.parse(localStorage.getItem(key));
      const ids = [...KIT.byId.keys()];
      raw.seen = ids.slice(ids.indexOf(from), ids.indexOf('cwinter-001')).filter((id) => id !== 'c25-004a')
        .map((id) => id + '#' + KitValidate.hashLine(OLD[id] ? { ...KIT.byId.get(id).line, text: OLD[id] } : KIT.byId.get(id).line));
      raw.auto.at = at;
      localStorage.setItem(key, JSON.stringify(raw));
    }, [SAVE_KEY, at, OLD, TSU[0]]);
    await seedOld(TSU[0]); await resumeHere(page);
    const sv = await page.evaluate((OLD) => { const has = (id) => KIT.s.seen.has(id + '#' + KitValidate.hashLine(KIT.byId.get(id).line)); return { changed: Object.keys(OLD).filter(has), added: ['c25-004a'].filter(has), keep: ['c25-018', 'c25-019'].every(has) }; }, OLD);
    check(size + '：旧本文で読んだ 5-25 の変更行と、追加した c25-004a は未読。変えていない c25-018・c25-019 の既読は残る', sv.changed.length === 0 && sv.added.length === 0 && sv.keep, JSON.stringify(sv));
    await clickText(page, '既読SKIP');
    await page.waitForFunction(() => !KIT.s.skip_on, null, { timeout: 30000 }).catch(() => {});
    let s = await st();
    check(size + '：既読SKIP は剛の目撃の終わりを送り抜け、最初の変更行 c25-001（未読）で止まる', s.line === 'c25-001', s.line);
    await seedOld(TSU[0]); await resumeHere(page);
    await clickText(page, '次の選択肢まで（既読の文章だけを進めます）');
    s = await st();
    check(size + '：「次の選択肢まで」も c25-001（未読）で止まる', s.line === 'c25-001', s.line);
  }
  await ctx.close();
}

async function misoraSecretFlow(browser, viewport, full) {
  const size = viewport.width + '×' + viewport.height;
  section('美空の確認と口止め→父への質問（' + size + '）');
  const ctx = await browser.newContext({ viewport });
  const page = await openGame(ctx, { speedZero: true });
  await clickText(page, 'はじめから');
  await settled(page);
  const goTo = async (id) => {
    await page.evaluate(([key, at]) => { const raw = JSON.parse(localStorage.getItem(key)); raw.auto = { ...raw.auto, at }; localStorage.setItem(key, JSON.stringify(raw)); }, [SAVE_KEY, id]);
    await resumeHere(page);
  };
  const st = () => settled(page).then(() => page.evaluate(() => {
    const line = KIT.byId.get(KIT.s.lineId).line;
    const pr = KIT.ui.prose, d = KIT.ui.dialogue.getBoundingClientRect(), p = pr.getBoundingClientRect();
    return { line: KIT.s.lineId, speaker: KIT.ui.speaker.hidden ? '' : KIT.ui.speaker.textContent, prose: pr.textContent === line.text,
      fits: p.bottom <= d.bottom + 1 && p.top >= d.top - 1 && pr.scrollWidth <= pr.clientWidth + 1 && pr.scrollHeight <= pr.clientHeight + 1,
      ports: [...document.querySelectorAll('.kit-portrait img')].map((i) => (i.closest('.kit-portrait-left') ? 'L:' : 'R:') + i.getAttribute('src').split('/').pop().replace('.webp', '')).join('+'),
      choices: [...document.querySelectorAll('.kit-choices button')].map((b) => b.textContent) };
  }));
  const CHANGED = ["c04-034","c05-002","c06-002","c06-005","c06a-007","c06a-008","c06b-001","c06b-002","c06b-003","c06b-005","c06b-006","c06e-005","c06e-008","c07-032","c08-001b","c08-001d","c08-001e","c08-015","c08-017","c08-006","c08-007","c08-037","c08b-001","c08b-004","c11e-002","c12-011","c12-020","c13-001","c14-019","c15-011","cnews-006","c18-006","c19-007","cblank-004","c23-009","cwinter-002","cwinter-019","c26e-002-p4","c26e-002-p6","c26h-004","c26e-002-z1","c27-020","c29a-001-p2","c29f-003","c29k-004","c30-007","c31a-006","c31i-004","c32a-004","c32c-001","c32f-002","c32h-001","c32k-005","c33b-002","c33e-001","c33g-001-p3","c34-010","c26-006-p3"];
  const bad = [];
  for (const id of CHANGED) {
    await page.evaluate((id) => KIT.goLine(id, { jump: true, instant: true }), id);
    const s = await st();
    if (s.line !== id || !s.prose || !s.fits) bad.push(id + ' ' + JSON.stringify(s));
  }
  check(size + '：変更・追加した本文（' + CHANGED.length + '行）が本文枠に欠けずに収まる', bad.length === 0, bad.slice(0, 2).join(' / '));
  if (full) await page.evaluate(() => KIT.goLine('c08-017a', { jump: true, instant: true })).then(() => snap(page, 'misora-secret-' + viewport.width + 'x' + viewport.height));
  // 通常送り：呼び戻し（c07-030）から、確認→答え→認める→口止め→紙→質問を書く
  const ORDER = await page.evaluate(() => KIT_GAME.scenes['convenient-scorer'].lines.map((l) => l.id));
  const walk = async (from, to) => {
    await goTo(from);
    const got = [];
    for (let i = 0; i < 120; i++) {
      const s = await st();
      got.push(s.line);
      if (!s.prose || !s.fits) got.push('欠け ' + s.line);
      if (s.line === to) break;
      await advance(page);
    }
    return got;
  };
  const w = await walk('c07-030', 'c08-006');
  const wantW = ['c07-030', 'c07-031', 'c07-032', 'c07-033', ...ORDER.slice(0, ORDER.indexOf('c08-006') + 1)];
  check(size + '：通常送りで、呼び戻し（c07-030）から c08-001a「……なんでわかったの？」→ 平野の答え → 父の関与と前の監督の結びつき（c08-001d・c08-001e）→ 口止め（c08-015〜c08-018）→ 質問の紙（c08-002〜c08-005）→ c08-006 の順に進む', JSON.stringify(w) === JSON.stringify(wantW), JSON.stringify(w));
  if (full) {
    // バント守備の両経路から、同じ順序で合流する（していない質問を前提にしない文は data.js で確かめる）
    for (const [choice, first] of [['指示の意味を聞く', 'c06a-001'], ['去年の守備の記録を見返す', 'c06b-001']]) {
      await goTo('c06-010');
      await advance(page);
      await clickText(page, choice);
      const got = [];
      for (let i = 0; i < 140; i++) {
        const s = await st();
        got.push(s.line);
        if (s.line === 'c08-005') break;
        await advance(page);
      }
      const scene = await page.evaluate((f) => { const key = Object.keys(KIT_GAME.scenes).find((k) => KIT_GAME.scenes[k].lines[0].id === f); return KIT_GAME.scenes[key].lines.map((l) => l.id); }, first);
      const want = [...scene, ...await page.evaluate(() => ['coaching-end', 'fifty-laps'].flatMap((k) => KIT_GAME.scenes[k].lines.map((l) => l.id))), ...ORDER.slice(0, ORDER.indexOf('c08-005') + 1)];
      check(size + '：「' + choice + '」の経路から、給水・外周50周を通って、確認→答え→口止め→紙（c08-005）まで通常送りで進む', JSON.stringify(got) === JSON.stringify(want), got.slice(-8).join(','));
    }
    // 保存からの再開
    const rb = [];
    for (const id of ['c08-001a', 'c08-001e', 'c08-017a', 'c08-003']) { await goTo(id); const s = await st(); if (s.line !== id || s.ports !== 'R:misora-game-uniform-normal' || !s.prose) rb.push(id + ' ' + JSON.stringify(s)); }
    check(size + '：c08-001a・c08-001e・c08-017a・c08-003 の保存から再開すると、同じ行から美空（右）の通常の会話画面で始まる', rb.length === 0, rb.join(' / '));
    // AUTO
    await goTo('c08-001'); await page.evaluate(() => { KIT.s.speed = 30; window.__ids = []; window.__on = true; const tick = () => { if (KIT.s.screen === 'play' && window.__ids.at(-1) !== KIT.s.lineId) window.__ids.push(KIT.s.lineId); if (window.__on) requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
    await clickText(page, 'AUTO');
    await page.waitForFunction(() => KIT.s.lineId === 'c08-006', null, { timeout: 90000 }).catch(() => {});
    await clickText(page, 'AUTO');
    const ai = await page.evaluate(() => { window.__on = false; KIT.s.speed = 0; return window.__ids; });
    check(size + '：AUTO で c08-001 から c08-006 まで、確認→口止め→紙の順に進む', JSON.stringify(ai) === JSON.stringify(ORDER.slice(0, ORDER.indexOf('c08-006') + 1)), ai.join(','));
    // 既読：旧本文で読んだ記録は、変えた行で未読になる。既読SKIP・次の選択肢までは最初の変更行 c08-014 で止まる
    const OLD = {
      'c08-001b': '去年の資料に、同じ言葉があったんです。\n最初は、それを読んだのかと思ったんですけど……',
      'c08-001d': '……そう。父さんに聞いてる。',
      'c08-015': '父さんに聞いてること、内緒にして。',
      'c08-017': 'ちょ、声。……誰にも言わないで。',
      'c08-006': '鉛筆を持って「2塁」と書いた。その先で手が止まった。',
      'c08-007': '「2つ欲しがって、ゼロにするな」。\n去年のファイルに挟まっていた、前の監督の資料と同じ言い方だった。\nこの紙も、あれを書いた人のところへ行くのかもしれない。',
      'c08-037': '監督は名前のところをもう一度見て、紙を折った。',
    };
    const seedOld = (at) => page.evaluate(([key, at, OLD]) => {
      const raw = JSON.parse(localStorage.getItem(key));
      const ids = [...KIT.byId.keys()];
      raw.seen = ids.slice(ids.indexOf('c06e-001'), ids.indexOf('c08b-001')).filter((id) => id !== 'c08-001e')
        .map((id) => id + '#' + KitValidate.hashLine(OLD[id] ? { ...KIT.byId.get(id).line, text: OLD[id] } : KIT.byId.get(id).line));
      raw.auto.at = at;
      localStorage.setItem(key, JSON.stringify(raw));
    }, [SAVE_KEY, at, OLD]);
    await seedOld('c07-033'); await resumeHere(page);
    const sv = await page.evaluate((OLD) => { const has = (id) => KIT.s.seen.has(id + '#' + KitValidate.hashLine(KIT.byId.get(id).line)); return { changed: Object.keys(OLD).filter(has), added: ['c08-001e'].filter(has), keep: ['c08-001', 'c08-001a', 'c08-002', 'c08-004', 'c08-016', 'c08-017a', 'c08-018', 'c08-024', 'c08-027'].every(has) }; }, OLD);
    check(size + '：旧本文で読んだ c08-001b・c08-001d・c08-006・c08-007・c08-015・c08-017・c08-037 と、追加した c08-001e は未読。変えていない行の既読は残る', sv.changed.length === 0 && sv.added.length === 0 && sv.keep, JSON.stringify(sv));
    await clickText(page, '既読SKIP');
    await page.waitForFunction(() => !KIT.s.skip_on, null, { timeout: 30000 }).catch(() => {});
    let s = await st();
    check(size + '：既読SKIP は c07-033 から既読の行を送り抜け、最初の変更行 c08-001b（未読）で止まる', s.line === 'c08-001b', s.line);
    await seedOld('c07-033'); await resumeHere(page);
    await clickText(page, '次の選択肢まで（既読の文章だけを進めます）');
    s = await st();
    check(size + '：「次の選択肢まで」も c08-001b（未読）で止まる', s.line === 'c08-001b', s.line);
    // 新入生の場面：田原の経路はブルペン、小宮の経路は内野へ。選択肢と分岐先は変えない
    await goTo('c26-006-p3');
    s = await st();
    const toChoice = [];
    for (let i = 0; i < 12 && !s.choices.length; i++) { await advance(page); s = await st(); toChoice.push(s.line); }
    check(size + '：c26-006-p3 から c26-009 を通って、同じ選択肢（小宮のいる内野へ行く ほか）が出る', s.line === 'c26-009' && s.choices.includes('小宮のいる内野へ行く'), toChoice.join(',') + ' ' + JSON.stringify(s.choices));
  }
  await ctx.close();
}

// 第10便：決勝の敗戦後の中田の後ろ姿（c20-009〜c20-010）と、駅前の平野の心の声（c24-007b-p1）。駅前の剛の困り顔（c24-005〜c24-007c）
async function batch10Flow(browser, viewport, full) {
  const size = viewport.width + '×' + viewport.height;
  section('第10便：中田の後ろ姿と駅前の心の声・剛の困り顔（' + size + '）');
  const ctx = await browser.newContext({ viewport });
  const page = await openGame(ctx, { speedZero: true });
  await clickText(page, 'はじめから');
  await settled(page);
  const goTo = async (id) => {
    await page.evaluate(([key, at]) => { const raw = JSON.parse(localStorage.getItem(key)); raw.auto.at = at; localStorage.setItem(key, JSON.stringify(raw)); }, [SAVE_KEY, id]);
    await resumeHere(page);
  };
  // 立ち絵と、後ろ姿の頭（元画像の上から 81〜270px：後頭部からうなじまで。ほかの立ち絵の顎の基準〈game-layout.js の CHIN〉と同じ扱い）が画面内で本文枠・操作の行より上にあるか。
  // 肩（約 330px）は、低い表示領域ではほかの人物の肩と同じく操作の行に重なる（倍率は変えていないので記録だけする）
  const st = () => settled(page).then(() => page.waitForFunction(() => [...document.querySelectorAll('.kit-portrait img')].every((i) => i.complete), null, { timeout: 8000 }).catch(() => {})).then(() => page.evaluate(() => {
    const lim = Math.min(document.querySelector('.kit-bar').getBoundingClientRect().top, KIT.ui.dialogue.getBoundingClientRect().top);
    const imgs = [...document.querySelectorAll('.kit-portrait img')].map((i) => { const r = i.getBoundingClientRect(); return { file: i.getAttribute('src').split('/').pop().replace('.webp', ''), slot: i.closest('.kit-portrait-left') ? 'L' : 'R', head: r.top + 81 / 1280 * r.height, shoulder: r.top + 270 / 1280 * r.height, left: r.left + 117 / 859 * r.width, right: r.left + 719 / 859 * r.width, h: r.height, x: r.left, y: r.top, w: r.width, loaded: i.naturalWidth === 859 }; });
    const line = KIT.byId.get(KIT.s.lineId).line;
    return { line: KIT.s.lineId, ports: imgs.map((i) => i.slot + ':' + i.file).sort().join('+'), imgs, lim, vw: innerWidth, cg: KIT.ui.cg.hidden ? '' : KIT.ui.cg.getAttribute('src').split('/').pop(),
      speaker: KIT.ui.speaker.hidden ? '' : KIT.ui.speaker.textContent, prose: KIT.ui.prose.textContent === line.text, seen: KIT.s.seen.has(line.id + '#' + KitValidate.hashLine(line)) };
  }));
  const B = 'R:nakata-game-uniform-crying-back';
  const WANT = { 'c20-008': 'R:oyama-school-summer-injured', 'c20-009': B, 'c20-010': B, 'c20-011': '', 'c20-012': '' };
  const bad = [];
  await goTo('c20-008');
  for (let i = 0; i < 6; i++) {
    const s = await st();
    if (WANT[s.line] !== undefined && s.ports !== WANT[s.line]) bad.push(s.line + ' ' + s.ports);
    for (const im of s.imgs.filter((x) => x.file.includes('crying-back'))) {
      if (!im.loaded || im.head < -1 || im.shoulder > s.lim + 1 || im.left < -1 || im.right > s.vw + 1 || s.cg) bad.push(s.line + ' 見切れ ' + JSON.stringify(im));
    }
    if (s.line === 'c20-012') break;
    await advance(page);
  }
  check(size + '：通常送りで、中田の後ろ姿は c20-009（肩の揺れ）〜c20-010（台詞）の右だけに出て、c20-011（控えの先輩）で消える。後頭部からうなじまでが本文枠・操作の行より上で、横にも切れない', bad.length === 0, bad.slice(0, 3).join(' / '));
  // 通常の中田（試合用、右）と見かけの大きさがそろう（同じ枠・同じ規則。後ろ姿は帽子を手に持つ分だけ頭の上端が低い）
  await goTo('c20-009'); const sb = await st();
  await goTo('c19-025'); const sn = await page.evaluate(() => { const i = [...document.querySelectorAll('.kit-portrait-left img, .kit-portrait-right img')].find((x) => x.getAttribute('src').includes('nakata-game-uniform-normal')); const r = i.getBoundingClientRect(); return { h: r.height, top: r.top }; });
  check(size + '：後ろ姿は通常の中田と同じ表示の高さ（倍率を変えていない）', sb.imgs[0] && Math.abs(sb.imgs[0].h - sn.h) < 1, JSON.stringify({ b: sb.imgs[0] && sb.imgs[0].h, n: sn.h }));
  // 駅前の心の声：紹介の直後、挨拶の前。平野の話者名で、本文は丸括弧の心の声
  await goTo('c24-007b'); await advance(page);
  const m = await st();
  await advance(page);
  const m2 = await st();
  check(size + '：駅前で美空の紹介（c24-007b）の次に平野の心の声（c24-007b-p1）が出て、次に挨拶（c24-007c）へ進む。美空と剛の立ち絵は残る（剛は挨拶の c24-007d まで困り顔）', m.line === 'c24-007b-p1' && m.speaker === '平野' && m.prose && /^（全然似てない/.test(await page.evaluate(() => KIT.byId.get('c24-007b-p1').line.text)) && m.ports === 'L:misora-outing-normal+R:tsuyoshi-formal-suit-troubled' && m2.line === 'c24-007c', JSON.stringify([m.line, m.speaker, m.ports, m2.line]));
  // 駅前の剛の困り顔：c24-005（姉に「荷物があるんだって」）〜c24-007c は困り顔、c24-007d（平野への挨拶）で通常の顔。
  // 通常の顔と同じ表示位置・倍率で、体（画像の枠）は跳ねない。美空（左）も動かない。c24-006 の台詞は本文枠に収まる
  const TS = (x) => (x.imgs.find((i) => i.slot === 'R') || {});
  const MS = (x) => (x.imgs.find((i) => i.slot === 'L') || {});
  const box = (i) => [i.x, i.y, i.w, i.h].map((v) => Math.round((v || 0) * 10) / 10).join(',');
  const TWANT = { 'c24-003': 'normal', 'c24-005': 'troubled', 'c24-006': 'troubled', 'c24-007': 'troubled', 'c24-007a': 'troubled', 'c24-007b': 'troubled', 'c24-007b-p1': 'troubled', 'c24-007c': 'troubled', 'c24-007d': 'normal', 'c24-007e': 'normal' };
  await goTo('c24-003');
  const seq = [];
  for (let i = 0; i < 12; i++) {
    const x = await st();
    seq.push({ line: x.line, t: (TS(x).file || '').replace('tsuyoshi-formal-suit-', ''), tb: box(TS(x)), mb: box(MS(x)), fit: x.line === 'c24-006' ? fits(await layout(page)) : true, prose: x.prose });
    if (x.line === 'c24-005') await snap(page, 'tsuyoshi-troubled-' + viewport.width + 'x' + viewport.height);
    if (x.line === 'c24-007d') await snap(page, 'tsuyoshi-normal-' + viewport.width + 'x' + viewport.height);
    if (x.line === 'c24-007e') break;
    await advance(page);
  }
  const tBad = seq.filter((q) => TWANT[q.line] !== undefined && q.t !== TWANT[q.line]).map((q) => q.line + ':' + q.t);
  check(size + '：通常送りで、剛は c24-003 で通常、c24-005〜c24-007c で困り顔、c24-007d の挨拶で通常の顔に戻る', tBad.length === 0 && seq.at(-1).line === 'c24-007e' && Object.keys(TWANT).every((id) => seq.some((q) => q.line === id)), tBad.join(' ') + ' ' + seq.map((q) => q.line).join(','));
  check(size + '：困り顔と通常の顔で、剛の立ち絵の位置・大きさが変わらず（体が跳ねない）、美空（左）も動かない', new Set(seq.map((q) => q.tb)).size === 1 && new Set(seq.map((q) => q.mb)).size === 1, [...new Set(seq.map((q) => q.tb))].join(' / ') + ' | ' + [...new Set(seq.map((q) => q.mb))].join(' / '));
  check(size + '：美空の c24-006「ぐだぐだ言わないの。……」が本文枠に収まり、全文が出る', seq.some((q) => q.line === 'c24-006' && q.fit && q.prose));
  if (full) {
    // 保存からの再開
    const rb = [];
    for (const id of ['c20-009', 'c20-010', 'c20-011', 'c24-007b-p1']) { await goTo(id); const s = await st(); if (s.line !== id || (WANT[id] !== undefined && s.ports !== WANT[id])) rb.push(id + ' ' + s.ports); }
    check(size + '：c20-009・c20-010・c20-011・c24-007b-p1 の保存から再開すると、同じ立ち絵で始まる', rb.length === 0, rb.join(' / '));
    // 剛の困り顔：保存からの再開・AUTO・既読SKIP・後の分岐
    const tr = [];
    for (const [id, want] of [['c24-005', 'troubled'], ['c24-006', 'troubled'], ['c24-007c', 'troubled'], ['c24-007d', 'normal'], ['c24a-007a', 'normal'], ['c24b-003', 'normal']]) {
      await goTo(id); const x = await st(); const t = (TS(x).file || '').replace('tsuyoshi-formal-suit-', '');
      if (x.line !== id || t !== want) tr.push(id + ':' + t);
    }
    check(size + '：c24-005・c24-006・c24-007c（困り顔）、c24-007d・分岐の c24a-007a・c24b-003（通常の顔）の保存から再開すると、同じ剛の顔で始まる', tr.length === 0, tr.join(' / '));
    const recT = () => page.evaluate(() => { window.__rt = []; window.__rtOn = true; const tick = () => { if (KIT.s.screen === 'play' && !KIT_STAGE.pending) { const k = KIT.s.lineId + '|' + [...document.querySelectorAll('.kit-portrait img')].map((p) => p.getAttribute('src').split('/').pop()).join(','); if (window.__rt.at(-1) !== k) window.__rt.push(k); } if (window.__rtOn) requestAnimationFrame(tick); }; tick(); });
    const ALLOWED = new Set(['c24-005', 'c24-006', 'c24-007', 'c24-007a', 'c24-007b', 'c24-007b-p1', 'c24-007c']);
    const tLeak = async () => (await page.evaluate(() => { window.__rtOn = false; return window.__rt; })).filter((k) => { const [id, p] = k.split('|'); return p.includes('troubled') && !ALLOWED.has(id); });
    // AUTO
    await goTo('c24-003'); await page.evaluate(() => { KIT.s.speed = 30; });
    await recT(); await clickText(page, 'AUTO');
    await page.waitForFunction(() => KIT.s.lineId === 'c24-008', null, { timeout: 90000 }).catch(() => {});
    await clickText(page, 'AUTO'); await page.evaluate(() => { KIT.s.speed = 0; });
    const recTA = await page.evaluate(() => window.__rt); const ta = await tLeak();
    check(size + '：AUTO で c24-003 から c24-008 まで進めると、困り顔は c24-005〜c24-007c だけに出て、c24-007d で通常の顔に戻る',
      ta.length === 0 && recTA.some((k) => k.startsWith('c24-005|') && k.includes('troubled')) && recTA.some((k) => k.startsWith('c24-007d|') && k.includes('tsuyoshi-formal-suit-normal')), ta.join(' / '));
    // 既読SKIP：c24-001〜両分岐を既読にし、困り顔の区間から分岐の後まで送り抜けても、困り顔が残らない
    for (const [branch, end] of [['c24a-001', 'c24a-007b'], ['c24b-001', 'c24b-004']]) {
      await page.evaluate(([b, e]) => { const ids = [...KIT.byId.keys()]; KIT.s.seen = new Set(); for (const id of [...ids.slice(ids.indexOf('c24-001'), ids.indexOf('c24-013-3') + 1), ...ids.slice(ids.indexOf(b), ids.indexOf(e) + 1)]) KIT.s.seen.add(id + '#' + KitValidate.hashLine(KIT.byId.get(id).line)); KIT.persist(); }, [branch, end]);
      await goTo('c24-005'); await recT(); await clickText(page, '既読SKIP');
      await page.waitForFunction(() => !KIT.s.skip_on || KIT.s.choices, null, { timeout: 60000 }).catch(() => {});
      if (await page.evaluate(() => KIT.s.skip_on)) await clickText(page, '既読SKIP');
      if (await page.evaluate(() => !!document.querySelector('.kit-choice'))) {
        await page.locator('.kit-choice').nth(branch === 'c24a-001' ? 0 : 1).click(); await settled(page);
        await clickText(page, '既読SKIP');
        await page.waitForFunction(() => !KIT.s.skip_on, null, { timeout: 60000 }).catch(() => {});
        if (await page.evaluate(() => KIT.s.skip_on)) await clickText(page, '既読SKIP');
      }
      const ls2 = await tLeak(); const end2 = await st();
      check(size + '：既読SKIP で困り顔の区間から分岐（' + branch + '〜）の後まで送り抜けても、困り顔が後の行・分岐に残らない', ls2.length === 0 && end2.line !== 'c24-005' && !end2.ports.includes('troubled'), ls2.join(' / ') + ' ' + end2.line + ' ' + end2.ports);
    }
    // 変えた台詞 c24-006 は、旧い本文の既読では既読にならない（未読に戻るので既読SKIP は c24-006 で止まる）
    await page.evaluate(() => { const ids = [...KIT.byId.keys()]; KIT.s.seen = new Set(); for (const id of ids.slice(ids.indexOf('c24-001'), ids.indexOf('c24-013-3') + 1)) { const l = KIT.byId.get(id).line; KIT.s.seen.add(id + '#' + KitValidate.hashLine(id === 'c24-006' ? { ...l, text: 'あの店だけ。あんたが帰ってるときくらいしかできないから。' } : l)); } KIT.persist(); });
    await goTo('c24-003');
    const oldSeenKept = await page.evaluate(() => { const l = KIT.byId.get('c24-006').line; return KIT.s.seen.has('c24-006#' + KitValidate.hashLine(l)); });
    await clickText(page, '既読SKIP');
    await page.waitForFunction(() => !KIT.s.skip_on, null, { timeout: 30000 }).catch(() => {});
    const stop = await st();
    check(size + '：本文を変えた c24-006 は旧い本文の既読では既読にならず、既読SKIP は c24-006 で止まる（困り顔で表示する）', !oldSeenKept && stop.line === 'c24-006' && (TS(stop).file || '').includes('troubled'), stop.line + ' ' + stop.ports);
    const record = () => page.evaluate(() => { window.__rec = []; window.__recOn = true; const tick = () => { if (KIT.s.screen === 'play' && !KIT_STAGE.pending) { const k = KIT.s.lineId + '|' + [...document.querySelectorAll('.kit-portrait img')].map((p) => p.getAttribute('src').split('/').pop()).join('+'); if (window.__rec.at(-1) !== k) window.__rec.push(k); } if (window.__recOn) requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
    const leaks = async () => (await page.evaluate(() => { window.__recOn = false; return window.__rec; })).filter((k) => { const [id, p] = k.split('|'); return p.includes('crying-back') && !['c20-009', 'c20-010'].includes(id); });
    const markSeen = (a, b) => page.evaluate(([a, b]) => { const ids = [...KIT.byId.keys()]; KIT.s.seen = new Set(); for (const id of ids.slice(ids.indexOf(a), ids.indexOf(b))) KIT.s.seen.add(id + '#' + KitValidate.hashLine(KIT.byId.get(id).line)); KIT.persist(); }, [a, b]);
    // AUTO
    await goTo('c20-007'); await page.evaluate(() => { KIT.s.speed = 30; });
    await record(); await clickText(page, 'AUTO');
    await page.waitForFunction(() => KIT.s.lineId === 'c20-012', null, { timeout: 60000 }).catch(() => {});
    await clickText(page, 'AUTO'); await page.evaluate(() => { KIT.s.speed = 0; });
    const la = await leaks(); const recA = await page.evaluate(() => window.__rec);
    check(size + '：AUTO で c20-007 から c20-012 まで進めると、後ろ姿は c20-009〜c20-010 だけに出て、後の行に残らない', la.length === 0 && recA.some((k) => k.startsWith('c20-009|') && k.includes('crying-back')) && (await st()).line === 'c20-012', la.join(' / '));
    // 既読SKIP（c20-001〜c20-013 を既読にして送り抜ける）
    await markSeen('c20-001', 'c20-013');
    await goTo('c20-005b'); await record(); await clickText(page, '既読SKIP');
    await page.waitForFunction(() => !KIT.s.skip_on, null, { timeout: 60000 }).catch(() => {});
    if (await page.evaluate(() => KIT.s.skip_on)) await clickText(page, '既読SKIP');
    const ls = await leaks(); const ss = await st();
    check(size + '：既読SKIP で c20-005b から未読の c20-013 まで送り抜けても、後ろ姿が後の行に残らない', ls.length === 0 && ss.line === 'c20-013' && !ss.ports.includes('nakata'), ls.join(' / ') + ' ' + ss.line + ' ' + ss.ports);
    // 次の選択肢まで
    await markSeen('c20-001', 'c20-013');
    await goTo('c20-008'); await clickText(page, '次の選択肢まで（既読の文章だけを進めます）');
    const sn2 = await st();
    check(size + '：「次の選択肢まで」で c20-008 から最初の未読（c20-013）まで進めても、後ろ姿は残らない', sn2.line === 'c20-013' && !sn2.ports.includes('nakata'), sn2.line + ' ' + sn2.ports);
    // 新しい心の声は未読：既読の紹介部分を既読SKIP で送ると、c24-007b-p1 で止まる
    await markSeen('c24-001', 'c24-013');
    await page.evaluate(() => { KIT.s.seen = new Set([...KIT.s.seen].filter((k) => !k.startsWith('c24-007b-p1#'))); KIT.persist(); });
    await goTo('c24-001'); await clickText(page, '既読SKIP');
    await page.waitForFunction(() => !KIT.s.skip_on, null, { timeout: 30000 }).catch(() => {});
    const sp = await st();
    check(size + '：駅前の心の声（c24-007b-p1）は未読として扱われ、既読SKIP はここで止まる（表示した時点で既読になる）', sp.line === 'c24-007b-p1' && sp.speaker === '平野', sp.line);
  }
  await ctx.close();
}

// ----- 画面試験の実行（項目の選択・並行実行・出力の整列） -----
// 終了画面（docs/04-system.md「2.11 終了画面」）
// ・各結末の終盤の保存（自動セーブ。その位置まで通常プレイしたときのフラグ）から「つづきから」で再開し、送りで終了画面・タイトルへ進む。
//   画像・締め文・立ち絵と一枚絵を重ねないこと・本文枠
// ・終了画面へ進んだ入力に続く連打・押しっぱなし・AUTO・既読SKIP・「次の選択肢まで」で、自動ではタイトルへ戻らない
// ・以前の確認用の URL のパラメータ（?ending=…）が付いていても通常の入口で開き、起動の処理で保存を消さない・初期化しない
// ・保存から終盤を再開しても終了画面へ進む。旧い版の保存からも同じ
const V_KIT = require(path.join(ROOT, 'kit', 'releases', '0.1.0', 'validate.js'));
const V_STATE = (id) => V_KIT.stateAt(G, id);
const ENDING_LINE_TEXT = new Map(Object.values(G.scenes).flatMap((sc) => sc.lines.map((l) => [l.id, l.text])));
const lineText = (id) => ENDING_LINE_TEXT.get(id);
// 開始位置のフラグ：その位置まで通常プレイしたときの値（4試合のうち最初の n 試合に、事前の準備を選んで勝った経路。1年目の夏の自主練は守備）
const endingFlags = (n) => Object.assign({ hiranoFieldWork: true }, ...['ryuseiPrep', 'konanPrep', 'aotakePrep', 'teireiPrep'].slice(0, n).map((f) => ({ [f]: true })));
const ENDING_CHECKS = {
  e1: { start: 'c29k-001', last: 'c29k-004', end: 'c29k-005', bg: 'ending-defeat-misora-register', flags: endingFlags(0) },
  e2: { start: 'c31k-005', last: 'c31k-008', end: 'c31k-009', bg: 'ending-defeat-misora-register', flags: endingFlags(1) },
  e3: { start: 'c32m-003', last: 'c32m-006', end: 'c32m-007', bg: 'ending-defeat-misora-register', flags: endingFlags(2) },
  e4: { start: 'c33l-005', last: 'c33l-009', end: 'c33l-010', bg: 'ending-defeat-misora-register', flags: endingFlags(3) },
  e5: { start: 'c36-019', last: 'c36-021', end: 'c36-022', bg: 'ending-victory-misora-lounging', flags: endingFlags(4) },
};
// 自動セーブの位置とフラグを書き換えて「つづきから」で再開する（保存からの再開と同じ処理。ほかの試験の goTo と同じ準備の方法）
async function resumeAt(page, at, flags, version) {
  await page.goto(BASE + 'index.html');
  await page.waitForFunction(() => window.KIT && KIT.s);
  await page.evaluate(([key, v, a, f]) => {
    const raw = JSON.parse(localStorage.getItem(key));
    const all = Object.assign({}, ...Object.keys(window.KIT_GAME.flags).map((n) => ({ [n]: false })), f);
    raw.auto = { at: a, flags: all, dataVersion: v || raw.dataVersion };
    if (v) raw.dataVersion = v;
    localStorage.setItem(key, JSON.stringify(raw));
  }, [SAVE_KEY, version || null, at, flags]);
  await resumeHere(page);
}
const startNear = (page, k) => resumeAt(page, ENDING_CHECKS[k].start, ENDING_CHECKS[k].flags);
const endState = (page) => settled(page).then(() => page.evaluate(() => {
  const d = document.querySelector('.kit-dialogue').getBoundingClientRect();
  return {
    screen: KIT.s.screen, line: KIT.s.lineId, prose: document.querySelector('.kit-prose').textContent,
    bg: document.querySelector('.kit-bg').style.backgroundImage, cg: !document.querySelector('.kit-cg').hidden,
    ports: document.querySelectorAll('.kit-portrait img').length, label: document.querySelector('.kit-scene').textContent,
    frame: [d.left, d.top, d.width, d.height].map(Math.round).join(','), ending: !!(window.GAME_ENDING && GAME_ENDING.lineId),
    auto: KIT.s.auto_on, skip: KIT.s.skip_on, autoDisabled: KIT.ui.autoBtn.disabled, skipDisabled: KIT.ui.skipBtn.disabled,
    search: location.search,
  };
}));
// ブラウザの保存の中身（キーごと）
const realStorage = (page) => page.evaluate(() => { const o = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); o[k] = localStorage.getItem(k); } return JSON.stringify(o, Object.keys(o).sort()); });
async function seedNormalSave(page) {
  // 通常の入口で少し読み、自動セーブ・手動セーブ・既読・設定のある状態を作る
  await page.goto(BASE + 'index.html');
  await page.waitForFunction(() => window.KIT && KIT.s);
  await clickText(page, 'はじめから');
  await page.evaluate(() => { KIT.s.speed = 0; });
  for (let i = 0; i < 3; i++) await advance(page);
  await page.evaluate(() => { KIT.saveSlot(0); KIT.s.gallery['hirano-field-visit-vision'] = true; KIT.persist(); });
  await page.evaluate(() => KIT.closeModal());
}
// 登場人物紹介（game-profiles.js、docs/04-system.md「2.13」）：E5 の終了画面の既読による解放、機能追加前の保存、通常進行からの解放、操作とフォーカス、
// 保存が変わらないこと、ほかの作品の保存、画面の大きさごとの配置（紹介文を最後まで読める・操作が画面内）
async function profilesFlow(browser, viewport, full) {
  const size = viewport.width + '×' + viewport.height;
  const touch = viewport.height < 300;
  section('登場人物紹介（' + size + (touch ? '、タッチ' : '') + '）');
  const ctx = await browser.newContext(touch ? { viewport, isMobile: true, hasTouch: true } : { viewport });
  // 起動の途中のボタンの状態を記録する（hidden の付け外しの前の値から、文書に入った時点の状態を求める）。「？？？」や解放済みのボタンが一瞬でも出ないことを見る
  await ctx.addInitScript(() => {
    window.__profLog = [];
    new MutationObserver((ms) => {
      for (const m of ms) {
        for (const n of m.addedNodes || []) if (n.classList && n.classList.contains('game-profiles-open')) window.__profLog.push({ t: 'add' });
        if (m.target.classList && m.target.classList.contains('game-profiles-open')) window.__profLog.push({ t: m.type, old: m.oldValue });
      }
    }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true, attributeOldValue: true, attributeFilter: ['hidden'] });
  });
  const page = await openGame(ctx, { speedZero: true });
  const P = G.profiles;
  // 起動してからの見え方の並び（true＝見えていた）。文書に入った時点、hidden の付け外しのたび、現在
  const bootStates = () => page.evaluate(() => {
    const b = document.querySelector('.game-profiles-open'); const log = window.__profLog || [];
    const attrs = log.filter((x) => x.t === 'attributes');
    const states = (attrs.length ? attrs.map((x) => x.old === null) : []).concat([!b.hidden]);
    return { states, added: log.filter((x) => x.t === 'add').length, textChanged: log.some((x) => x.t === 'childList' || x.t === 'characterData'), text: b.textContent };
  });
  // タイトルのメニューのうち、見えていてフォーカスできるものを Tab で一巡した順（タッチの大きさでもキーボードで確かめる）
  const tabOrder = () => page.evaluate(() => {
    const want = [...document.querySelectorAll('.kit-title .kit-btn')].filter((b) => b.getClientRects().length > 0 && !b.disabled).map((b) => b.textContent);
    return want;
  }).then(async (want) => {
    await page.evaluate(() => { if (document.activeElement) document.activeElement.blur(); });
    const got = [];
    for (let i = 0; i < want.length + 3; i++) {
      await page.keyboard.press('Tab');
      const a = await page.evaluate(() => { const a = document.activeElement; return a && a.closest('.kit-title') ? a.textContent : null; });
      if (a === null) { if (got.length) break; else continue; }
      if (got.length && a === got[0]) break;
      got.push(a);
    }
    return { want, got };
  });
  const visibleTitle = () => page.evaluate(() => [...document.querySelectorAll('.kit-title .kit-btn')].filter((b) => b.getClientRects().length > 0).map((b) => b.textContent));
  const titleLayout = async (n) => {
    const names = await visibleTitle();
    const ok = [];
    for (let i = 0; i < names.length; i++) ok.push(await hitOk(page, '.kit-title .kit-btn:not([hidden])', i));
    // ボタンの間隔：隣り合う（同じ列の上下）ボタンの隙間がそろい、隠したボタンの空き枠がない
    const gaps = await page.evaluate(() => {
      const r = [...document.querySelectorAll('.kit-title .kit-btn')].filter((b) => b.getClientRects().length > 0).map((b) => b.getBoundingClientRect());
      const g = new Set();
      for (let i = 0; i < r.length; i++) for (let j = i + 1; j < r.length; j++) if (Math.abs(r[i].left - r[j].left) < 1) { g.add(Math.round(r[j].top - r[i].bottom)); break; }
      return [...g];
    });
    return { names, ok: ok.every(Boolean) && names.length === n, gaps, evenGaps: gaps.length === 1 };
  };
  const press = async (name) => { const b = page.getByRole('button', { name, exact: true }); return touch ? b.tap() : b.click(); };
  const reload = async () => { await page.reload(); await page.waitForFunction(() => window.KIT && KIT.s && window.GAME_PROFILES); await page.evaluate(() => { KIT.s.speed = 0; }); };
  const titleBtn = () => page.evaluate(() => { const b = document.querySelector('.game-profiles-open'); return { text: b.textContent, hidden: b.hidden, shown: b.getClientRects().length > 0 && getComputedStyle(b).display !== 'none', disabled: b.disabled, label: b.getAttribute('aria-label'), unlocked: GAME_PROFILES.isUnlocked() }; });
  // 読み上げの対象（アクセシビリティツリー）に、登場人物紹介・「？？？」・未解放の項目のボタンがない
  const a11yNone = async () => (await page.getByRole('button', { name: '登場人物紹介' }).count()) === 0 && (await page.getByRole('button', { name: '？？？' }).count()) === 0 && (await page.getByRole('button', { name: '未解放の項目' }).count()) === 0;
  const lockedOk = (t) => t.hidden && !t.shown && !t.unlocked && t.text === '登場人物紹介' && !t.label;
  const unlockedOk = (t) => !t.hidden && t.shown && !t.disabled && t.unlocked && t.text === '登場人物紹介' && !t.label;
  // 切り替えは次の人物の画像を描画できる状態になってから行う（game-profiles.js）。表示を読む前に、待っている切り替えが終わるのを待つ
  const view = async () => { await page.waitForFunction(() => !window.GAME_PROFILES || !GAME_PROFILES.pending, null, { timeout: 10000 }).catch(() => {}); return view0(); };
  const view0 = () => page.evaluate(() => {
    const d = document.querySelector('.game-profiles');
    if (!d) return { open: false, built: false };
    const q = (c) => d.querySelector(c);
    const a = document.activeElement;
    return { open: d.open, built: true, name: q('.game-profiles-name').textContent, text: q('.game-profiles-text p').textContent, pos: q('.game-profiles-pos').textContent,
      src: (q('.game-profiles-img').getAttribute('src') || '').split('/').pop(), prev: q('.game-profiles-prev').disabled, next: q('.game-profiles-next').disabled,
      focus: a === q('.game-profiles-prev') ? 'prev' : a === q('.game-profiles-next') ? 'next' : a === q('.game-profiles-back') ? 'back' : a === document.querySelector('.game-profiles-open') ? 'title' : (a && a.className) || '' };
  });
  const H = (id) => page.evaluate((id) => id + '#' + KitValidate.hashLine(KIT.byId.get(id).line), id);
  const writeSave = (seen, extra) => page.evaluate(([key, seen, extra]) => {
    const raw = { v: 1, game: KIT.g.id, dataVersion: KIT.g.dataVersion, flagSchema: KitSave.flagSchema(KIT.g), kit: '0.1.0', auto: { at: 'c10-003', flags: KitSave.cleanFlags(KIT.g, {}), dataVersion: KIT.g.dataVersion },
      slots: [{ at: 'c05-001', flags: KitSave.cleanFlags(KIT.g, {}), dataVersion: KIT.g.dataVersion, savedAt: 1 }, null, null], seen, gallery: { 'hirano-field-visit-vision': true }, settings: { speed: 0, sound: false, mix: { bgm: 100, amb: 100, se: 100 } }, ...extra };
    localStorage.setItem(key, JSON.stringify(raw));
  }, [SAVE_KEY, seen, extra || {}]);
  const e5 = await page.evaluate(() => GAME_PROFILES.e5Line);
  check(size + '：解放の判定は E5 の終了画面の行（c36-022）', e5 === 'c36-022', e5);

  if (full) {
    // 新しいデータ：ボタンは隠れ（空き枠なし・フォーカスなし・読み上げなし）、紹介の内容を画面に作らない。直接呼んでも開かない
    let t = await titleBtn();
    let boot = await bootStates();
    const opened = await page.evaluate(() => GAME_PROFILES.open());
    let v = await view();
    const leak = await page.evaluate((names) => names.filter((n) => document.body.innerText.includes(n) || document.body.innerHTML.includes(n)), P.map((p) => p.name).filter((n) => n.length > 2));
    check(size + '：E5 未到達ではタイトルに登場人物紹介のボタンが見えず（「？？？」も出さない）、直接呼んでも開かず、人物名・紹介文・立ち絵を画面に作らない', lockedOk(t) && opened === false && !v.built && leak.length === 0 && !(await page.evaluate(() => document.querySelector('.kit-title').innerText.includes('？？？'))), JSON.stringify({ t, opened, v, leak }));
    check(size + '：起動の途中でも、未解放のボタンは一度も見える状態にならない', boot.added === 1 && boot.states.every((x) => !x) && !boot.textChanged, JSON.stringify(boot));
    check(size + '：未解放では読み上げの対象に登場人物紹介・「？？？」のボタンがない', await a11yNone());
    let tab = await tabOrder();
    check(size + '：未解放では Tab のフォーカスが登場人物紹介に当たらず、見えているボタンを並びどおりに一巡する', JSON.stringify(tab.got) === JSON.stringify(tab.want) && !tab.got.includes('登場人物紹介') && tab.want.length >= 5, JSON.stringify(tab));
    let lay = await titleLayout(6);
    check(size + '：未解放ではメニューは6項目で、すべて画面内で押せ、ボタンの間隔がそろう（空き枠なし）', lay.ok && lay.evenGaps && lay.names.join(',') === 'はじめから,つづきから,章から始める,セーブ・読込,CG鑑賞,設定', JSON.stringify(lay));
    await snap(page, 'profiles-title-locked-' + vpName(viewport));
    // ほかのエンドの到達・終盤の既読・CG の解放・章の記録だけでは解放しない
    const others = await Promise.all(['c29k-005', 'c31k-009', 'c32m-007', 'c33l-010', 'c36-019', 'c36-020', 'c36-021'].map(H));
    await writeSave(others, { gallery: Object.fromEntries(Object.keys(G.assets.cgs).map((id) => [id, true])) });
    await page.evaluate((k) => localStorage.setItem(k, JSON.stringify({ v: 1, game: KIT.g.id, dataVersion: KIT.g.dataVersion, flagSchema: KitSave.flagSchema(KIT.g), imported: true, legacy: false, records: { 'koshien-final': { at: 'c33a-001', flags: KitSave.cleanFlags(KIT.g, { ryuseiPrep: true, konanPrep: true, aotakePrep: true }) } } })), CH_KEY);
    await reload();
    t = await titleBtn();
    boot = await bootStates();
    check(size + '：E1〜E4 の終了画面・E5 の直前の行の既読、すべての CG の解放、決勝前の章の記録だけでは表示も解放もしない（起動の途中も見えない）', lockedOk(t) && boot.states.every((x) => !x) && await a11yNone() && await page.evaluate(() => GAME_PROFILES.open()) === false, JSON.stringify({ t, boot }));
    // E5 の終了画面の本文が今と違う（旧い本文の既読）では解放しない（現在の本文のハッシュで判定）
    await writeSave([await page.evaluate(() => 'c36-022#' + KitValidate.hashLine({ id: 'c36-022', text: '別の本文' }))]);
    await reload();
    check(size + '：c36-022 の既読でも、本文が今と違うハッシュでは表示も解放もしない', lockedOk(await titleBtn()));
    // 機能追加前の保存：E5 の終了画面まで読んだ既読があれば、何もせずに解放される（移行・書き込みなし）
    await writeSave(others.concat([await H('c36-022')]));
    const legacyBefore = await realStorage(page);
    await reload();
    t = await titleBtn();
    boot = await bootStates();
    check(size + '：機能追加前に E5 の終了画面まで読んだ保存では「登場人物紹介」が表示されて押せる。起動しても保存は書き換えない', unlockedOk(t) && (await realStorage(page)) === legacyBefore, JSON.stringify(t));
    check(size + '：解放済みの保存の起動でも「？？？」は出ず、見えるのは判定のあと（一度隠れた状態から表示へ切り替わるだけ）', boot.added === 1 && boot.states[boot.states.length - 1] === true && boot.states.filter((x) => x).length === 1 && !boot.textChanged && boot.text === '登場人物紹介', JSON.stringify(boot));

    // 通常の進行：E5 の直前から送り、終了画面を経てタイトルへ戻ると解放される
    await page.evaluate(() => localStorage.clear());
    await seedNormalSave(page);
    await page.evaluate(() => { KIT.s.speed = 0; });
    await resumeAt(page, 'c36-021', endingFlags(4));
    check(size + '：E5 の直前（c36-021）ではまだ解放しない', !(await titleBtn()).unlocked && (await titleBtn()).hidden);
    await page.waitForTimeout(650);
    await page.click('.kit-dialogue');
    await page.waitForFunction(() => KIT.s.lineId === 'c36-022' && !KIT.s.typing, null, { timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(650);
    await page.click('.kit-dialogue');
    await page.waitForFunction(() => KIT.s.screen === 'title', null, { timeout: 5000 }).catch(() => {});
    t = await titleBtn();
    check(size + '：E5 の終了画面を経てタイトルへ戻ると、再読み込みなしで「CG鑑賞」の次に「登場人物紹介」が表示されて押せる', (await page.evaluate(() => KIT.s.screen)) === 'title' && unlockedOk(t) && (await visibleTitle()).join(',') === 'はじめから,つづきから,章から始める,セーブ・読込,CG鑑賞,登場人物紹介,設定', JSON.stringify(t));
    tab = await tabOrder();
    check(size + '：解放後は Tab のフォーカスが「CG鑑賞」の次に「登場人物紹介」へ当たり、見えているボタンを並びどおりに一巡する', JSON.stringify(tab.got) === JSON.stringify(tab.want) && tab.got.indexOf('登場人物紹介') === tab.got.indexOf('CG鑑賞') + 1 && tab.got.indexOf('CG鑑賞') >= 0, JSON.stringify(tab));
    // 閲覧の前後で保存が変わらないことを見るため、ほかの作品の保存も置いておく
    await page.evaluate(() => localStorage.setItem('kit:another-game:v1', '{"v":1,"game":"another-game","seen":["x#1"]}'));
    const before = await realStorage(page);

    // 開く：最初の人物、「次へ」にフォーカス、先頭の「前へ」は押せない
    await page.getByRole('button', { name: '登場人物紹介', exact: true }).click();
    v = await view();
    check(size + '：開くと 1 / 9 の平野知樹（試合用ユニフォーム）で、「次へ」にフォーカスし、先頭の「前へ」は押せない', v.open && v.pos === '1 / 9' && v.name === P[0].name && v.text === P[0].text && v.src === 'hirano-game-uniform-normal.webp' && v.prev && !v.next && v.focus === 'next', JSON.stringify(v));
    // キーボード（→）で順に進み、9人の順序・名前・本文・立ち絵が game.js の profiles どおり。末尾で止まり、フォーカスは「前へ」へ
    const seq = [];
    for (let i = 1; i < P.length; i++) { await page.keyboard.press('ArrowRight'); const x = await view(); seq.push(x); }
    const want = P.slice(1).map((p, i) => ({ name: p.name, text: p.text, pos: (i + 2) + ' / 9', src: G.assets.portraits[p.portrait.char][p.portrait.expr].split('/').pop() }));
    const bad = seq.filter((x, i) => x.name !== want[i].name || x.text !== want[i].text || x.pos !== want[i].pos || x.src !== want[i].src);
    check(size + '：→キーで9人を順に表示し、名前・本文・立ち絵・現在位置が profiles どおり', bad.length === 0, JSON.stringify(bad.slice(0, 2)));
    v = seq[seq.length - 1];
    check(size + '：末尾（9 / 9 神条厳）では「次へ」が押せず、フォーカスは「前へ」へ移る', v.pos === '9 / 9' && v.name === '神条厳' && v.next && !v.prev && v.focus === 'prev', JSON.stringify(v));
    await page.keyboard.press('ArrowRight');
    check(size + '：末尾でさらに→を押しても先頭へ戻らない（循環しない）', (await view()).pos === '9 / 9');
    await page.keyboard.press('Enter'); // フォーカスのある「前へ」をキーで押す
    v = await view();
    check(size + '：「前へ」を Enter で押すと 8 / 9（斎藤柔斗）へ戻る', v.pos === '8 / 9' && v.name === '斎藤柔斗', JSON.stringify(v));
    for (let i = 0; i < 9; i++) await page.keyboard.press('ArrowLeft');
    v = await view();
    check(size + '：←キーで先頭まで戻り、先頭で止まる。フォーカスは「次へ」', v.pos === '1 / 9' && v.prev && v.focus === 'next', JSON.stringify(v));
    await page.getByRole('button', { name: '次へ', exact: true }).click();
    check(size + '：「次へ」のクリックで 2 / 9（神条美空）', (await view()).name === '神条美空');
    // Esc で閉じ、タイトルの「登場人物紹介」へフォーカスが戻る。タイトルの操作は通常どおり
    await page.keyboard.press('Escape');
    v = await view();
    check(size + '：Esc で閉じ、タイトルの「登場人物紹介」へフォーカスが戻る', !v.open && v.focus === 'title' && (await page.evaluate(() => KIT.s.screen)) === 'title', JSON.stringify(v));
    await page.keyboard.press('Enter');
    v = await view();
    check(size + '：フォーカスしたまま Enter で開き直すと先頭から', v.open && v.pos === '1 / 9' && v.focus === 'next', JSON.stringify(v));
    await page.getByRole('button', { name: 'タイトルへ戻る', exact: true }).click();
    v = await view();
    check(size + '：「タイトルへ戻る」で閉じ、フォーカスが戻る', !v.open && v.focus === 'title', JSON.stringify(v));
    await press('CG鑑賞');
    const cgOpen = await page.evaluate(() => document.querySelector('.kit-modal').open);
    await clickText(page, '閉じる');
    check(size + '：閉じたあとも、タイトルの「CG鑑賞」が開ける', cgOpen);
    check(size + '：開いて読んで閉じても、保存（自動セーブ・手動セーブ・既読・CG・章の記録・設定）とほかの作品の保存は変わらない', (await realStorage(page)) === before);
    // はじめから・周回・再読み込み・章から始めるのあとも解放は続く
    await press('はじめから');
    await page.waitForFunction(() => KIT.s.screen === 'play');
    check(size + '：作品画面では直接呼んでも開かない', await page.evaluate(() => GAME_PROFILES.open()) === false && !(await view()).open);
    await advance(page);
    await clickText(page, 'タイトル');
    await page.waitForFunction(() => KIT.s.screen === 'title');
    let t2 = await titleBtn();
    await reload();
    const t3 = await titleBtn();
    await press('章から始める');
    await clickText(page, '1年目の春');
    await page.getByRole('button', { name: 'この章から始める', exact: true }).click().catch(() => {});
    await page.waitForFunction(() => KIT.s.screen === 'play');
    await clickText(page, 'タイトル');
    await page.waitForFunction(() => KIT.s.screen === 'title');
    const t4 = await titleBtn();
    check(size + '：はじめから・再読み込み・章から始めたあとも解放は続く', [t2, t3, t4].every(unlockedOk), JSON.stringify([t2, t3, t4]));
    check(size + '：ほかの作品の保存は変わらない', (await page.evaluate(() => localStorage.getItem('kit:another-game:v1'))) === '{"v":1,"game":"another-game","seen":["x#1"]}');
    await snap(page, 'profiles-title-' + vpName(viewport));
  } else {
    // 未解放の配置：ボタンは隠れ、6項目がすべて画面内で押せ、間隔がそろう。Tab・読み上げの対象にもならない
    const t = await titleBtn();
    const lay = await titleLayout(6);
    const tab = await tabOrder();
    check(size + '：未解放ではボタンが見えず、メニュー6項目がすべて画面内で押せ、間隔がそろう（空き枠なし）', lockedOk(t) && lay.ok && lay.evenGaps && !lay.names.includes('登場人物紹介'), JSON.stringify({ t, lay }));
    check(size + '：未解放では Tab・読み上げの対象に登場人物紹介がない', JSON.stringify(tab.got) === JSON.stringify(tab.want) && !tab.got.includes('登場人物紹介') && await a11yNone(), JSON.stringify(tab));
    await snap(page, 'profiles-title-locked-' + vpName(viewport));
    await writeSave([await H('c36-022')]);
    await reload();
  }

  // 解放後の配置：「CG鑑賞」の次に「登場人物紹介」があり、7項目がすべて画面内で押せ、間隔がそろう。Tab で順に当たる
  const lay7 = await titleLayout(7);
  const tab7 = await tabOrder();
  check(size + '：タイトルの「CG鑑賞」の次に「登場人物紹介」があり、メニュー（' + lay7.names.length + '個）がすべて画面内で押せ、間隔がそろう', lay7.names.indexOf('登場人物紹介') === lay7.names.indexOf('CG鑑賞') + 1 && lay7.ok && lay7.evenGaps, JSON.stringify(lay7));
  check(size + '：解放後は Tab で「CG鑑賞」の次に「登場人物紹介」へ当たる', JSON.stringify(tab7.got) === JSON.stringify(tab7.want) && tab7.got.indexOf('登場人物紹介') === tab7.got.indexOf('CG鑑賞') + 1, JSON.stringify(tab7));
  await snap(page, 'profiles-title-unlocked-' + vpName(viewport));
  await press('登場人物紹介');
  // 各人物で：操作のボタンが画面内で押せ、紹介文は枠の中でスクロールして最後まで読め、文字は小さすぎず、立ち絵は枠の中に描かれる
  const badL = [];
  for (let i = 0; i < P.length; i++) {
    await page.waitForFunction(() => { const i = document.querySelector('.game-profiles-img'); return i && i.complete && i.naturalWidth > 0; }, null, { timeout: 10000 }).catch(() => {});
    const r = await page.evaluate(() => {
      const d = document.querySelector('.game-profiles'); const q = (c) => d.querySelector(c);
      const R = (e) => e.getBoundingClientRect();
      const inView = (e) => { const r = R(e); return r.left >= -0.5 && r.top >= -0.5 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5 && r.width > 0 && r.height > 0; };
      const hit = (e) => { const r = R(e); const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!top && (top === e || e.contains(top)) && e.scrollWidth <= e.clientWidth + 1; };
      const box = q('.game-profiles-text'); const p = q('.game-profiles-text p');
      box.scrollTop = box.scrollHeight;
      const br = R(box); const range = document.createRange(); range.selectNodeContents(p); const rects = [...range.getClientRects()]; const lastRect = rects[rects.length - 1];
      const fig = R(q('.game-profiles-portrait')); const img = q('.game-profiles-img'); const ir = R(img);
      const res = { pos: q('.game-profiles-pos').textContent,
        buttons: ['.game-profiles-prev', '.game-profiles-next', '.game-profiles-back'].every((c) => inView(q(c)) && hit(q(c)) && R(q(c)).height >= 40),
        name: inView(q('.game-profiles-name')), boxIn: inView(box), boxH: Math.round(br.height),
        lastVisible: !!lastRect && lastRect.bottom <= br.bottom + 1 && lastRect.top >= br.top - 1, fs: parseFloat(getComputedStyle(p).fontSize),
        fig: inView(q('.game-profiles-portrait')) && fig.height >= 60, img: (() => { // 描かれた範囲（透明な余白を除く。game-profiles.js の表）が枠の中にあり、枠の高さか幅のどちらかをほぼ使っている
          if (!img.complete || !img.naturalWidth) return false;
          const v = (n) => parseFloat(img.style.getPropertyValue(n)); const k = ir.height / 1280;
          const L = ir.left + (v('--cx') - v('--dw') / 2) * k, T = ir.top + (v('--cy') - v('--dh') / 2) * k, W = v('--dw') * k, Hh = v('--dh') * k;
          return L >= fig.left - 1 && T >= fig.top - 1 && L + W <= fig.right + 1 && T + Hh <= fig.bottom + 1 && (Hh >= fig.height * 0.97 || W >= fig.width * 0.97); })() };
      box.scrollTop = 0;
      return res;
    });
    if (!r.buttons || !r.name || !r.boxIn || r.boxH < 48 || !r.lastVisible || r.fs < 14 || !r.fig || !r.img) badL.push(JSON.stringify(r));
    if (i < P.length - 1) await press('次へ');
  }
  check(size + '：9人とも、前へ・次へ・タイトルへ戻るが画面内で押せ、紹介文は枠の中で最後まで読め（14px 以上）、立ち絵は枠の中に描かれる', badL.length === 0, badL.slice(0, 2).join(' / '));
  await snap(page, 'profiles-' + vpName(viewport));
  await press('タイトルへ戻る');
  check(size + '：閉じるとタイトルへ戻る', !(await view()).open && (await page.evaluate(() => KIT.s.screen)) === 'title');
  await ctx.close();
}
// 章から始める（game-chapters.js、docs/04-system.md「2.12」）：解放の条件、開始状態の記録と復元、通常の保存との分離、旧い保存の引き継ぎ、壊れた記録、画面と入力
const CH_KEY = SAVE_KEY + ':chapters';
async function chapterSelectFlow(browser, viewport, full) {
  const size = viewport.width + '×' + viewport.height;
  const touch = viewport.height < 300;
  section('章から始める（' + size + (touch ? '、タッチ' : '') + '）');
  const ctx = await browser.newContext(touch ? { viewport, isMobile: true, hasTouch: true } : { viewport });
  const page = await openGame(ctx, { speedZero: true });
  const press = async (name) => { const b = page.getByRole('button', { name, exact: true }); return touch ? b.tap() : b.click(); };
  const store = () => page.evaluate((k) => localStorage.getItem(k), CH_KEY);
  const main = () => page.evaluate((k) => localStorage.getItem(k), SAVE_KEY);
  const rec = () => page.evaluate(() => JSON.parse(JSON.stringify(GAME_CHAPTERS.records)));
  const listState = () => page.evaluate(() => [...document.querySelectorAll('.game-chapter-list .game-chapter')].map((b) => (b.disabled ? '-' : '+') + b.textContent));
  const reload = async () => { await page.reload(); await page.waitForFunction(() => window.KIT && KIT.s); await page.evaluate(() => { KIT.s.speed = 0; }); };
  const st = () => settled(page).then(() => page.evaluate(() => {
    const s = KIT.s; const want = KitValidate.stateAt(KIT_GAME, s.lineId); const ap = KIT_STAGE.applied || {};
    const pp = (p) => (p ? p.char + '/' + p.expr : '');
    return { line: s.lineId, screen: s.screen, flags: JSON.stringify(s.flags), auto: s.auto_on, skip: s.skip_on, nc: !!(window.GAME_NEXT_CHOICE && GAME_NEXT_CHOICE.running),
      shownOk: !KIT_STAGE.pending && (ap.bg || null) === (want.bg || null) && (ap.cg || null) === (want.cg || null) && pp(ap.portraits && ap.portraits.left) === pp(want.portraits.left) && pp(ap.portraits && ap.portraits.right) === pp(want.portraits.right),
      gallery: Object.keys(s.gallery).sort().join(','), seen: s.seen.size, saved: JSON.parse(localStorage.getItem('kit:novelgame02-koshien:v1')).auto };
  }));
  const D = await page.evaluate(() => JSON.stringify(KitSave.cleanFlags(KIT_GAME, {})));
  const withFlags = (f) => JSON.stringify({ ...JSON.parse(D), ...f });
  // 画面：タイトルのメニューに「章から始める」があり、見えているすべてのメニューが画面内で押せる（未解放の登場人物紹介は隠れている）
  const titleBtns = await page.evaluate(() => [...document.querySelectorAll('.kit-title .kit-btn:not([hidden])')].map((b) => b.textContent));
  const titleOk = [];
  for (let i = 0; i < titleBtns.length; i++) titleOk.push(await hitOk(page, '.kit-title .kit-btn:not([hidden])', i));
  check(size + '：タイトルの「つづきから」の次に「章から始める」があり、メニュー（' + titleBtns.length + '個）がすべて画面内で押せる', titleBtns.indexOf('章から始める') === titleBtns.indexOf('つづきから') + 1 && titleOk.every(Boolean), titleBtns.join(',') + ' ' + titleOk.join(','));
  // 新しいデータ：選べる章はなく、未到達の章は名前を出さない。開いて閉じても保存は作らない
  await press('章から始める');
  let ls = await listState();
  const emptyText = await page.textContent('.kit-modal-body');
  check(size + '：新しいデータでは全' + ls.length + '章が「未到達」で押せず、選べる章がないことを示す（章の名前・場面ID・行IDを出さない）', ls.length === 9 && ls.every((x) => x === '-未到達') && /まだ選べる章はありません/.test(emptyText) && !/c\d|scene|flags|y1-/.test(emptyText), ls.join(','));
  const bodyFits = await page.evaluate(() => { const b = document.querySelector('.kit-modal-body'); const last = [...b.querySelectorAll('button')].pop(); last.scrollIntoView(); const r = last.getBoundingClientRect(); return r.bottom <= innerHeight + 0.5 && r.top >= 0 && [...b.querySelectorAll('button')].every((x) => x.scrollWidth <= x.clientWidth + 1); });
  check(size + '：章の一覧は画面内でスクロールでき、最後の「タイトルへ戻る」まで届き、ボタンの文字が切れない', bodyFits);
  await press('タイトルへ戻る');
  check(size + '：一覧を開いて閉じても、通常の保存も章の記録も作らない', (await main()) === null && (await store()) === null && !(await page.evaluate(() => document.querySelector('.kit-modal').open)));
  // はじめから：1年目の春に到達して記録（既定のフラグ）
  await press('はじめから');
  await page.waitForFunction(() => KIT.s.screen === 'play');
  let r = await rec();
  check(size + '：はじめから で「1年目の春」（c01-001）に到達し、既定のフラグで記録する', JSON.stringify(Object.keys(r)) === '["y1-spring"]' && r['y1-spring'].at === 'c01-001' && JSON.stringify(r['y1-spring'].flags) === D);
  if (full) {
    // 通常の送りで章の最初の行へ：1年目の夏の選択（置きティー）→ 1年目の秋〜冬（c22-001）の開始状態にそのフラグが入る
    const goTo = async (id, flags) => { await page.evaluate(([key, at, fl]) => { const raw = JSON.parse(localStorage.getItem(key)); raw.auto = { ...raw.auto, at, flags: { ...raw.auto.flags, ...fl } }; localStorage.setItem(key, JSON.stringify(raw)); }, [SAVE_KEY, id, flags || {}]); await resumeHere(page); };
    const prevOf = (id) => page.evaluate((id) => { const ids = [...KIT.byId.keys()]; return ids[ids.indexOf(id) - 1]; }, id);
    await goTo(await prevOf('csummer-001'));
    await advance(page);
    check(size + '：通常の送りで「1年目の夏」（csummer-001）に到達して記録する', (await st()).line === 'csummer-001' && (await rec())['y1-summer'] && JSON.stringify((await rec())['y1-summer'].flags) === D);
    await goTo('cxp-001');
    for (let i = 0; i < 40 && !(await page.evaluate(() => KIT.s.choicesVisible)); i++) await advance(page);
    await page.waitForTimeout(80);
    await page.locator('.kit-choice').nth(1).click();
    check(size + '：1年目の夏の選択（置きティー）で hiranoBatWork が立つ', JSON.parse((await st()).flags).hiranoBatWork === true);
    await goTo(await prevOf('c22-001'));
    await advance(page);
    r = await rec();
    check(size + '：「1年目の秋〜冬」（c22-001）に到達し、その時点のフラグ（置きティー）で記録する', r['y1-autumn'] && r['y1-autumn'].at === 'c22-001' && JSON.stringify(r['y1-autumn'].flags) === withFlags({ hiranoBatWork: true }), JSON.stringify(r['y1-autumn']));
    // 章の途中では記録を書かない。後半のフラグを持ったまま、記録は変わらない
    const before = await store();
    await page.evaluate(() => { KIT.s.flags.ryuseiPrep = true; KIT.s.flags.konanPrep = true; });
    await advance(page); await advance(page);
    check(size + '：章の途中（c22-002 以降）では記録を書き換えない', (await store()) === before);
    // リロードしても記録は残る
    await reload();
    check(size + '：リロード後も章の記録が残る', JSON.stringify(await rec()) === JSON.stringify(r));
    // 終了画面からタイトルへ（自動セーブが消える）でも記録は残る
    await goTo('c29k-005');
    await page.waitForTimeout(600);
    await advance(page);
    await page.waitForFunction(() => KIT.s.screen === 'title', null, { timeout: 5000 });
    check(size + '：結末（E1）のあと自動セーブは消えるが、章の記録は残る', JSON.parse(await main()).auto === null && JSON.stringify(await rec()) === JSON.stringify(r));
    // 章を選ぶ：つづきからがないので確認なしで始まる。記録のフラグで始まり、後半のフラグ（ryuseiPrep・konanPrep）を持ち込まない
    const gBefore = await page.evaluate(() => Object.keys(KIT.s.gallery).sort().join(','));
    const seenBefore = await page.evaluate(() => KIT.s.seen.size);
    const storeBefore = await store();
    await press('章から始める');
    ls = await listState();
    check(size + '：到達した3章だけが名前つきで押せ、ほかは「未到達」。最後に進んだときの選択を引き継ぐことを示す', JSON.stringify(ls) === JSON.stringify(['+1年目の春', '+1年目の夏', '+1年目の秋〜冬', '-未到達', '-未到達', '-未到達', '-未到達', '-未到達', '-未到達']) && /最後に進んだときの選択内容を引き継ぎます/.test(await page.textContent('.kit-modal-body')), ls.join(','));
    await press('1年目の秋〜冬');
    let s = await st();
    check(size + '：「1年目の秋〜冬」を選ぶと c22-001 から、記録のフラグ（置きティー）で始まり、後半のフラグを持ち込まない', s.screen === 'play' && s.line === 'c22-001' && s.flags === withFlags({ hiranoBatWork: true }), JSON.stringify(s));
    check(size + '：背景・立ち絵・一枚絵は c22-001 の指定どおりで、AUTO・既読SKIP・次の選択肢までは動いていない', s.shownOk && !s.auto && !s.skip && !s.nc);
    check(size + '：章を選んだだけでは CG 鑑賞の解放は増えず、既読は表示した最初の行の分だけ', s.gallery === gBefore && s.seen <= seenBefore + 1);
    check(size + '：章から始めたプレイは自動セーブに残り（c22-001）、章の記録は変わらない', s.saved && s.saved.at === 'c22-001' && (await store()) === storeBefore);
    // 別の選択でやり直す：1年目の夏から、守備（ノック）を選ぶと、その先の展開と記録が変わる
    await page.evaluate(() => KIT.showTitle());
    await press('章から始める');
    await press('1年目の夏');
    check(size + '：つづきからの位置があるときは、置き換わることを示してから始める（取り消せる）', /置き換わります/.test(await page.textContent('.kit-modal-body')));
    const mainBefore = await main();
    await press('章の一覧へ戻る');
    await press('閉じる');
    check(size + '：確認で取り消し・一覧を閉じても、自動セーブと手動セーブは変わらない', (await main()) === mainBefore);
    await press('章から始める');
    await press('1年目の夏');
    await press('この章から始める');
    s = await st();
    check(size + '：確認のあと「1年目の夏」（csummer-001）から既定のフラグで始まる', s.line === 'csummer-001' && s.flags === D, JSON.stringify(s));
    for (let i = 0; i < 80 && !(await page.evaluate(() => KIT.s.choicesVisible)); i++) await advance(page);
    await page.waitForTimeout(80);
    await page.locator('.kit-choice').nth(0).click();
    await goTo(await prevOf('c22-001'));
    await advance(page);
    r = await rec();
    check(size + '：同じ章に別の選択（ノック）で再び到達すると、新しい開始状態で記録を置き換える', JSON.stringify(r['y1-autumn'].flags) === withFlags({ hiranoFieldWork: true }), JSON.stringify(r['y1-autumn']));
    const nextScene = await page.evaluate(() => KIT_GAME.scenes['rookies-teirei'].next({ ...KIT.s.flags }));
    check(size + '：その先の分岐も新しい選択に従う（5月の練習試合は守備の経路）', nextScene === 'teirei-scrimmage-fielding', nextScene);
    const w0 = await page.evaluate(() => GAME_CHAPTERS.writes);
    await page.evaluate(() => KIT.goLine('c22-001', { jump: true, instant: true }));
    check(size + '：同じ位置・同じフラグで再び到達しても、記録を書き直さない', (await page.evaluate(() => GAME_CHAPTERS.writes)) === w0);
    // 手動セーブ・読込は従来どおり
    await page.evaluate(() => KIT.saveSlot(0));
    await press('閉じる');
    await advance(page); await advance(page);
    await page.evaluate(() => KIT.loadSlot(0));
    check(size + '：手動セーブ・読込は従来どおり（章の記録とは別）', (await st()).line === 'c22-001' && JSON.parse(await main()).slots[0].at === 'c22-001');
    // AUTO 中にタイトルへ戻り、章から始めても AUTO は止まっている
    await clickText(page, 'AUTO');
    await page.evaluate(() => KIT.showTitle());
    await press('章から始める');
    await press('1年目の春');
    await press('この章から始める');
    s = await st();
    check(size + '：AUTO を使っていても、章から始めると AUTO・既読SKIP は止まった状態で始まる', s.line === 'c01-001' && !s.auto && !s.skip && s.flags === D);
    // キーボード：一覧を開くと最初の章にフォーカスがあり、Enter で確認へ、Enter で始まる（本文は送らない）
    await page.evaluate(() => KIT.showTitle());
    await page.getByRole('button', { name: '章から始める', exact: true }).focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    s = await st();
    check(size + '：キーボード（Enter）でも一覧→確認→開始ができ、開始した行を送らない', s.screen === 'play' && s.line === 'c01-001', JSON.stringify(s));

    section('章から始める：旧い保存の引き継ぎと壊れた記録（' + size + '）');
    // この機能より前の保存：自動セーブが c27-001（章の最初の行）、手動セーブ1が c22-001、2が c22-010（章の途中）。既読は c01-001・csummer-001・csecond-001
    const legacy = (extra) => page.evaluate(([key, chKey, D, extra]) => {
      localStorage.removeItem(chKey); localStorage.removeItem(chKey + ':broken');
      const raw = JSON.parse(localStorage.getItem(key));
      const f = JSON.parse(D);
      const H = (id) => id + '#' + KitValidate.hashLine(KIT.byId.get(id).line);
      raw.auto = { at: 'c27-001', flags: { ...f, hiranoFieldWork: true }, dataVersion: KIT_GAME.dataVersion };
      raw.slots = [{ at: 'c22-001', flags: { ...f, hiranoBatWork: true }, dataVersion: KIT_GAME.dataVersion, savedAt: 1 }, { at: 'c22-010', flags: { ...f, hiranoFieldWork: true }, dataVersion: KIT_GAME.dataVersion, savedAt: 2 }, null];
      raw.seen = ['c01-001#00000000', H('csummer-001'), H('csecond-001'), H('c31a-001')];
      raw.gallery = { 'c04-misora-arrival': true };
      Object.assign(raw, extra || {});
      localStorage.setItem(key, JSON.stringify(raw));
      return JSON.stringify({ auto: raw.auto, slots: raw.slots, gallery: raw.gallery });
    }, [SAVE_KEY, CH_KEY, D, extra]);
    const legacyMain = await legacy();
    await reload();
    r = await rec();
    check(size + '：旧い保存から、既定のフラグに決まる章（1年目の春・夏）を既読から、保存位置がちょうど章の最初の行にある章（1年目の秋〜冬・2年目の夏の県大会）をその保存のフラグで引き継ぐ',
      JSON.stringify(Object.keys(r).sort()) === JSON.stringify(['y1-autumn', 'y1-spring', 'y1-summer', 'y2-regional']) && JSON.stringify(r['y1-autumn'].flags) === withFlags({ hiranoBatWork: true }) && JSON.stringify(r['y2-regional'].flags) === withFlags({ hiranoFieldWork: true }) && JSON.stringify(r['y1-spring'].flags) === D, JSON.stringify(Object.keys(r)));
    check(size + '：既読だけの章（2年目の春・甲子園2回戦の前）は、選択の結果を推測して作らない', !r['y2-spring'] && !r['koshien-second']);
    const mainAfter = await page.evaluate((k) => { const raw = JSON.parse(localStorage.getItem(k)); return JSON.stringify({ auto: raw.auto, slots: raw.slots, gallery: raw.gallery }); }, SAVE_KEY);
    check(size + '：引き継いでも、通常の保存（自動・手動セーブ・CG 解放）は変わらない', mainAfter === legacyMain);
    await press('章から始める');
    check(size + '：旧い保存のあるデータでは、開始状態はこの機能の追加後から記録されることを示す', /この機能を追加したあとのプレイから記録されます/.test(await page.textContent('.kit-modal-body')));
    await press('閉じる');
    const imported = await store();
    await reload();
    check(size + '：引き継ぎは一度だけ（リロードしても記録を作り直さない）', (await store()) === imported);
    // 壊れた記録：読めない JSON。通常の保存は壊さず、記録は空として扱い、元の文字列は別のキーに残す
    await page.evaluate((k) => localStorage.setItem(k, '{broken'), CH_KEY);
    const mainBroken = await main();
    await reload();
    // 読めない記録は使わず、旧い保存と同じ規則（保存位置がちょうど章の最初の行・既定のフラグの章の既読）だけで作り直す
    const rebuilt = await rec();
    check(size + '：読めない章の記録は使わず、通常の保存から正確に分かる章（1年目の春・夏、手動セーブの1年目の秋〜冬、自動セーブの2年目の夏の県大会）だけで作り直す。通常の保存は変えず、元の文字列は別のキーに残す',
      JSON.stringify(Object.keys(rebuilt).sort()) === JSON.stringify(['y1-autumn', 'y1-spring', 'y1-summer', 'y2-regional']) && (await main()) === mainBroken && (await page.evaluate((k) => localStorage.getItem(k + ':broken'), CH_KEY)) === '{broken', JSON.stringify(Object.keys(rebuilt)));
    await page.evaluate(() => KIT.continueGame());
    check(size + '：壊れた記録があっても、つづきからは従来どおり', (await st()).line === 'c27-001');
    // 欠けた・不正な記録：フラグが欠けた章・位置が違う章は捨て、正しい章だけ使う
    await page.evaluate(([k, D]) => {
      const f = JSON.parse(D);
      localStorage.setItem(k, JSON.stringify({ v: 1, game: 'novelgame02-koshien', dataVersion: KIT_GAME.dataVersion, flagSchema: KitSave.flagSchema(KIT_GAME), imported: true, legacy: false,
        records: { 'y1-spring': { at: 'c01-001', flags: f }, 'y1-summer': { at: 'c01-001', flags: f }, 'y1-autumn': { at: 'c22-001', flags: { hiranoBatWork: 'yes' } }, 'y2-spring': { at: 'csecond-001' }, 'unknown': { at: 'c01-001', flags: f } } }));
    }, [CH_KEY, D]);
    await reload();
    check(size + '：位置が違う・フラグが欠けた・不正な値の章の記録は捨て、正しい章（1年目の春）だけを使う', JSON.stringify(Object.keys(await rec())) === '["y1-spring"]');
    // 旧い保存の途中（章の最初の行でない位置）から再開しても、その前の章を今のフラグで作らない。章の最初の行から再開したときは記録する
    await page.evaluate((k) => localStorage.removeItem(k), CH_KEY);
    await legacy({ auto: { at: 'c22-010', flags: { ...JSON.parse(D), hiranoBatWork: true }, dataVersion: await page.evaluate(() => KIT_GAME.dataVersion) }, slots: [null, null, null], seen: [] });
    await reload();
    await page.evaluate(() => KIT.continueGame());
    check(size + '：旧い保存の章の途中（c22-010）から再開しても、「1年目の秋〜冬」の開始状態を作らない', !(await rec())['y1-autumn']);
  }
  await snap(page, 'chapter-select-' + viewport.width + 'x' + viewport.height);
  await ctx.close();
}

async function endingScreenFlow(browser, vp, full) {
  section('終了画面（' + vpName(vp) + '）');
  const keys = full ? Object.keys(ENDING_CHECKS) : ['e1', 'e5'];
  const ctx = await browser.newContext({ viewport: vp });
  const page = await openGame(ctx);
  await seedNormalSave(page);
  const before = await realStorage(page);
  const seeded = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)), SAVE_KEY);
  const seededAt = seeded.auto && seeded.auto.at;
  check(vpName(vp) + '：保存（自動セーブ・手動セーブ・既読・CG の解放）がある状態から始める', /^c01-00\d$/.test(seededAt || '') && !!seeded.slots[0] && seeded.seen.length >= 2 && seeded.gallery['hirano-field-visit-vision'] === true, JSON.stringify(seeded.auto));
  // 以前の確認用の URL のパラメータが付いていても、通常の入口（タイトル）で開き、起動の処理で保存を消さない・初期化しない
  for (const q of full ? ['e1', 'e5', 'E5', 'e6', '', '../e1'] : ['e1']) {
    await page.goto(BASE + '?ending=' + encodeURIComponent(q));
    await page.waitForFunction(() => window.KIT && KIT.s);
    await page.waitForTimeout(300);
    const s = await endState(page);
    check('?ending=' + q + ' で開いても通常の入口（タイトル）から始まり、終盤へ移らない。保存はそのまま（つづきからは保存の位置）',
      s.screen === 'title' && !s.ending && !(await page.evaluate(() => 'GAME_ENDING_CHECK' in window))
      && (await realStorage(page)) === before && await page.evaluate((at) => !!KIT.s.auto && KIT.s.auto.at === at, seededAt), JSON.stringify(s));
  }
  for (const k of keys) {
    const c = ENDING_CHECKS[k];
    await startNear(page, k);
    let s = await endState(page);
    const want = V_STATE(c.start);
    check(k + '：保存から ' + c.start + ' を再開し、通常プレイと同じ背景・立ち絵・一枚絵で表示する',
      s.screen === 'play' && s.line === c.start && s.prose === lineText(c.start) && s.bg.includes(G.assets.backgrounds[want.bg]) && s.cg === !!want.cg && s.ports === [want.portraits.left, want.portraits.right].filter(Boolean).length, JSON.stringify(s));
    while ((await endState(page)).line !== c.last) await advance(page);
    const frameLast = (await endState(page)).frame;
    const blocked0 = await page.evaluate(() => GAME_ENDING.blocked);
    await page.click('.kit-dialogue'); // 本編の最後の文章から送る
    // 終了画面へ進んだ直後の連打では戻らない（ほかの確認や画面の保存を挟むと 500ms を過ぎるので、送った直後に続けて押す）
    await page.click('.kit-dialogue'); await page.click('.kit-dialogue');
    const blockedTaps = (await page.evaluate(() => GAME_ENDING.blocked)) - blocked0;
    s = await endState(page);
    check(k + '：本編の最後の文章（' + c.last + '）から1回の送りで終了画面（' + c.end + '）へ進み、終了用の画像（' + c.bg + '）と締め文を本文枠に出す',
      s.screen === 'play' && s.line === c.end && s.ending && s.bg.includes('assets/endings/' + c.bg + '.webp') && s.prose === lineText(c.end), JSON.stringify(s));
    check(k + '：終了画面では直前の立ち絵・一枚絵を重ねない', !s.cg && s.ports === 0, JSON.stringify(s));
    check(k + '：終了画面の本文枠は通常と同じ位置・大きさで、締め文が収まる', s.frame === frameLast && fits(await layout(page)), s.frame + ' / ' + frameLast);
    check(k + '：終了画面では AUTO・既読SKIP を押せない表示にする', s.autoDisabled && s.skipDisabled && !s.auto && !s.skip);
    await snap(page, 'ending-' + k + '-' + vpName(vp));
    check(k + '：終了画面を出した直後の連打（500ms 以内）ではタイトルへ戻らない（2回とも受け止めて止める）', s.screen === 'play' && s.line === c.end && blockedTaps === 2, 'blocked=' + blockedTaps + ' ' + JSON.stringify({ screen: s.screen, line: s.line }));
    await page.waitForTimeout(650);
    await page.click('.kit-dialogue');
    await page.waitForFunction(() => KIT.s.screen === 'title', null, { timeout: 5000 }).catch(() => {});
    s = await endState(page);
    // 登場人物紹介は E5 の終了画面を読んだときだけ解放し、その場（再読み込みなし）でタイトルに出す（E1〜E4 では隠したまま。keys は E5 が最後）
    const prof = k === 'e5';
    check(k + '：改めて送るとタイトルへ戻り、終了画面の画像と状態を残さない（タイトルのメニューは通常のまま。登場人物紹介は' + (k === 'e5' ? '解放される' : '未解放のまま') + '）', s.screen === 'title' && !s.ending && s.bg === '' && !s.autoDisabled
      && await page.evaluate((prof) => [...document.querySelectorAll('.kit-title .kit-btn')].filter((b) => b.getClientRects().length > 0).map((b) => b.textContent).join(',') === 'はじめから,つづきから,章から始める,セーブ・読込,CG鑑賞,' + (prof ? '登場人物紹介,' : '') + '設定'
        && document.querySelector('.game-profiles-open').hidden === !prof && GAME_PROFILES.isUnlocked() === prof, prof), JSON.stringify(s));
  }
  if (!full) { await ctx.close(); return; }

  // AUTO：本編の最後の文章で AUTO を入れると終了画面まで進み、そこで止まる（自動でタイトルへ戻らない）
  await startNear(page, 'e2');
  while ((await endState(page)).line !== 'c31k-008') await advance(page);
  await clickText(page, 'AUTO');
  await page.waitForFunction(() => KIT.s.lineId === 'c31k-009', null, { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(4000);
  let s = await endState(page);
  check('AUTO：終了画面に着くと AUTO を止め、待ってもタイトルへ戻らない', s.screen === 'play' && s.line === 'c31k-009' && !s.auto, JSON.stringify(s));
  await page.evaluate(() => KIT.toggleAuto());
  await page.waitForTimeout(2500);
  s = await endState(page);
  check('AUTO：終了画面で AUTO を入れ直そうとしても入らず、戻らない', s.screen === 'play' && !s.auto && s.autoDisabled, JSON.stringify(s));

  // 既読SKIP：既読の終盤を既読SKIP で送ると、終了画面（既読）で止まる
  await startNear(page, 'e1');
  await markRead(page, 'c29k-001', 'c29k-005');
  await page.evaluate(() => KIT.goLine('c29k-001', { jump: true, instant: true })); // 既読にした状態で表示し直す
  await clickText(page, '既読SKIP');
  await page.waitForFunction(() => KIT.s.lineId === 'c29k-005', null, { timeout: 8000 }).catch(() => {});
  // 既読SKIP は終了画面で止まるので、締め文は通常の速さで表示する（全文が出てから、さらに待っても戻らない）
  await waitFull(page, lineText('c29k-005')).catch(() => {});
  await page.waitForTimeout(2000);
  s = await endState(page);
  check('既読SKIP：既読の終了画面に着くと既読SKIP を止め（締め文は通常の表示）、待ってもタイトルへ戻らない', s.screen === 'play' && s.line === 'c29k-005' && !s.skip && s.prose === lineText('c29k-005'), JSON.stringify(s));
  await page.evaluate(() => KIT.toggleSkip());
  await page.waitForTimeout(1000);
  check('既読SKIP：終了画面で入れ直そうとしても入らない', (await endState(page)).screen === 'play' && !(await endState(page)).skip);

  // 次の選択肢まで：既読の終盤で押すと、作品の最後の行（終了画面）で止まり、タイトルへ戻らない
  await startNear(page, 'e1');
  await markRead(page, 'c29k-001', 'c29k-005');
  await page.evaluate(() => KIT.goLine('c29k-001', { jump: true, instant: true }));
  await reveal(page, '次の選択肢まで（既読の文章だけを進めます）');
  await page.click('.game-next-choice');
  await page.waitForTimeout(1500);
  s = await endState(page);
  check('次の選択肢まで：既読の終盤から押すと終了画面で止まり、タイトルへ戻らない（終了画面では押せない）', s.screen === 'play' && s.line === 'c29k-005' && await page.evaluate(() => KIT.ui.nextChoiceBtn.disabled), JSON.stringify(s));

  // キーボード：Enter で終了画面へ進み、押しっぱなしの繰り返しでは戻らない。改めて押すと戻る
  await startNear(page, 'e3');
  while ((await endState(page)).line !== 'c32m-006') await advance(page);
  await page.evaluate(() => document.activeElement && document.activeElement.blur && document.activeElement.blur());
  await page.keyboard.down('Enter');
  for (let i = 0; i < 8; i++) { await page.keyboard.down('Enter'); await page.waitForTimeout(80); } // 繰り返し（repeat）
  await page.keyboard.up('Enter');
  s = await endState(page);
  check('キーボード：Enter で終了画面へ進み、押しっぱなしの繰り返しではタイトルへ戻らない', s.screen === 'play' && s.line === 'c32m-007', JSON.stringify(s));
  await page.waitForTimeout(600);
  await page.keyboard.press('Space');
  await page.waitForFunction(() => KIT.s.screen === 'title', null, { timeout: 5000 }).catch(() => {});
  check('キーボード：改めて Space を押すとタイトルへ戻る', (await endState(page)).screen === 'title');

  // 文字の表示中：最初の送りで全文を出すだけ。続けて押してもすぐには戻らず、間を置いて押すと戻る
  await startNear(page, 'e4');
  while ((await endState(page)).line !== 'c33l-009') await advance(page);
  await page.evaluate(() => { KIT.s.speed = 38; });
  await page.click('.kit-dialogue');
  const typing = await page.evaluate(() => ({ line: KIT.s.lineId, typing: !!KIT.s.typing }));
  await page.waitForTimeout(700); // 終了画面を出してからの 500ms は過ぎる（文字はまだ表示中）
  await page.click('.kit-dialogue');
  s = await endState(page);
  check('文字の表示中：終了画面で送ると全文を出すだけで、次へは進まない', typing.line === 'c33l-010' && typing.typing && s.screen === 'play' && s.prose === lineText('c33l-010'), JSON.stringify([typing, s]));
  await page.click('.kit-dialogue');
  check('文字の表示中：全文を出した送りに続く連打では戻らない', (await endState(page)).screen === 'play');
  await page.waitForTimeout(650);
  await page.click('.kit-dialogue');
  await page.waitForFunction(() => KIT.s.screen === 'title', null, { timeout: 5000 }).catch(() => {});
  check('文字の表示中：間を置いて送るとタイトルへ戻る', (await endState(page)).screen === 'title');

  // 保存（本編の最後の文章の位置）から再開すると、送りで終了画面・タイトルへ進む。旧い版の保存も同じ
  for (const [label, version, at, flags, end] of [
    ['現在の版の保存（E1 の最後の文章）', null, 'c29k-004', {}, 'c29k-005'],
    ['旧い版 2026.12-4 の保存（E4 の最後の文章）', '2026.12-4', 'c33l-009', { ryuseiPrep: true, konanPrep: true, aotakePrep: true }, 'c33l-010'],
    ['現在の版の保存（E5 の幕切れ）', null, 'c36-021', { ryuseiPrep: true, konanPrep: true, aotakePrep: true, teireiPrep: true, hiranoFieldWork: true }, 'c36-022'],
  ]) {
    await resumeAt(page, at, flags, version);
    s = await endState(page);
    const ok1 = s.line === at && s.screen === 'play';
    await advance(page);
    s = await endState(page);
    check('保存から再開：' + label + 'から再開し、送りで終了画面（' + end + '）へ進む', ok1 && s.line === end && s.ending && !s.cg && s.ports === 0, JSON.stringify(s));
    await advance(page);
    await page.waitForFunction(() => KIT.s.screen === 'title', null, { timeout: 5000 }).catch(() => {});
    check('保存から再開：' + label + '：終了画面から送るとタイトルへ戻り、自動セーブの位置は消える（手動セーブ・既読は残る）',
      (await endState(page)).screen === 'title' && await page.evaluate((k) => { const r = JSON.parse(localStorage.getItem(k)); return r.auto === null && !!r.slots[0] && r.seen.length > 0; }, SAVE_KEY));
  }
  await ctx.close();
}

const vpName = (vp) => vp.width + 'x' + vp.height;
const perVp = (name, vps, run) => vps.map((vp) => [name + ' ' + vpName(vp), () => run(vp)]);
// 経過時間の上限や速さを比べる項目は、ほかの項目と同時に動かすと CPU の取り合いで結果が変わりうるので、ほかの項目を止めて単独で実行する。
//   skipTimerFlow：既読SKIP の送る速さを比べる　revealFlow：AUTO で約1秒（0.8〜1.6秒）で本文枠を戻す
//   doubleTapGuard・uiTouchFlow：40〜60ms 間隔の連続タップをちょうどの回数として数える
// 「止めたあと待っても進まない」ことを確かめる待機（AUTO・既読SKIP の停止など）は、時間の長さを変えずに、同時実行の中でそのまま行う
const SOLO = /^(skipTimerFlow|revealFlow|doubleTapGuard|uiTouchFlow)\b/;
// PLAY_ONLY=名前,名前（項目名の前方一致。--list で一覧）で、部分実行する。指定が何にも当たらなければ失敗にする
function selectTasks(tasks) {
  const only = (process.env.PLAY_ONLY || '').split(',').map((x) => x.trim()).filter(Boolean);
  if (!only.length) return tasks;
  const picked = tasks.filter(([n]) => only.some((o) => n === o || n.startsWith(o + ' ') || n.startsWith(o + '#')));
  const unknown = only.filter((o) => !tasks.some(([n]) => n === o || n.startsWith(o + ' ') || n.startsWith(o + '#')));
  check('PLAY_ONLY の指定がすべて画面試験の項目に当たる', unknown.length === 0, unknown.join(','));
  console.log('部分実行：' + picked.length + ' / ' + tasks.length + ' 項目（' + only.join(',') + '）');
  return picked;
}
// PLAY_JOBS（既定は CPU 数、最大4）の数だけ項目を同時に動かす。各項目は自分のブラウザ文脈（保存・画面の大きさ）を持ち、互いに状態を共有しない。
// 単独実行の項目は、ほかの項目がない状態で先に順に動かす。出力は項目ごとにためて、一覧の順に表示する
async function runTasks(tasks) {
  const jobs = Math.max(1, Number(process.env.PLAY_JOBS) || Math.min(4, require('os').cpus().length));
  const timing = [];
  const outputs = new Array(tasks.length);
  let printed = 0;
  const flush = () => { while (printed < tasks.length && outputs[printed]) { const o = outputs[printed]; for (const l of o.lines) console.log(l); console.log('  [' + (printed + 1) + '/' + tasks.length + '] ' + tasks[printed][0] + '  ' + (o.ms / 1000).toFixed(1) + '秒'); printed += 1; } };
  const runOne = async (i) => {
    const t = Date.now();
    let pages = [];
    const r = await captured(async () => { pages = current().pages; await tasks[i][1](); });
    if (r.error) {
      // 例外で止まった項目も失敗として数え、残った画面を閉じる（ほかの項目は続ける）
      const c = await captured(async () => check('項目「' + tasks[i][0] + '」が例外なく最後まで動く', false, String(r.error && r.error.stack || r.error).split('\n').slice(0, 3).join(' | ')));
      r.lines.push(...c.lines);
      await Promise.all(pages.map((p) => p.context().close().catch(() => {})));
    }
    outputs[i] = { lines: r.lines, ms: Date.now() - t };
    timing.push([tasks[i][0], outputs[i].ms]);
    flush();
  };
  const solo = tasks.map((t, i) => i).filter((i) => SOLO.test(tasks[i][0]));
  const rest = tasks.map((t, i) => i).filter((i) => !SOLO.test(tasks[i][0]));
  console.log('画面試験：' + tasks.length + ' 項目（単独 ' + solo.length + '・同時 ' + rest.length + '、同時実行数 ' + jobs + '）');
  for (const i of solo) await runOne(i);
  // 長い項目から先に割り当てる（前回の所要時間は持たないので、一覧の順のまま。重い項目は一覧の後ろに多い）
  const queue = rest.slice().reverse();
  await Promise.all(Array.from({ length: Math.min(jobs, queue.length) }, async () => { while (queue.length) await runOne(queue.shift()); }));
  flush();
  return timing;
}

// 必要な素材（背景・立ち絵）が、ゲームの中でその行を表示したときに 200 で読み込まれる（部分実行でも単独で成立する）
// 登場人物紹介の切り替え（game-profiles.js、docs/04-system.md「2.13」）：次の人物の画像が届くまでは、表示中の立ち絵・枠・名前・紹介文・現在位置を保ち、
// 届いたら同じ描画更新で切り替える。立ち絵の応答を遅らせて、初回の「次へ」・前へ・連打・読み込み中に閉じる・読み込みの失敗を見る。
// 読み込みの失敗をわざと起こすので、ページは openGame を使わずに開く（意図した失敗を「実行中のエラー」に数えない。ページの例外はここで確かめる）。
async function profilesSwitchFlow(browser, viewport) {
  const size = viewport.width + '×' + viewport.height;
  const touch = viewport !== DESKTOP;
  section('登場人物紹介の切り替え（' + size + (touch ? '、タッチ' : '') + '、立ち絵の応答を600ms遅らせる）');
  const DELAY = 600;
  const ctx = await browser.newContext(touch ? { viewport, isMobile: true, hasTouch: true } : { viewport });
  const page = await ctx.newPage();
  if (current()) current().pages.push(page);
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  let block = null; // ファイル名にこれを含む立ち絵は読み込みを失敗させる
  await page.route(/\/assets\/portraits\/.*\.webp$/, async (route) => { await new Promise((r) => setTimeout(r, DELAY)); if (block && route.request().url().includes(block)) return route.abort().catch(() => {}); return route.continue().catch(() => {}); });
  await page.goto(BASE + 'index.html');
  await page.waitForFunction(() => window.KIT && KIT.s && window.GAME_PROFILES);
  await page.evaluate(() => { const id = GAME_PROFILES.e5Line; KIT.s.seen.add(id + '#' + KitValidate.hashLine(KIT.byId.get(id).line)); KIT.showTitle(); });
  // 毎フレーム、表示中の名前・紹介文・現在位置と、立ち絵（ファイルの持ち主・読み込み済みか・位置と大きさ）を記録する
  await page.evaluate(() => {
    const own = {}; KIT_GAME.profiles.forEach((p) => { own[KIT_GAME.assets.portraits[p.portrait.char][p.portrait.expr].split('/').pop()] = p; });
    window.__sw = [];
    (function f() {
      const d = document.querySelector('.game-profiles'); const img = d && d.querySelector('.game-profiles-img');
      if (img && d.open) {
        const r = img.getBoundingClientRect(); const s = (img.getAttribute('src') || '').split('/').pop(); const o = own[s];
        window.__sw.push({ t: Math.round(performance.now()), name: d.querySelector('.game-profiles-name').textContent, text: d.querySelector('.game-profiles-text p').textContent, pos: d.querySelector('.game-profiles-pos').textContent,
          src: s, owner: o ? o.name : '', ownerText: o ? o.text : '', ready: img.complete && img.naturalWidth > 0, box: [r.width, r.height, r.left, r.top].map((x) => x.toFixed(1)).join(',') });
      }
      requestAnimationFrame(f);
    })();
  });
  const press = async (name) => { const b = page.getByRole('button', { name, exact: true }); return touch ? b.tap() : b.click(); };
  const settle = () => page.waitForFunction(() => !GAME_PROFILES.pending, null, { timeout: 10000 }).catch(() => {});
  const mark = () => page.evaluate(() => window.__sw.length);
  const since = (n) => page.evaluate((n) => window.__sw.slice(n), n);
  // 立ち絵が出ているフレームで、立ち絵の人物と名前・紹介文が違う、または読み込み前の画像が出ているもの
  const mismatch = (log) => log.filter((e) => e.src && (e.owner !== e.name || e.ownerText !== e.text || !e.ready));
  const shapes = (log) => log.reduce((a, e) => { const k = e.name + ' ' + e.pos + ' ' + e.box; if (a[a.length - 1] !== k) a.push(k); return a; }, []);

  await press('登場人物紹介');
  const o = await page.evaluate(() => ({ open: document.querySelector('.game-profiles').open, name: document.querySelector('.game-profiles-name').textContent, pending: GAME_PROFILES.pending }));
  check(size + '：開くときは立ち絵の読み込みを待たず、すぐに 1 / 9 の名前が出る', o.open && o.name === '平野知樹' && o.pending, JSON.stringify(o));
  await settle(); await page.waitForTimeout(100);
  // 初回の「次へ」：隣（神条美空）の先読みが終わる前に押す
  let n0 = await mark();
  await press('次へ');
  await settle(); await page.waitForTimeout(150);
  let log = await since(n0);
  let sh = shapes(log);
  const held = log.filter((e) => e.name === '平野知樹');
  check(size + '：初回の「次へ」で、美空の立ち絵が届くまで平野の立ち絵・位置と大きさ・名前・紹介文・1 / 9 が変わらず、届いたら一度に 2 / 9 の美空へ切り替わる',
    mismatch(log).length === 0 && sh.length === 2 && /^平野知樹 1 \/ 9 /.test(sh[0]) && /^神条美空 2 \/ 9 /.test(sh[1]) && held.length > 5, JSON.stringify({ sh, bad: mismatch(log).slice(0, 2), held: held.length }));
  // 前へ（表示済み）：すぐ戻り、平野の位置と大きさは初めと同じ
  n0 = await mark(); await press('前へ'); await settle(); await page.waitForTimeout(100);
  log = await since(n0);
  check(size + '：「前へ」で平野へ戻り、位置と大きさは初めの表示と同じ（人物ごとの体格差を保つ）', mismatch(log).length === 0 && shapes(log).slice(-1)[0] === sh[0], JSON.stringify({ end: shapes(log).slice(-1), first: sh[0] }));
  // 連打：「次へ」3回で 4 / 9 に止まる。直後（隣の先読みが終わる前）に「次へ」「前へ」と押すと 4 / 9 のまま。遅れて届く画像で上書きされない
  n0 = await mark();
  for (let i = 0; i < 3; i++) await press('次へ');
  await settle();
  const nb = await mark();
  await press('次へ'); await press('前へ');
  await page.waitForTimeout(DELAY + 300);
  log = await since(n0);
  const logB = await since(nb);
  const last = log[log.length - 1];
  check(size + '：「次へ」の連打で 4 / 9 に止まり、途中の人物や遅れて届いた画像で表示が上書きされない', last.pos === '4 / 9' && last.owner === last.name && mismatch(log).length === 0, JSON.stringify({ last: last.name + ' ' + last.pos, bad: mismatch(log).slice(0, 2) }));
  check(size + '：読み込み中に「次へ」→「前へ」と押すと、4 / 9 の表示のまま変わらない', logB.length > 5 && logB.every((e) => e.pos === '4 / 9' && e.owner === e.name), JSON.stringify(shapes(logB)));
  // 読み込み中に閉じて開き直す：1 / 9 の平野で、閉じる前の要求の画像が届いても上書きされない
  await press('次へ'); await settle();
  n0 = await mark();
  await press('次へ'); await press('タイトルへ戻る'); await press('登場人物紹介');
  await settle(); await page.waitForTimeout(DELAY + 300);
  log = await since(n0);
  const re = log[log.length - 1];
  check(size + '：読み込み中に閉じて開き直すと 1 / 9 の平野になり、閉じる前に求めた画像が届いても上書きされない', re.pos === '1 / 9' && re.name === '平野知樹' && re.owner === '平野知樹' && mismatch(log).length === 0, JSON.stringify({ re: re.name + ' ' + re.pos, bad: mismatch(log).slice(0, 2) }));
  // 読み込みの失敗：表示を保ち、前後のボタンが押せる。もう一度押すと読み直す
  for (let i = 0; i < 7; i++) { await press('次へ'); await settle(); }
  block = 'gen-casual';
  const f0 = await page.evaluate(() => GAME_PROFILES.failed);
  n0 = await mark(); await press('次へ'); await settle(); await page.waitForTimeout(100);
  log = await since(n0);
  const st = await page.evaluate(() => { const d = document.querySelector('.game-profiles'); return { pos: d.querySelector('.game-profiles-pos').textContent, next: d.querySelector('.game-profiles-next').disabled, prev: d.querySelector('.game-profiles-prev').disabled, failed: GAME_PROFILES.failed, target: GAME_PROFILES.target, index: GAME_PROFILES.index }; });
  check(size + '：9 / 9 の立ち絵の読み込みに失敗すると、8 / 9 の表示を保ち、「前へ」「次へ」が押せる', st.pos === '8 / 9' && !st.next && !st.prev && st.failed === f0 + 1 && st.target === st.index && log.every((e) => e.pos === '8 / 9' && e.owner === e.name), JSON.stringify(st));
  block = null;
  await press('次へ'); await settle(); await page.waitForTimeout(100);
  const st2 = await page.evaluate(() => { const d = document.querySelector('.game-profiles'); return { pos: d.querySelector('.game-profiles-pos').textContent, name: d.querySelector('.game-profiles-name').textContent, src: d.querySelector('.game-profiles-img').getAttribute('src') }; });
  check(size + '：失敗のあと「次へ」を押し直すと読み直して 9 / 9 の神条厳になる', st2.pos === '9 / 9' && st2.name === '神条厳' && /gen-casual/.test(st2.src), JSON.stringify(st2));
  check(size + '：切り替えの間にページの例外が出ない', errs.length === 0, errs.join(' | '));
  await ctx.close();
}

async function assetLoadFlow(browser) {
  section('必要な素材の読み込み');
  const V = require(path.join(ROOT, 'kit', 'releases', '0.1.0', 'validate.js'));
  const ids = Object.values(G.scenes).flatMap((sc) => sc.lines.map((l) => l.id));
  const BGS = ['hosho-field-fence-morning', 'hosho-field-afternoon', 'hosho-field-bench', 'regional-stadium-dugout-sunset',
    'bus-interior-sunset', 'koshien-dugout', 'koshien-field', 'lodging-dining-hallway', 'lodging-dining-hall',
    'lodging-dining-hall-night', 'ryusei-clubroom-night', 'hosho-classroom', 'hosho-vending-area', 'hosho-school-exterior', 'hosho-school-corridor', 'oyama-home-exterior-night', 'hospital-waiting-room', 'hosho-gate-bus-morning', 'school-station-road-evening', 'hirano-room', 'hospital-corridor'];
  const PORTRAITS = [['oyama', 'school-winter-normal', 'assets/portraits/oyama-school-winter-normal.webp'], ['misora', 'game-uniform-normal', 'assets/portraits/misora-game-uniform-normal.webp']];
  const at = [];
  for (const k of BGS) { const id = ids.find((x) => V.stateAt(G, x).bg === k); at.push([id, BASE + G.assets.backgrounds[k], k]); }
  for (const [c, e, file] of PORTRAITS) { const id = ids.find((x) => { const p = V.stateAt(G, x).portraits; return [p.left, p.right].some((q) => q && q.char === c && q.expr === e); }); at.push([id, BASE + file, c + '/' + e]); }
  const ctx = await browser.newContext({ viewport: DESKTOP });
  const page = await openGame(ctx, { speedZero: true });
  const ok = new Set();
  page.on('response', (r) => { if (r.status() === 200) ok.add(r.url()); });
  await page.reload(); await page.waitForFunction(() => window.KIT && window.KIT.s);
  const core = [BASE + 'index.html', BASE + 'game.js', BASE + 'kit/releases/0.1.0/kit.css'];
  check('起動に必要なファイル（index.html・game.js・kit.css）が 200 で読み込まれる', core.every((u) => ok.has(u)), core.filter((u) => !ok.has(u)).join(' '));
  await clickText(page, 'はじめから');
  const bad = [];
  for (const [id, url, what] of at) {
    if (!id) { bad.push(what + '（使う行がない）'); continue; }
    await page.evaluate((id) => KIT.goLine(id, { jump: true, instant: true }), id);
    await settled(page);
    await page.waitForFunction((u) => performance.getEntriesByType('resource').some((e) => e.name === u), url, { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(0);
    if (!ok.has(url)) bad.push(what + ' @' + id);
  }
  check('必要な素材（背景 ' + BGS.length + '枚・立ち絵 ' + PORTRAITS.length + '枚）が、その行を表示したときに 200 で読み込まれる', bad.length === 0, bad.join(' '));
  await ctx.close();
}

async function main() {
  // 試験の処理の外で起きた例外（ブラウザの応答の処理など）でプロセスを落とさず、失敗として数える（ほかの項目の結果も残す）
  process.on('unhandledRejection', (e) => check('処理されなかった例外がない', false, String(e && e.stack || e).split('\n').slice(0, 3).join(' | ')));
  // 公開先と同じ配信物を作り、それだけを /adv02/ の下で配信する（リポジトリの試験・資料・開発用ファイルは配信しない）
  const siteTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'adv02-play-site-'));
  const SITE = path.join(siteTmp, 'site');
  buildSite(SITE);
  process.on('exit', () => fs.rmSync(siteTmp, { recursive: true, force: true }));
  const server = await serve(SITE, 0, PREFIX);
  const origin = 'http://127.0.0.1:' + server.address().port;
  BASE = origin + PREFIX + '/';
  let browser;
  try { browser = PROFILE.instrument(await launch()); } catch (e) { server.close(); throw e; } // 起動できなければサーバーを閉じて終わる（待ち続けない）
  try {
    await mountCheck(origin);
    // 画面試験の一覧。順に実行する（各項目は独自のブラウザ文脈を開いて閉じる）。TEST_PROFILE=1 で項目ごとの所要時間を出す
    const TASKS = [
      ['playthrough-1280x720', async () => {
        const desk = await browser.newContext({ viewport: DESKTOP });
        const deskPage = await playthrough(desk, 'デスクトップ 1280×720', DESKTOP, true);
        await skipIntoPractice(deskPage);
        await desk.close();
      }],
      ['playthrough-844x390', async () => {
        const land = await browser.newContext({ viewport: LANDSCAPE });
        await playthrough(land, '横向き 844×390', LANDSCAPE, true);
        await land.close();
      }],
      ['clickAndKey', async () => { await clickAndKey(browser, BASE); }],
      ['autoStartStop', async () => { await autoStartStop(browser); }],
      ['skipUnreadAndRead', async () => { await skipUnreadAndRead(browser); }],
      ['resumeAndManualSave', async () => { await resumeAndManualSave(browser); }],
      ['separation', async () => { await separation(browser); }],
      ['portraitGuide', async () => { await portraitGuide(browser); }],
      ['smallLandscape', async () => { await smallLandscape(browser); }],
      ['legibility', async () => { await legibility(browser); }],
      ['portraitsInPlay', async () => { await portraitsInPlay(browser, SMALL_LANDSCAPE, '667×375'); }],
      ['portraitsInPlay', async () => { await portraitsInPlay(browser, DESKTOP, '1280×720'); }],
      ['portraitsLater', async () => {
        for (const pick of [0, 1]) {
        await portraitsLater(browser, SMALL_LANDSCAPE, '667×375', pick);
        await portraitsLater(browser, DESKTOP, '1280×720', pick);
        }
      }],
      ['backgroundsInPlay', async () => { await backgroundsInPlay(browser, SMALL_LANDSCAPE, '667×375', 0); }],
      ['backgroundsInPlay', async () => { await backgroundsInPlay(browser, DESKTOP, '1280×720', 1); }],
      ['lodgingInPlay+batch3InPlay', async () => {
        for (const pick of [0, 1]) {
        await lodgingInPlay(browser, SMALL_LANDSCAPE, '667×375', pick);
        await lodgingInPlay(browser, DESKTOP, '1280×720', pick);
        await batch3InPlay(browser, SMALL_LANDSCAPE, '667×375', pick);
        await batch3InPlay(browser, DESKTOP, '1280×720', pick);
        }
      }],
      ['batch4InPlay', async () => { await batch4InPlay(browser, SMALL_LANDSCAPE, '667×375'); }],
      ['batch4InPlay', async () => { await batch4InPlay(browser, DESKTOP, '1280×720'); }],
      ['rookiesHomeGround', async () => { await rookiesHomeGround(browser, SMALL_LANDSCAPE, '667×375', 0); }],
      ['rookiesHomeGround', async () => { await rookiesHomeGround(browser, DESKTOP, '1280×720', 1); }],
      ['expressionsInPlay', async () => { await expressionsInPlay(browser, SMALL_LANDSCAPE, '667×375'); }],
      ['expressionsInPlay', async () => { await expressionsInPlay(browser, DESKTOP, '1280×720'); }],
      ...perVp('portraitAuditInPlay', [SMALL_LANDSCAPE, LANDSCAPE, WIDE_LANDSCAPE, DESKTOP], (vp) => portraitAuditInPlay(browser, vp)),
      ...perVp('removedCgFlow', [SMALL_LANDSCAPE, LANDSCAPE, WIDE_LANDSCAPE, DESKTOP], (vp) => removedCgFlow(browser, vp)),
      ...perVp('placementFlowInPlay', [SMALL_LANDSCAPE, DESKTOP], (vp) => placementFlowInPlay(browser, vp)),
      ...perVp('sasakiDaydreamFlow', [SMALL_LANDSCAPE, LANDSCAPE, WIDE_LANDSCAPE, DESKTOP], (vp) => sasakiDaydreamFlow(browser, vp)),
      ...perVp('revealFlow', [SMALL_LANDSCAPE, LANDSCAPE, WIDE_LANDSCAPE, DESKTOP], (vp) => revealFlow(browser, vp)),
      ['revealLoadFailure', async () => { await revealLoadFailure(browser); }],
      ...perVp('revealUiFlow', [DESKTOP, LANDSCAPE, LOW_VIEWPORTS[0], LOW_VIEWPORTS[3]], (vp) => revealUiFlow(browser, vp, vp !== LOW_VIEWPORTS[3])),
      ...perVp('sasakiMorningFlow', [DESKTOP, SMALL_LANDSCAPE, LANDSCAPE, WIDE_LANDSCAPE, ...LOW_VIEWPORTS], (vp) => sasakiMorningFlow(browser, vp, vp === DESKTOP || vp === LOW_VIEWPORTS[0])),
      ...perVp('batch10Flow', [DESKTOP, SMALL_LANDSCAPE, LANDSCAPE, WIDE_LANDSCAPE, ...LOW_VIEWPORTS], (vp) => batch10Flow(browser, vp, vp === DESKTOP || vp === LOW_VIEWPORTS[0])),
      ...perVp('misoraSecretFlow', [DESKTOP, SMALL_LANDSCAPE, LANDSCAPE, WIDE_LANDSCAPE, ...LOW_VIEWPORTS], (vp) => misoraSecretFlow(browser, vp, vp === DESKTOP || vp === LOW_VIEWPORTS[0])),
      ...perVp('pressInterviewFlow', [DESKTOP, SMALL_LANDSCAPE, LANDSCAPE, WIDE_LANDSCAPE, ...LOW_VIEWPORTS], (vp) => pressInterviewFlow(browser, vp, vp === DESKTOP || vp === LOW_VIEWPORTS[0])),
      ...perVp('addressFlow', [DESKTOP, SMALL_LANDSCAPE, LANDSCAPE, WIDE_LANDSCAPE, ...LOW_VIEWPORTS], (vp) => addressFlow(browser, vp, vp === DESKTOP || vp === LOW_VIEWPORTS[0])),
      ...perVp('mayScrimmageFlow', [DESKTOP, SMALL_LANDSCAPE, LANDSCAPE, WIDE_LANDSCAPE, ...LOW_VIEWPORTS], (vp) => mayScrimmageFlow(browser, vp, vp === DESKTOP || vp === LOW_VIEWPORTS[0])),
      ...perVp('doubleTapGuard', [SMALL_LANDSCAPE, LANDSCAPE, WIDE_LANDSCAPE], (vp) => doubleTapGuard(browser, vp)),
      ...perVp('hiyoriOutfitFlow', [SMALL_LANDSCAPE, LANDSCAPE, WIDE_LANDSCAPE, DESKTOP], (vp) => hiyoriOutfitFlow(browser, vp)),
      ...perVp('uiStateFlow', [SMALL_LANDSCAPE, LANDSCAPE, WIDE_LANDSCAPE, DESKTOP], (vp) => uiStateFlow(browser, vp)),
      ['uiTouchFlow', async () => { await uiTouchFlow(browser); }],
      ...perVp('skipTimerFlow', [SMALL_LANDSCAPE, LANDSCAPE, WIDE_LANDSCAPE, DESKTOP], (vp) => skipTimerFlow(browser, vp, 'マウス')),
      ['skipTimerFlow', async () => { await skipTimerFlow(browser, LANDSCAPE, 'タッチ'); }],
      ['skipTimerFlow', async () => { await skipTimerFlow(browser, DESKTOP, 'キーボード'); }],
      ...perVp('oyamaScaleCheck', [SMALL_LANDSCAPE, LANDSCAPE, WIDE_LANDSCAPE, DESKTOP], (vp) => oyamaScaleCheck(browser, vp)),
      ...perVp('batch07Flow', [SMALL_LANDSCAPE, LANDSCAPE, WIDE_LANDSCAPE, DESKTOP], (vp) => batch07Flow(browser, vp)),
      ...perVp('flashbackFlow', [SMALL_LANDSCAPE, LANDSCAPE, WIDE_LANDSCAPE, DESKTOP], (vp) => flashbackFlow(browser, vp, vp === SMALL_LANDSCAPE || vp === DESKTOP)),
      ...perVp('sceneGuideFlow', [SMALL_LANDSCAPE, LANDSCAPE, WIDE_LANDSCAPE, DESKTOP], (vp) => sceneGuideFlow(browser, vp, vp === SMALL_LANDSCAPE || vp === DESKTOP)),
      ...perVp('renameSaitoFlow', [SMALL_LANDSCAPE, LANDSCAPE, WIDE_LANDSCAPE, DESKTOP], (vp) => renameSaitoFlow(browser, vp)),
      ...perVp('hiranoPlayerFlow', [SMALL_LANDSCAPE, LANDSCAPE, WIDE_LANDSCAPE, DESKTOP], (vp) => hiranoPlayerFlow(browser, vp, vp === SMALL_LANDSCAPE || vp === DESKTOP)),
      ...LOW_VIEWPORTS.map((vp, i) => ['lowViewportFlow ' + vpName(vp), () => lowViewportFlow(browser, vp, i < 2)]),
      ...perVp('proofreadFlow', [DESKTOP, SMALL_LANDSCAPE, LANDSCAPE, WIDE_LANDSCAPE, ...LOW_VIEWPORTS], (vp) => proofreadFlow(browser, vp, vp === DESKTOP || vp === LOW_VIEWPORTS[0])),
      ...perVp('bareJokeRemovedFlow', [LOW_VIEWPORTS[0], DESKTOP], (vp) => bareJokeRemovedFlow(browser, vp)),
      ...perVp('batch08Flow', [DESKTOP, LANDSCAPE, LOW_VIEWPORTS[0], LOW_VIEWPORTS[3]], (vp) => batch08Flow(browser, vp)),
      ...perVp('oyamaRetortFlow', [DESKTOP, LOW_VIEWPORTS[0], LOW_VIEWPORTS[3]], (vp) => oyamaRetortFlow(browser, vp)),
      ...perVp('batch09Flow', [DESKTOP, SMALL_LANDSCAPE, LANDSCAPE, WIDE_LANDSCAPE, ...LOW_VIEWPORTS], (vp) => batch09Flow(browser, vp, vp === DESKTOP || vp === LOW_VIEWPORTS[0])),
      ...perVp('nextChoiceFlow', [SMALL_LANDSCAPE, LANDSCAPE, WIDE_LANDSCAPE, DESKTOP], (vp) => nextChoiceFlow(browser, vp, vp === SMALL_LANDSCAPE || vp === DESKTOP)),
      ['nextChoiceRoutes', async () => { await nextChoiceRoutes(browser, LANDSCAPE); }],
      ...perVp('batch03InPlay', [SMALL_LANDSCAPE, LANDSCAPE, WIDE_LANDSCAPE, DESKTOP], (vp) => batch03InPlay(browser, vp)),
      ['expressionsInPlay', async () => { await expressionsInPlay(browser, LANDSCAPE, '844×390'); }],
      ['expressionsInPlay', async () => { await expressionsInPlay(browser, WIDE_LANDSCAPE, '956×440'); }],
      ['cgBatch02InPlay', async () => { await cgBatch02InPlay(browser, SMALL_LANDSCAPE, '667×375', 0); }],
      ['cgBatch02InPlay', async () => { await cgBatch02InPlay(browser, DESKTOP, '1280×720', 1); }],
      ['cgBatch02InPlay', async () => { await cgBatch02InPlay(browser, SMALL_LANDSCAPE, '667×375', 1); }],
      ['cgBatch02InPlay', async () => { await cgBatch02InPlay(browser, DESKTOP, '1280×720', 0); }],
      ['cgBatch02InPlay', async () => { await cgBatch02InPlay(browser, WIDE_LANDSCAPE, '956×440', 0); }],
      ['cgBatch02InPlay', async () => { await cgBatch02InPlay(browser, WIDE_LANDSCAPE, '956×440', 1); }],
      ['expressionsBatch01', async () => { await expressionsBatch01(browser, SMALL_LANDSCAPE); }],
      ['expressionsBatch01', async () => { await expressionsBatch01(browser, DESKTOP); }],
      ...perVp('frameAndChoices', [SMALL_LANDSCAPE, WIDE_LANDSCAPE, DESKTOP], (vp) => frameAndChoices(browser, vp)),
      ...perVp('splitLinesInPlay', [SMALL_LANDSCAPE, WIDE_LANDSCAPE, DESKTOP], (vp) => splitLinesInPlay(browser, vp)),
      ...perVp('addedSectionsInPlay', [SMALL_LANDSCAPE, DESKTOP], (vp) => addedSectionsInPlay(browser, vp)),
      ...perVp('stageSwitching', [SMALL_LANDSCAPE, WIDE_LANDSCAPE, DESKTOP], (vp) => stageSwitching(browser, vp)),
      ['consistencyRoutes', async () => { await consistencyRoutes(browser, SMALL_LANDSCAPE); }],
      ['consistencyRoutes', async () => { await consistencyRoutes(browser, DESKTOP); }],
      ['practicePlaythrough', async () => { await practicePlaythrough(browser, 0); }],
      ['practicePlaythrough', async () => { await practicePlaythrough(browser, 1); }],
    ];
    TASKS.push(...perVp('endingScreenFlow', [DESKTOP, SMALL_LANDSCAPE, LANDSCAPE, WIDE_LANDSCAPE, ...LOW_VIEWPORTS], (vp) => endingScreenFlow(browser, vp, vp === DESKTOP || vp === LOW_VIEWPORTS[0])));
    TASKS.push(...perVp('chapterSelectFlow', [DESKTOP, SMALL_LANDSCAPE, LANDSCAPE, LOW_VIEWPORTS[0], LOW_VIEWPORTS[3]], (vp) => chapterSelectFlow(browser, vp, vp === DESKTOP)));
    TASKS.push(...perVp('profilesFlow', [DESKTOP, SMALL_LANDSCAPE, WIDE_LANDSCAPE, LOW_VIEWPORTS[0], LOW_VIEWPORTS[3]], (vp) => profilesFlow(browser, vp, vp === DESKTOP)));
    TASKS.push(...perVp('profilesSwitchFlow', [DESKTOP, SMALL_LANDSCAPE], (vp) => profilesSwitchFlow(browser, vp)));
    TASKS.push(['assetLoadFlow', () => assetLoadFlow(browser)]);
    // 同じ名前の項目には番号を付けて区別する（PLAY_ONLY の指定と、所要時間の表示に使う）
    const seenNames = new Map();
    for (const t of TASKS) { const k = (seenNames.get(t[0]) || 0) + 1; seenNames.set(t[0], k); if (k > 1) t[0] += ' #' + k; }
    if (process.argv.includes('--list')) { console.log(TASKS.map((t) => t[0]).join('\n')); return; }
    const picked = selectTasks(TASKS);
    const timing = await runTasks(picked);
    if (PROFILE.ON) {
      console.log('\n[計測] 画面試験の項目ごとの所要時間（秒）');
      for (const [n, ms] of [...timing].sort((a, b) => b[1] - a[1])) console.log('[計測]   ' + String(Math.round(ms / 1000)).padStart(6) + '  ' + n);
      PROFILE.report('play.js');
    }
    section('本文枠に重なる一枚絵の重要部分（記録）');
    console.log([...CG_HIDDEN].map((t) => '  - ' + t).join('\n') || '  なし');
    section('実行中のエラー');
    check('ページの例外・console error・404 がない（公開先の外への参照もない）', ERRORS.length === 0, ERRORS.slice(0, 5).join(' | '));
  } finally {
    await browser.close();
    server.close();
  }
  process.exitCode = summary() ? 1 : 0;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
