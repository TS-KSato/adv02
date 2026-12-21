# 開発と試験：環境・起動・試験・公開・固定キット

開発環境、起動方法、試験（部分試験と全体試験）、PR・マージ・公開の確認、固定キットの扱いの手順をまとめます。

- 運用の基準（いつ部分試験で足りるか、マージ前に何を必要とするか、完了報告に何を書くか）は、リポジトリ直下の [CLAUDE.md](../CLAUDE.md) の「検証の運用」が正本です。この資料は、その基準を満たすための手順と試験の構成の正本です。
- 保存・既読・操作・配置の仕様は [04-system.md](04-system.md) にあります。

## 1. リポジトリの構成

```text
index.html                 入口（/adv02/ の下で動く。相対パスのみ）
game.js                    作品データ（window.KIT_GAME）。本文・分岐・演出の指定・保存の移行の正本
game-*.js、game.css        作品側で足した動作と見た目（04-system.md の「正本と構成」）
assets/backgrounds/        背景（不透明 WebP）
assets/inserts/            挿絵（CG 鑑賞に登録しない）
assets/endings/            終了画面の画像（CG 鑑賞に登録しない）
assets/title/              タイトル画面の画像
assets/portraits/          立ち絵（透過 WebP）と素材一覧 portraits-list.csv
assets/cg/                 一枚絵
kit/releases/0.1.0/        作品が実行時に読む固定版のキット（4ファイル。変更しない）
kit/engine/                上流のエンジンの複製（キットの回帰試験が参照。固定版と同じバイト列）
kit/samples/               キットの回帰試験用のサンプル作品（作品の下敷きではない）
kit/README.md              上流のキットの説明（原文のまま）
tests/kit/                 キットの回帰試験（上流から取り込んだもの）
tests/game/                作品の試験
tests/lib/                 試験の共通部品
tools/pages/               GitHub Pages の配信物の一覧（manifest.js）・作成（build.js）・検査（verify.js）
docs/                      資料（読む順序は docs/README.md）
.github/workflows/tests.yml  CI（PR の全体試験）
.github/workflows/pages.yml  Pages の配信（PR では配信物の作成と検査だけ、main で配信）
```

- 公開されるのは、このうち `tools/pages/manifest.js` に載せたゲームの実行に必要なファイルだけです（入口・作品のコードと見た目・固定版のキット4ファイル・素材の画像）。`tests/`・`docs/`・`tools/`・`kit/engine/`・`kit/samples/`・`package.json`・ロックファイル・素材一覧の CSV などは配信しません（11節）。

## 2. 開発環境と起動

- Node.js 18 以上（CI は 22）。外部パッケージは Playwright 1.56.1（ブラウザ試験だけで使う）。
- リポジトリの直下で：

  ```sh
  npm ci
  npm run serve
  ```

  ブラウザで http://127.0.0.1:8080/adv02/ を横向きで開きます。`npm run serve`（`tests/lib/serve.js`）は、公開先と同じく、リポジトリを `/adv02/` の下に置いて配信します。ルート直下（`http://127.0.0.1:8080/`）は 404 にします（公開先の外への参照を見つけるため）。`.webp` は `image/webp` で返します。待ち受けは `127.0.0.1` だけです。配信ルートの内外は解決したパスの相対関係で判定し（名前の先頭が同じ隣のフォルダや、エンコードした `/../` で外へ出る要求は 403）、壊れた URL には 400 を返してサーバーは動き続けます（`tests/lib/serve-test.js` で確かめる）。
- 試験のブラウザ試験は、試験自身が空いているポートで静的サーバーを起動・終了します。外でサーバーを立てる必要はありません。

## 3. 試験の構成

