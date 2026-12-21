# きみのための甲子園

ブラウザで遊ぶ、横向き専用のノベルゲームです。高校野球部の記録係になった1年生・平野の目から、監督の神条美空と鳳翔高校野球部の2年間を描きます。冒頭から、優勝エンド「本当の約束」と途中の敗北による4つの結末まで、全編を収録しています。

- 公開先：https://ts-ksato.github.io/adv02/ （main に入った版から、ゲームの実行に必要なファイルだけを GitHub Pages で公開します。一覧は `tools/pages/manifest.js`）
- キット：ノベルゲーム制作キット 0.1.0（固定版。`kit/` は変更しません）
- 資料：[docs/README.md](docs/README.md) から、決まった順に読めます。作品の設定・本文・素材・システム・開発の手順は、すべて `docs/` にあります。

## 現在の状態

- 本文：全118場面です。選択肢は16か所あり、2年目の4試合の結果は選択によって決まります。5つのエンドは、それぞれ終了画面（締めの文と画像）で終わります（[docs/04-system.md](docs/04-system.md#211-終了画面)）。正本は `game.js` です。プレイヤーが読む順に並べた写しが [docs/scenario/](docs/scenario/README.md) にあります。
- 素材：
  - 背景32枚、挿絵2枚、終了画面の画像2枚、タイトル画像1枚
  - 立ち絵52枚（一覧は `assets/portraits/portraits-list.csv`）
  - 一枚絵14枚
  - 使い方は [docs/03-assets-and-staging.md](docs/03-assets-and-staging.md) にあります。
- 章から始める：タイトルから、一度通った章（9つの区切り）の冒頭へ戻ってプレイできます。その章へ最後に進んだときの選択を引き継ぎます（[docs/04-system.md](docs/04-system.md#212-章から始める)）。
- 音：使いません。BGM・環境音・効果音・ボイスはなく、文章と画像だけで完結します（[docs/04-system.md](docs/04-system.md#214-音)）。
- 画面：横向き専用です。縦向きでは案内を出して進行を止めます。
- 確認の範囲：試験はデスクトップ版の Chromium で行っています。スマホの画面の大きさは、試験のブラウザで再現（エミュレーション）して確かめています。iPhone・Android の実機では確かめていません。

## 中身

```text
index.html                 入口（/adv02/ の下で動く。相対パスのみ）
game.js                    作品データ（window.KIT_GAME）：本文・分岐・画像の指定・保存の移行
game-*.js、game.css        作品側の画面の動き・見た目（固定キットは変えずに包む）
assets/                    背景・挿絵・終了画面・タイトル・立ち絵・一枚絵
kit/releases/0.1.0/        作品が実行時に読む固定版のキット
kit/engine/、kit/samples/  上流の複製と、キットの回帰試験用の作品
tests/                     試験（kit/ はキットの回帰、game/ は作品）
tools/pages/               GitHub Pages で配信するファイルの一覧・作成・検査
docs/                      作品と開発の資料
```

## 動かす

Node.js 18 以上が必要です。リポジトリの直下で次を実行します。

```sh
npm ci
npm run serve
```

ブラウザで http://127.0.0.1:8080/adv02/ を開きます（横向きで見てください）。ルート直下は配信しません。

## 試験

```sh
npm test                 # 全体試験（キットの unit・browser・saves と、作品の game）
npm run test:game        # 作品：作品データ・シナリオ資料との照合・取り込みの記録・画面試験
```

部分試験の選び方、CI、マージ前の確認、公開の確認は [docs/05-development-and-testing.md](docs/05-development-and-testing.md) にあります。作業の決まりは [CLAUDE.md](CLAUDE.md) にあります。

## 素材とキットの出所

- キット（`kit/`）は、上流 https://github.com/ts-ksato/adv01 の固定版です。取り込みの記録は `docs/kit-provenance.json` にあり、説明は [docs/05-development-and-testing.md](docs/05-development-and-testing.md) の「固定キット」の節にあります。
- 作品の本文（`game.js`）と、背景・挿絵・立ち絵・一枚絵は、この作品のためのものです。
- サンプルA・Bの図形と音は、キットの試験用の素材です。
