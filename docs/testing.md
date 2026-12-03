# 試験の手順

運用の基準は `CLAUDE.md` の「検証の運用」。ここには手順と試験の構成を書く。

## 構成

| 試験 | ファイル | 内容 | 所要時間の目安（4コア） |
|---|---|---|---|
| unit | `tests/kit/unit.js` | キット：作品データの検証・演出・保存の評価（ブラウザ不要） | 1秒未満 |
| browser | `tests/kit/browser.js` | キット：サンプルの操作 | 約15秒 |
| saves | `tests/kit/saves.js` | キット：変更前の保存を読む | 約3秒 |
| game | `tests/game/data.js` | 作品データ（本文と原稿の一致、分岐、保存の移行、立ち絵・背景の指定） | 約10秒 |
| game | `tests/game/provenance.js` | キットの取り込みの記録（ハッシュ） | 1秒未満 |
| game | `tests/game/play.js` | 画面試験（実際のクリック・キー・タップで、表示・送り・保存・既読・AUTO・既読SKIP を確かめる） | 約14分 |

`npm test` は上の順に全部を実行する。

## 画面試験（play.js）の項目と並行実行

- 画面試験は約200の項目（流れ×画面の大きさ）に分かれる。一覧は次で出す。

  ```sh
  node tests/game/play.js --list
  ```

- 各項目は自分のブラウザ文脈（保存データ・画面の大きさ）を開いて閉じる。項目同士で保存・画面・ページを共有しない。サーバーは試験ごとに空いているポートで起動する。
- `PLAY_JOBS` の数だけ項目を同時に動かす（既定は CPU 数、最大4）。出力は項目ごとにためて、一覧の順に表示する。各項目の最後に `[n/N] 項目名 所要秒` を出す。
- 経過時間の上限や速さを比べる項目（`skipTimerFlow`・`revealFlow`・`doubleTapGuard`・`uiTouchFlow`）は、ほかの項目を止めて単独で先に実行する。
- 「止めたあと待っても進まない」ことを確かめる待機は、時間の長さを変えずに残している。AUTO の進み（1行あたり最低1.8秒、キットの固定値）も実時間で待つ。

## 部分試験

項目名（前方一致、カンマ区切り）を `PLAY_ONLY` に指定する。

```sh
PLAY_ONLY=mayScrimmageFlow,assetLoadFlow node tests/game/play.js
PLAY_ONLY="addressFlow 1280x720" node tests/game/play.js
node tests/game/data.js
```

- 指定が1つでも項目に当たらなければ失敗にする。
- 実行した範囲の確認がすべて合格したときだけ合格（既知の失敗はない）。
- 「必要な素材（背景・立ち絵）が 200 で読み込まれる」は、独立した項目 `assetLoadFlow` で、その素材を使う行を表示して確かめる。以前は全体の集計だったため部分実行では必ず失敗したが、今は部分実行でも単独で成立する。
- 「実行中のエラー（例外・console error・404・公開先の外への参照）」は、実行した項目の範囲で集計する。

## 計測・成果物

- `TEST_PROFILE=1`：項目ごとの所要時間と、Playwright の操作の種類ごとの合計を出す。`TEST_PROFILE_SITES=1` を足すと、呼び出し箇所ごとにも出す。
- `GAME_SHOTS=フォルダ`：代表画面を保存する。
- `GAME_FAIL_SHOTS=フォルダ`：確認が失敗した時点の画面を保存する（最大40枚）。CI はこれを使う。
- `npm test` は最後に試験ファイルごとの所要時間を出す。

## ブラウザ・フォント

- 試験は完全版の Chrome（新しいヘッドレス）で動かす。`KIT_CHROMIUM_PATH` に実行ファイルのパスを指定する。
  - この開発環境：`/opt/pw-browsers/chromium`（Chrome for Testing 153.0.8010.12）。
  - CI：同じ版の Chrome for Testing（153.0.8010.12）を取得して使う（`.github/workflows/tests.yml` の `CHROME_VERSION`）。開発環境の版が変わったら合わせる。
- 指定しないと、Playwright はヘッドレス専用版（chromium-headless-shell）を使う。ヘッドレス専用版では文字の幅など描画が少し違い、「影の笑み」の本文枠を隠す確認（操作の行の幅）が食い違う。そのため使わない。
- Playwright 1.56.1 付属の Chromium 141（完全版）でも、開発環境と結果が食い違う確認がある（21件。2026年12月の CI で確認）。
  - 画像の切り替え（`stageSwitching`、3つの画面の大きさ）：画像の応答を遅らせている間、先読み・デコードの済んだ一枚絵・立ち絵を表示した直後のフレームで、まだ読み込み中（`complete` でない）になる。試験の要求の横取り（route）でキャッシュが効かない条件で、同じ画像を取り直していると推定している（原因は未確定）。
  - 「影の笑み」の 1280×720（`revealFlow`・`revealUiFlow`）：ページ表示の幅が 51.8 と 52.7 で食い違う。
  - 期待値は変えていない。古い版で試すときは、この食い違いを確かめてから判断する。
- 本文の収まりはフォントに依存する。日本語フォントは IPA ゴシックと WenQuanYi Zen Hei（Ubuntu の `fonts-ipafont-gothic`・`fonts-wqy-zenhei`）。`sans-serif:lang=ja` は WenQuanYi Zen Hei になる。CI も同じものを入れる。

## CI（GitHub Actions）

- ワークフロー：`.github/workflows/tests.yml`。チェック名は「tests / 全体試験（npm test）」。
- PR の作成・コミットの追加・再オープンで、PR の先頭コミットそのもの（`head.sha`）に対して `npm test` を実行する。試したコミットは、ログの最初と実行の要約に出る。
- 同じ PR に新しいコミットが来たら、古いコミットの実行を取り消す。最新コミットの実行は取り消さない。
- 失敗は、チェックの失敗として PR に出る。要約に、合格件数・失敗した確認・項目ごとの所要時間を出す。ログと失敗時の画面は成果物 `test-output-<コミット>` として14日間保存する。
- 権限は読み取りだけ（`contents: read`）。`pull_request_target` は使わない。秘密情報は使わない。
- Pages の配信（GitHub の pages-build-deployment）とは別に動く。

## マージ前の確認

1. 変更に関係する部分試験をローカルで実行する。
2. PR を作り、CI の全体試験が最終コミットで合格したことを確かめる。チェックの対象コミットと、PR の先頭コミットが同じであることを確かめる。
3. 合格後にコミットを足したら、そのコミットの CI の合格を待つ。
4. マージ後、Pages のデプロイ結果を確かめる。