| 群 | ファイル | 内容 | 所要時間の目安（4コア） |
|---|---|---|---|
| unit | `tests/kit/unit.js` | キット：作品データの検証・演出の状態・保存の評価（ブラウザ不要） | 1秒未満 |
| unit | `tests/lib/serve-test.js` | 試験用の静的サーバー：配信ルートの内外の判定、不正な URL への応答、待ち受けが 127.0.0.1 だけ | 1秒未満 |
| browser | `tests/kit/browser.js` | キット：サンプルの操作、作品ごとの保存の分離 | 約15秒 |
| saves | `tests/kit/saves.js` | キット：変更前の保存を、変更した作品データで読む | 約3秒 |
| game | `tests/game/data.js` | 作品データ（固定版の検証、本文とシナリオ資料の一致、分岐、保存の移行、立ち絵・背景・一枚絵の指定、場面案内、素材のファイル） | 約10秒 |
| game | `tests/game/provenance.js` | 固定キットの取り込みの記録（ハッシュ） | 1秒未満 |
| game | `tests/game/site.js` | Pages の配信物：一覧から作った配信物が検査に合格すること、素材がすべて一覧にあること、検査が欠落・開発用ファイルの混入・改変を見つけること | 1秒未満 |
| game | `tests/game/play.js` | 画面試験（実際のクリック・キー・タップで、表示・送り・保存・既読・AUTO・既読SKIP・配置を確かめる）。リポジトリ全体ではなく、Pages と同じ配信物を一時フォルダに作って `/adv02/` の下で配信する | 約14分 |

```sh
npm test                 # 全体試験：上の順に全部（node tests/run.js）
npm run test:unit        # 群ごと
npm run test:browser
npm run test:saves
npm run test:game        # data.js・provenance.js・site.js・play.js
```

`npm test` は最後に試験ファイルごとの所要時間を出し、1つでも失敗すれば終了コード 1 になります。`npm test` は上流のキットの手順（`kit/README.md`）と違い、上流の作品の試験は含みません（取り込んでいない）。

## 4. 画面試験（play.js）の項目と並行実行

- 画面試験は約200の項目（流れ×画面の大きさ）に分かれます。一覧：

  ```sh
  node tests/game/play.js --list
  ```

  同じ名前の項目は、2つ目から ` #2` のように番号が付きます。画面の大きさ別の項目は `名前 1280x720` の形です。
- 試験で使う画面の大きさ：667×375・844×390・956×440・1280×720 と、高さの小さい表示領域 874×293・750×346・812×280・667×260、縦向きの確認に 390×844。
- 各項目は自分のブラウザ文脈（保存データ・画面の大きさ）を開いて閉じます。項目同士で保存・画面・ページを共有しません。
- `PLAY_JOBS` の数だけ項目を同時に動かします（既定は CPU 数、最大4）。出力は項目ごとにためて一覧の順に表示し、各項目の最後に `[n/N] 項目名 所要秒` を出します。
- 経過時間の上限や速さを比べる項目（`skipTimerFlow`・`revealFlow`・`doubleTapGuard`・`uiTouchFlow`）は、CPU の取り合いで結果が変わらないよう、ほかの項目を止めて単独で先に実行します。
- 「止めたあと待っても進まない」ことを確かめる待機は、時間の長さを変えずに行います。AUTO の進み（1行あたり最低1.8秒、キットの固定値）も実時間で待ちます。
- 項目とは別に、最後に「実行中のエラー」（ページの例外・console error・404・公開先の外への参照）を、実行した項目の範囲で集計して確かめます。
- 項目名の一部には制作の作業単位の呼び名が残っています（`batch10Flow`・`cgBatch02InPlay` など）。項目名は試験を選ぶための名前で、仕様の説明には使いません。

## 5. 部分試験

作業中は、変更に関係する範囲だけを実行します。項目名（前方一致、カンマ区切り）を `PLAY_ONLY` に指定します。

```sh
node tests/game/data.js
PLAY_ONLY=sceneGuideFlow,assetLoadFlow node tests/game/play.js
PLAY_ONLY="lowViewportFlow 874x293" node tests/game/play.js
```

- 指定が1つでも項目に当たらなければ失敗にします。
- 実行した範囲の確認がすべて合格したときだけ合格です（既知の失敗を許す運用はしない）。
- 必要な素材（背景・立ち絵）が 200 で読み込まれることは、独立した項目 `assetLoadFlow` で確かめます（部分実行でも単独で成立する）。

### 5.1 項目の選び方

変更範囲に合う既存の項目を選びます。同じ確認を新しい項目として足し続けず、足すのは既存の項目で確かめられないことだけにします。変えた行を確かめている項目は、行IDで探せます。

```sh
grep -n "c13-017" tests/game/play.js     # 行IDを含む確認を探し、その関数を呼ぶ項目を --list で選ぶ
```

| 変更 | まず実行するもの |
|---|---|
| 文言だけ | `node tests/game/scenario-docs.js --write` のあと `node tests/game/data.js`。変えた行の表示・保存・既読を確かめる項目（行IDで探す）。行が長くなった・行を足したときは本文枠への収まり（`frameAndChoices`・`lowViewportFlow`・`smallLandscape`） |
| 立ち絵・一枚絵・背景の指定 | `data.js`、関係する表示区間を確かめる項目（行IDで探す）、`portraitAuditInPlay`、`stageSwitching`、送り・再開（`resumeAndManualSave`）。一枚絵の導入の4行なら `revealFlow`・`revealUiFlow` |
| 分岐・選択肢・フラグ | `data.js`、`consistencyRoutes`、`nextChoiceRoutes`、`practicePlaythrough`、`uiStateFlow` |
| 保存の移行（行IDの削除・フラグの定義） | `data.js`（旧い保存の例）、`resumeAndManualSave`、`removedCgFlow`・`renameSaitoFlow`（旧い保存からの再開）、`npm run test:saves` |
| 入力・タイマー（AUTO・既読SKIP・次の選択肢まで） | `clickAndKey`、`autoStartStop`、`skipUnreadAndRead`、`skipTimerFlow`、`nextChoiceFlow`・`nextChoiceRoutes`、`uiTouchFlow`、`doubleTapGuard` |
| レイアウト（本文枠・操作の行・選択肢・メニュー） | `frameAndChoices`、`lowViewportFlow`、`smallLandscape`、`legibility`、`uiStateFlow`、`portraitGuide`（縦向き）、`revealUiFlow` |
| 場面案内・回想 | `data.js`、`sceneGuideFlow`、`flashbackFlow` |
| 章から始める（`game-chapters.js`、`game.js` の `chapters`） | `data.js`（章の定義と資料の一致・選択肢との位置）、`chapterSelectFlow`（1280×720 で解放・記録・復元・再到達・旧いデータの引き継ぎ・壊れた記録・キー操作、ほかの大きさでメニューと一覧の配置・タッチ）、タイトルのメニューに関わるので `lowViewportFlow`・`uiStateFlow` |
| 登場人物紹介（`game-profiles.js`、`game.js` の `profiles`） | `data.js`（掲載人物・並び・立ち絵の指定と資料の表の一致、解放の判定の方式）、`profilesFlow`（1280×720 で解放の条件・未解放のボタンを隠すこと（起動の途中を含む。Tab・読み上げの対象にもしない）・機能追加前の保存・E5 の通常進行からの再読み込みなしの表示・周回と再読み込み・操作とフォーカス・保存が変わらないこと・ほかの作品の保存。ほかの大きさで未解放と解放後のメニューの配置・間隔・Tab の順、紹介画面の配置・紹介文を最後まで読めること・タッチ）、`profilesSwitchFlow`（1280×720・667×375 で立ち絵の応答を遅らせ、前後の切り替えで画像が届くまで表示を保ち一度に切り替わること・連打・読み込み中に閉じて開き直すこと・読み込みの失敗）、タイトルのメニューに関わるので `batch03InPlay`・`chapterSelectFlow`・`lowViewportFlow`・`uiStateFlow` |
| 音を使わないこと（`game-silent.js`） | `data.js`（音の素材が空・音声ファイルがない・読む順）、`batch03InPlay`（設定は文字の速さだけ・キー操作・作品画面に音のボタンがない・音声を初期化しない）、`lowViewportFlow`（メニューの3項目）、`bareJokeRemovedFlow`（音の設定が残った旧い保存からの再開） |
| 終了画面（`game-ending.js`、各エンドの最後の行） | `data.js`、`endingScreenFlow`（画面の大きさ8つ。各エンドの終盤の保存から再開して確かめる。1280×720 と 874×293 では5エンドすべてと、AUTO・既読SKIP・次の選択肢まで・キー・旧い保存からの再開・`?ending=` 付きの URL が通常の入口で開くこと）、最後まで読む流れ（`practicePlaythrough`・`playthrough`・`revealFlow`） |

影響が広いときは範囲を広げます（経路・旧い保存・AUTO・既読SKIP・各画面の大きさ）。

## 6. 本文を変えるとき（シナリオ資料との照合）

本文の正本は `game.js` で、シナリオ資料（`docs/scenario/*.md`）の本文欄はそこから作る写しです。本文欄の形、目印、照合で確かめる内容は [scenario/README.md](scenario/README.md) にあります。ここでは試験の手順だけを書きます。

手順：

1. `game.js` の本文を直す（行ID・場面IDは改名しない。行IDを消すときは [04-system.md の「本文・行を変えるときの保存への影響」](04-system.md#8-本文行を変えるときの保存への影響)）。
2. `node tests/game/scenario-docs.js --write` で、目印の間を `game.js` から書き直す。
3. `node tests/game/scenario-docs.js`（照合だけ。ずれがあれば一覧を出して終了コード 1）と `node tests/game/data.js`（同じ照合を含む）を通す。
4. 変えた行に関係する画面試験の項目を `PLAY_ONLY` で実行する（[5.1](#51-項目の選び方)）。

## 7. 計測と成果物

- `TEST_PROFILE=1`：項目ごとの所要時間と、Playwright の操作の種類ごとの合計を出す。`TEST_PROFILE_SITES=1` を足すと、呼び出し箇所ごとにも出す（`tests/lib/profile.js`。試験の手順・待ち方は変えない）。
- `GAME_SHOTS=フォルダ`：代表画面を保存する。
- `GAME_FAIL_SHOTS=フォルダ`：確認が失敗した時点の画面を保存する（最大40枚。CI はこれを使う）。

## 8. ブラウザとフォント

- 試験は完全版の Chrome（新しいヘッドレス）で動かします。実行ファイルを環境変数 `KIT_CHROMIUM_PATH` で指定します（コードに個人環境のパスは書かない。`tests/lib/launch.js`）。
- 基準の版は **Chrome for Testing 153.0.8010.12** です。CI はこの版を取得して使います（`.github/workflows/tests.yml` の `CHROME_VERSION`）。開発環境のブラウザ（例：`/opt/pw-browsers/chromium`）を使うときは、`--version` で版を確かめ、CI の版と違えば結果の比較に注意します（[未決事項](#15-未決事項)）。
- 指定しないと、Playwright はヘッドレス専用版（chromium-headless-shell）を使います。ヘッドレス専用版は文字の幅など描画が少し違い、一枚絵の導入「影の笑み」で操作の行の幅の確認が食い違うので使いません。
- Playwright 1.56.1 付属の Chromium 141（完全版）でも、基準の版と結果が食い違う確認があります（21件）。期待値は変えていません。古い版で試すときは、この食い違いを確かめてから判断します。
  - 画像の切り替え（`stageSwitching`、3つの画面の大きさ）：画像の応答を遅らせている間、先読み・デコードの済んだ一枚絵・立ち絵を表示した直後のフレームで、まだ読み込み中（`complete` でない）になる。試験の要求の横取り（route）でキャッシュが効かない条件で、同じ画像を取り直していると推定している（原因は確定していない）。
  - 「影の笑み」の 1280×720（`revealFlow`・`revealUiFlow`）：ページ表示の幅が 51.8 と 52.7 で食い違う。
- 本文の収まりはフォントに依存します。日本語フォントは IPA ゴシックと WenQuanYi Zen Hei（Ubuntu の `fonts-ipafont-gothic`・`fonts-wqy-zenhei`）で、`sans-serif:lang=ja` は WenQuanYi Zen Hei になります（`fc-match "sans-serif:lang=ja"` で確かめる）。CI も同じものを入れます。
- 初めての環境で Playwright のブラウザがないときは `npx playwright install chromium` で取得できますが、上のとおり基準の版とは結果が食い違う確認があります。

## 9. CI（GitHub Actions）

- ワークフロー：`.github/workflows/tests.yml`。チェック名は「tests / 全体試験（npm test）」。
- PR（`main` 宛て）の作成・コミットの追加・再オープンで、PR の先頭コミットそのもの（`head.sha`）に対して `npm test` を実行します。手動実行（`workflow_dispatch`）もできます。試したコミットは、ログの最初と実行の要約に出ます。
- 同じ PR に新しいコミットが来たら、古いコミットの実行を取り消します。最新コミットの実行は取り消しません。
- 手順：Node.js 22、`npm ci`、Chrome for Testing（`CHROME_VERSION`）の取得とキャッシュ、`npx playwright install-deps chromium`、日本語フォントの導入、ブラウザの版の確認（違えば失敗）、`TEST_PROFILE=1` で `npm test`。
- 失敗は、チェックの失敗として PR に出ます。要約に、合格件数・失敗した確認・画面試験の項目ごとの所要時間（上位20）を出します。ログと失敗時の画面は成果物 `test-output-<コミット>` として14日間保存します。
- 権限は読み取りだけ（`contents: read`）。`pull_request_target` と秘密情報は使いません。
- ワークフロー（`tests.yml`・`pages.yml`）で使う公式アクションは、レビューできるように完全なコミット SHA で固定し、行末のコメントに対応するタグ（例：`# v4.4.0`）を書いています。更新するときは、新しいタグが指すコミットを確かめて SHA とコメントを一緒に直します（`git ls-remote https://github.com/actions/checkout.git refs/tags/v4.4.0` など）。
- Pages の配信（`.github/workflows/pages.yml`、11節）とは別のワークフローです。必須チェックは「全体試験（npm test）」です。

## 10. マージ前の確認

1. 変更に関係する部分試験をローカルで実行し、実行した範囲がすべて合格することを確かめる。
2. PR を作り、CI の全体試験が**最終コミット**で合格したことを確かめる。チェックの対象コミットと PR の先頭コミットが同じであることを確かめる。同じコミットに信頼できる CI の結果があれば、ローカルで全体試験を重ねて実行しない。
3. 合格後にコミットを足したら、そのコミットの CI の合格を待つ。
4. 失敗したら原因を切り分け、まず関係する部分試験で修正を確かめてから、最終コミットの全体試験を通す。試験を通すために、確認を削る・期待値を無条件に実装へ合わせる・タイムアウトを縮める・失敗を無視する・再試行で隠す、をしない。

```sh
gh pr checks <PR番号>                     # チェックの結果
gh pr view <PR番号> --json headRefOid     # PR の先頭コミット
```

完了報告には、実行した範囲（全体か部分か、どの項目か）、試したコミット、結果を書きます。全体試験の合格と部分試験の合格を混同しません。

## 11. 公開（GitHub Pages）

- 公開先：https://ts-ksato.github.io/adv02/ 。GitHub Actions の Pages 配信（`.github/workflows/pages.yml`）で、`main` の内容から作った**配信物**だけを公開します。Settings → Pages の Source は「GitHub Actions」です。
- 配信物は、`tools/pages/manifest.js` に明示したファイルだけを空のディレクトリへコピーしたものです。

  | 配信する | 配信しない（リポジトリには残す） |
  |---|---|
  | `index.html`、`game.css`、`game.js`、`game-*.js` | `tests/`、`docs/`、`tools/`、`.github/` |
  | `kit/releases/0.1.0/` の4ファイル | `kit/engine/`、`kit/samples/`、`kit/README.md` |
  | 作品が参照する `assets/` の画像 | `assets/portraits/portraits-list.csv`（制作用の素材一覧） |
  | | `package.json`、`package-lock.json`、`README.md`、`CLAUDE.md`、`.nojekyll`、`.gitignore` |

  - 同梱が必要な第三者のライセンス表記は、現在の配信物にはありません（第三者のフォント・ライブラリを配信していない）。含めることになったら、その表記も一覧に足します。
  - 配信しないファイルも、公開リポジトリと Git の履歴からは読めます。配信から外すことは非公開にすることではありません。

- 作り方と検査（ローカルでも CI と同じ）：

  ```sh
  node tools/pages/build.js _site      # 一覧のファイルだけを _site へ（_site は、ないか空であること）
  node tools/pages/verify.js _site     # 一覧との一致・開発用ファイルの混入・リポジトリとの同一性・参照の解決
  node tests/lib/serve.js 8080 /adv02 _site   # 配信物だけを http://127.0.0.1:8080/adv02/ で開く（第3引数で配信するフォルダを指定）
  ```

  - `verify.js` は、配信物のファイルが一覧と完全に一致すること（欠落も混入もない）、`tests/`・`docs/`・`package.json`・ロックファイル・ZIP・CSV・ログなどがないこと、配信してよい種類（`.html`・`.js`・`.css`・`.webp`）だけであること、各ファイルがリポジトリと同じバイト列であること（固定キットを含む）、`index.html` の読込・CSS の `url()`・JS の素材パスがすべて配信物の中で解決し、使われないファイルを配信していないことを確かめます。
  - 素材を足す・外すときは、`manifest.js` の一覧も直します。直し忘れは `tests/game/site.js`（assets/ の画像がすべて一覧にあるか）と `verify.js`（参照の解決）が見つけます。
  - 画面試験（`play.js`）は、この配信物だけを `/adv02/` の下で配信して動かすので、配信物にないファイルを作品が読めば 404 として失敗します。

- ワークフローの動き：

  | きっかけ | 配信物の作成と検査 | 配信 | 公開ページの確認 |
  |---|---|---|---|
  | PR（`main` 宛て） | する | しない | しない |
  | `main` への push（PR のマージ）・`main` での手動実行 | する | 検査に合格したものだけ | する |

  - 権限：ワークフロー全体は `contents: read`。Pages と OIDC の書き込み（`pages: write`・`id-token: write`）は配信のジョブ（deploy）だけに付けます。
  - 「公開ページの確認」のジョブは、配信のあと公開 URL で `index.html`（題名）・`game.js`・固定キット・タイトル画像が 200 になり、`tests/lib/serve.js`・`package.json`・`docs/04-system.md` が 404 になることを確かめます。CDN の反映を待つため、キャッシュを避ける問い合わせを付けて最長10分待ちます（条件そろわなければ失敗）。

- マージ後の確認：

  ```sh
  gh run list --workflow pages --branch main --limit 5
  ```

  マージしたコミットで「配信物の作成と検査」「配信（GitHub Pages）」「公開ページの確認」が成功したことを確かめます。
- **CI の合格、デプロイの成功、公開ページの確認は別のこと**として報告します。デプロイの成功は「配信」のジョブの結果、公開ページの確認は公開先を実際に開いて（または取得して）内容を見た結果です（「公開ページの確認」のジョブは GitHub のランナーから取得した結果）。
- 公開ページに接続できない環境では、環境の変更を求めず、接続できなかったことをそのまま書きます。
- 報告では、実機、エミュレーション（試験のブラウザで画面の大きさを再現したもの）、公開ページ、デプロイ結果を区別します。

### 11.1 旧方式（ブランチからの配信）に戻すとき

以前は Source を「Deploy from a branch」（`main`・`/ (root)`）にして、リポジトリ全体をそのまま配信していました（GitHub の「pages build and deployment」。リポジトリ直下の `.nojekyll` はそのためのもので、戻せるように残しています）。戻すときは：

1. Settings → Pages → Build and deployment → Source を「Deploy from a branch」にし、Branch を `main`・`/ (root)` にして Save する。
2. 「pages build and deployment」の実行が成功したことを確かめる（始まらなければ `main` に変更を入れたときに動く）。この方式ではリポジトリ全体（試験・資料を含む）が再び公開される。
3. `pages.yml` の配信のジョブは、Source が「GitHub Actions」でないと失敗する。戻したままにするなら、`pages.yml` を外す PR を作る。

## 12. 作業ブランチの整理

- PR のマージ後、マージ済みの作業ブランチを削除します（GitHub の PR 画面、または `git push origin --delete <ブランチ>`）。ローカルの作業ブランチも、`main` を最新にしてから削除します。
- コミットの作者や履歴を書き換えません。強制 push をしません。
- PR のマージ、Pages のデプロイ確認、作業ブランチの整理を終えたところが、作業の区切りです。

## 13. 固定キット

### 13.1 出所と版

| 項目 | 値 |
|---|---|
| 取得元 | https://github.com/ts-ksato/adv01（ノベルゲーム制作キット。上流の作品「ゼルグの旅人」から共通部分を取り出したもの） |
| 取得元ブランチ | `kit/starter-kit-prep` |
| 固定したコミット | `48c0362ea42feb684e42e2742f75c6c44dd44c8b` |
| キットの版 | `0.1.0` |
| 取得日 | 2026-10-24 |

ブランチの最新ではなく、上のコミットのファイルを `git archive` から必要な分だけ取り出しています。取得元の `.git`・履歴・作品ファイル（上流の作品の本文・素材・試験）は持ち込んでいません。

### 13.2 取り込みの記録（`docs/kit-provenance.json`）

機械可読の記録で、`tests/game/provenance.js` が毎回読みます。ファイル名を変えません。

- `imported`：取り込んだ上流のファイルの一覧と SHA-256（34件）。取り込み後に変更していないものは、ハッシュの一致を確かめます。
- `kitReleaseSha256`：固定版 `kit/releases/0.1.0/` の4ファイルの基準ハッシュ（`provenance.js` にも同じ値を持つ）。
- `modifiedAfterImport`：取り込み後に作品側で変更したファイルと理由（存在だけを確かめる）。
- `newInThisRepository`：取り込んだ時点で、この作品のために新しく作ったファイルの一覧です。取り込み時の記録なので、その後に削除・統合したファイル（仮の背景や当時の資料）も載っています。現在のファイルの一覧としては使いません（試験もこの欄は照合しません）。
- `provenance.js` はほかに、`kit/engine/` と固定版が同じバイト列であること、`index.html` が固定版の4ファイルを読み、`kit/engine/` を読まないことを確かめます。

上流由来のファイル：

| 場所 | 役割 |
|---|---|
| `kit/releases/0.1.0/`（`validate.js`・`save.js`・`kit.js`・`kit.css`） | 作品が実行時に読む固定版 |
| `kit/engine/` | 同じ4ファイル。キットの回帰試験が参照する |
| `kit/README.md` | 上流のキットの説明（原文） |
| `kit/samples/sample-a/`・`sample-b/` | キットの回帰試験専用の作品と図形・音。作品の本文や素材の下敷きにしない |
| `tests/kit/`（`unit.js`・`browser.js`・`saves.js`・`fixtures/`） | キットの回帰試験 |
| `tests/lib/check.js`・`launch.js` | 試験の共通部品 |
| `docs/kit/SPLIT.md` | 上流の原文。キットの共通部分と作品データの分け方、保存の互換性の考え方 |
| `.gitignore`・`.nojekyll` | 上流のまま |

上流の `kit/tools/`（素材生成・版の作成）は取り込んでいないので、上流の `npm run assets`・`npm run release` は使えません。

作品側で変更した上流由来のファイル（`modifiedAfterImport`）：

| ファイル | 変更 | 理由 |
|---|---|---|
| `package.json` | 名前を `novelgame02-kit-and-tests` にし、スクリプトを `serve`・`test`・`test:unit`・`test:browser`・`test:saves`・`test:game` に組み直した | 上流の作品の試験と、取り込んでいない tools を外すため |
| `package-lock.json` | ルートの `name` だけを揃えた（依存は変えない） | `npm ci` の整合のため |
| `tests/run.js` | 上流の作品の試験群を外し、`game` 群を加えた。`unit` 群に試験用サーバーの試験（`tests/lib/serve-test.js`）を加えた | |
| `tests/lib/serve.js` | 第2引数 `prefix`（例：`/adv02`）を追加し、`.webp` を `image/webp` で返す。コマンドとして使うときは第3引数で配信するフォルダを指定できる。配信ルートの内外を `path.relative` で判定し、不正な URL・読み込みの失敗ではエラー応答を返す | 公開先 `/adv02/` と同じ形で配信して試すため。Pages の配信物（`_site`）だけを開くため。文字列の先頭一致では隣のフォルダを内側と誤り、壊れた URL でプロセスが落ちていたため |

### 13.3 `docs/kit/SPLIT.md` の位置づけ

上流のキットの設計文書の原文で、キットの4つの層（共通エンジン・キットの版・作品データ・検証）、作品データに書く項目、文字列を評価しない方針、版と保存の互換性の考え方を説明しています。`kit-provenance.json` の `imported` にハッシュ付きで記録され（`provenance.js` が一致を確かめる）、`kit/README.md` からもリンクされているので、移動・編集しません。この作品の保存と移行の具体的な仕様は [04-system.md](04-system.md) にあります。SPLIT.md の中の「ゼルグ固有の互換処理」は上流の作品の話で、この作品には持ち込んでいません。

### 13.4 変更しない理由

キットの版は作品ごとに固定します。共通エンジンが更新されても、この作品は自動では変わりません。作品に必要な動作は、キットを変えずに作品側（`game-*.js`・`game.css`）でキットの処理を包んで足します。固定版を変えると、保存の評価・既読の判定・回帰試験の前提が崩れ、`provenance.js` のハッシュの照合も失敗します。

### 13.5 新しい版へ移すとき

取得元のブランチの最新を無条件に取り込んで作品を変える仕組みは作りません。新しい版へ移すときは：

1. 上流で新しい版を作り、そのフォルダ（例：`kit/releases/0.2.0/`）を新しい場所へ取り込む。既存の `kit/releases/0.1.0/` は上書きしない。
2. `index.html` の読込パスを新しい版に書き換える。
3. `game.js` の `kit` を新しい版にする。
4. 保存の互換性が変わるなら、`migrations` に旧い版の移し方を明示する。上流の作品固有の移行は持ち込まない。
5. `tests/game/provenance.js` の基準ハッシュと `kit-provenance.json` を新しい版に合わせる。
6. 全体試験を通し、横向きで実際に動かして確かめる。

## 14. 変えてはいけないもの

- `kit/`（固定版のキット）。
- 作品ID `novelgame02-koshien`、保存キー `kit:novelgame02-koshien:v1`。
- 行ID・場面ID・話者キー・フラグ名（保存と既読が参照する。[04-system.md](04-system.md#8-本文行を変えるときの保存への影響)）。
- 素材の管理ID（素材の生成サービスの識別子）を、公開フォルダ・資料・記録・コミットに書かない。納品の ZIP・CSV（素材の受け渡しに使ったもの）をコミットしない。`tests/game/data.js` が、作品データ・素材一覧・一枚絵のフォルダに管理ID・ZIP・PNG の原本がないことを確かめます。
- コミットの作者や履歴を書き換えない。強制 push をしない。

## 15. 未決事項

- **開発環境のブラウザの版**：CI の基準は Chrome for Testing 153.0.8010.12 ですが、開発環境の `/opt/pw-browsers/chromium` が別の版になっていることがあります（2026年12月の時点で 158.0.8127.36 を確認）。開発環境と CI で結果が食い違ったときに版を合わせるか、CI の基準を上げるかは決まっていません。CI の基準を変えるときは、`CHROME_VERSION` を変え、全体試験で食い違いがないことを確かめます。
- **Chromium 141 との食い違いの原因**：`stageSwitching` の食い違いの原因は推定にとどまっています。
- **実機での確認がない**：試験はデスクトップの Chromium で、画面の大きさとタッチ入力をエミュレーションしています。WebKit（Safari のエンジン）は試験の環境に入っていません。iPhone・Android の Safari・Chrome での確認は、試験の外で行う必要があります（確認の観点は [04-system.md の未決事項](04-system.md#9-未決事項)）。
