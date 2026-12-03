# きみのための甲子園

ブラウザで遊ぶ横向きのノベルゲームの作品データ（試作）。冒頭から優勝エンド「本当の約束」までの本編初稿です。

- 場面（制作上の呼び名。プレイヤーに見せる場面名は、ネタバレを避けた別の名前にしている：[docs/scene-titles.md](docs/scene-titles.md)）：「春のグラウンド」（冒頭23行）と「練習へ交ざる」（内野または外野を選ぶ）、「記録する1年生」（両方の選択肢から進む）、「美空の登場」、「優勝と結婚」（大山か先輩に話を聞く）、幕間「あと10本」、「指導の出所」（指示を聞くか、資料を見るか選ぶ）、「外周50周」、「便利な部員、特別な相手」、幕間「机の端」、「日和との日常」（飲み物か用具の片づけを選ぶ）、「河本の来校」、「河本の証言」（回想のあとに平野か大山の反応を選ぶ）、「実績では伝わらない」、「斎藤との接触」、幕間「夏の名簿」、「地方予選」、「佐々木の指名」、「一度だけの本塁打」、幕間「新聞と記録」、「表情が意味を持つ」、「大山の負傷」、「龍成との決戦、敗退」、「一人の涙、別々の意味」、幕間「空いた一行」、「大山の復帰」、「世代交代」、「厳が語る娘の決意」、「剛の目撃」（弟だと伝えるか、荷物を先に届けるか選ぶ）、「母親たちと取材」、幕間「二冊目」、「田原と小宮」（田原の捕球か小宮の守備を見る）、「今年こそ終わらせる」、「野原の再分析」、「地方予選決勝・龍成との再戦」（勝利またはE1へ）、幕間「行きのバス」、「全国の相手」、「取材と準備」（勝利またはE2へ）、「連戦と準決勝」（勝利またはE3へ）、「帝嶺学院との決勝」（勝利またはE4へ）、幕間「最後のアウト」、「甲子園初優勝」、「公開求婚」、「本当の約束」（E5）
- 公開予定：https://ts-ksato.github.io/adv02/ （公開中の内容は反映済みの版です）
- キット：ノベルゲーム制作キット 0.1.0（固定版。取り込みの経緯は [docs/kit-integration.md](docs/kit-integration.md)）

## 注意

- 背景は `assets/backgrounds/` の32枚（不透明WebP・1920×1080px）を、場所が変わる行で切り替えています。宿舎（5-31・5-32）、龍成の部室（5-28）、第3便の教室・自販機・校舎外周・廊下・大山家の前・病院の待合室・校門前のバス、第4便の駅までの道・平野の部屋・病院の廊下も含みます。平野の部屋（幕間「空いた一行」）では、机が隠れないよう立ち絵を出しません。5-26の連休の練習試合（対北陵）は鳳翔のグラウンドで開催する設定で、ベンチの背景を使います。背景の未割り当てはありません。
- 人物の立ち絵は `assets/portraits/` に50枚（透過WebP、一覧は `portraits-list.csv`）を登録済みです。冒頭から結末まで、本文の人物の居場所と場面の焦点に合わせて配置しています。試合の経過、泣く・大笑いする場面など合う素材がない区間は、立ち絵を出さずに背景で進めます（配置・意図して出さない区間・不足素材は [docs/portrait-staging.md](docs/portrait-staging.md)）。横向きのスマホなど高さ500px以下の画面では上半身寄り、PCでは全身で表示します（`game.css`）。
- BGM・環境音・効果音は**未登録**です。
- 横向き専用です。縦向きでは案内を出して進行を止めます。
- 試験はデスクトップ版 Chromium で行っています。スマホ実機（iPhone・Android の Safari・Chrome）では確かめていません。

## 中身

```text
index.html                 入口（/adv02/ の下で動く。相対パスのみ）
game.js                    作品データ（window.KIT_GAME）
game.css                   新作専用の見た目（場面名・ページ数の札）
assets/backgrounds/        背景（32枚）
assets/inserts/            挿絵（2枚。CG 鑑賞には登録しない。docs/title-and-inserts.md）
assets/title/              タイトル画面の画像
assets/portraits/          立ち絵（50枚）と素材一覧 portraits-list.csv
assets/cg/                 一枚絵（11枚。配置は docs/cg-staging.md）
kit/releases/0.1.0/        作品が実行時に読む、固定版のキット（4 ファイル）
kit/engine/                上流の複製（回帰試験が参照）
kit/samples/               キットの回帰試験用の作品（新作の下敷きではない）
tests/                     試験（kit/ はキットの回帰、game/ は新作の作品データ・冒頭・初練習）
docs/                      確認用の本文・企画前提・取り込みの記録
```

## 動かす

Node.js 18 以上が必要です。リポジトリの直下で次を実行します。

```sh
npm ci
npm run serve
```

ブラウザで次を開きます（横向きで見てください）。

- http://127.0.0.1:8080/adv02/

`npm run serve` は、リポジトリを `/adv02/` の下に置いて配信します。ルート直下（`http://127.0.0.1:8080/`）は配信しません。

## 試験

```sh
npm test                 # すべて（kit の unit・browser・saves と、game）
npm run test:unit        # キット：作品データの検証・演出・保存の評価（ブラウザ不要）
npm run test:browser     # キット：サンプルA・Bの操作（ブラウザ）
npm run test:saves       # キット：変更前の保存を、変更した作品データで読む（ブラウザ）
npm run test:game        # 新作：作品データ・取り込みの記録・冒頭と初練習（ブラウザ）
```

- ブラウザ試験は、試験自身が静的サーバーを起動・終了します。外部でサーバーを立てる必要はありません。
- 試験で使うブラウザは Playwright（1.56.1）が取得した Chromium です。別の Chromium を使うときは環境変数 `KIT_CHROMIUM_PATH` に実行ファイルのパスを指定します。
- `npm test` は、上流 `kit/README.md` の手順と違い、ゼルグの試験を呼びません（新作には含めていません）。
- 画面試験は項目ごとに並行して動きます。部分実行（`PLAY_ONLY`）、計測、CI（PR の GitHub Actions で全体試験）の手順は [docs/testing.md](docs/testing.md)、検証の運用は [CLAUDE.md](CLAUDE.md) にあります。

## 収録した本文の確認

- 本文では、回・塁・周・本数・学年などの数字は算用数字で表記します。「四球」「三遊間」などの用語や、「一瞬」「一緒」などの熟語は漢字のままにします。
- 本文と行IDは [docs/opening-script.md](docs/opening-script.md)、続きの本文は [docs/practice-script.md](docs/practice-script.md) 、[docs/scorer-script.md](docs/scorer-script.md)、[docs/coach-arrival-script.md](docs/coach-arrival-script.md)、[docs/victory-and-marriage-script.md](docs/victory-and-marriage-script.md)、[docs/source-of-coaching-script.md](docs/source-of-coaching-script.md)、[docs/fifty-laps-script.md](docs/fifty-laps-script.md)、[docs/convenient-scorer-script.md](docs/convenient-scorer-script.md)、[docs/hiyori-everyday-script.md](docs/hiyori-everyday-script.md)、[docs/kawamoto-visit-script.md](docs/kawamoto-visit-script.md)、[docs/kawamoto-testimony-script.md](docs/kawamoto-testimony-script.md) にあります。`game.js` と一致することを `tests/game/data.js` が確かめます。
- [5-12「実績では伝わらない」](docs/kawamoto-results-script.md)
- [5-13「斎藤との接触」](docs/shinjo-first-meeting-script.md)
- [幕間「夏の名簿」](docs/summer-roster-script.md)
- [幕間「夏の自主練」（1年目、守備か打撃を選ぶ）](docs/summer-extra-practice-script.md)
- [野球の台詞・用語・行動の考査（2026年12月）](docs/baseball-review.md)
- [5-14「地方予選」](docs/regional-quarterfinal-script.md)
- [5-15「佐々木の指名」](docs/sasaki-called-script.md)
- [5-16「一度だけの本塁打」](docs/sasaki-home-run-script.md)
- [幕間「新聞と記録」](docs/newspaper-and-scorebook-script.md)
- [5-17「表情が意味を持つ」](docs/what-her-face-means-script.md)
- [5-18「大山の負傷」](docs/oyama-injury-script.md)
- [5-19「龍成との決戦、敗退」](docs/ryusei-defeat-script.md)
- [5-20「一人の涙、別々の意味」](docs/tears-after-the-final-script.md)
- [幕間「空いた一行」](docs/blank-line-script.md)
- [5-21「大山の復帰」](docs/oyama-return-script.md)
- [5-22「世代交代」](docs/nakata-handover-script.md)
- [5-23「厳が語る娘の決意」](docs/gen-reads-the-records-script.md)
- [5-24「剛の目撃」](docs/tsuyoshi-sighting-script.md)
- [5-25「母親たちと取材」](docs/parents-and-press-script.md)
- [幕間「二冊目」](docs/second-scorebook-script.md)
- [5-26「田原と小宮」](docs/tahara-and-komiya-script.md)
- [5-27「今年こそ終わらせる」](docs/finish-it-this-year-script.md)
- [5-28「野原の再分析」](docs/nohara-reanalysis-script.md)
- [5-29「地方予選決勝・龍成との再戦」・E1「龍成の夏」](docs/ryusei-rematch-script.md)
- [幕間「行きのバス」](docs/bus-to-koshien-script.md)
- [5-30「全国の相手」](docs/national-opponents-script.md)
- [5-31「取材と準備」・E2「帰りのバス」](docs/konan-second-round-script.md)
- [5-32「連戦と準決勝」・E3「明日のない球場」](docs/aotake-semifinal-script.md)
- [5-33「帝嶺学院との決勝」・E4「優勝したのは、彼だった」](docs/teirei-final-script.md)
- [幕間「最後のアウト」](docs/last-out-script.md)
- [5-34「甲子園初優勝」](docs/first-koshien-title-script.md)
- [5-35「公開求婚」](docs/public-proposal-script.md)
- [5-36「本当の約束」・E5](docs/real-promise-script.md)
- 試験では、冒頭から最初の選択肢へ進み、内野・外野それぞれの本文と合流、その先の「優勝と結婚」「指導の出所」「日和との日常」「河本の証言」の選択肢を確かめます。途中でリロードして「つづきから」で戻り、手動セーブも確かめます。

## 素材とキットの出所

- キット（`kit/`）は上流 https://github.com/ts-ksato/adv01 の固定版です。
- 作品の本文（`game.js`）、背景、立ち絵は、この作品のためのものです。
- サンプルA・Bの図形と音は、キットの試験用の素材です。

表情・一枚絵の第1便を登録済みです。一枚絵はキットのサンプルと同じ `assets/cg/` に置き、章間「新聞と記録」の `cnews-010`〜`cnews-011c` に表示します。`cnews-012` で部室へ戻ります。到達後はCG鑑賞にも登録されます。本文・分岐・保存キー・データ版は変更していません。

一枚絵は11枚（第8便の就任初日（5-11 の回想、c11m-001k）を含む。5-4 の美空の登場、章間「新聞と記録」の大山、5-1 の平野の朝練見学、5-16 の佐々木の花嫁、幕間「行きのバス」の大山の白無垢、第5便の美空の涙・剛・影の笑み・満面の笑み・幕切れ）です。美空の登場・涙・影の笑み・満面の笑みの4枚は、最初に本文枠を隠して絵を見せ、次の入力で同じ行の本文を出します（試作。`game-reveal.js`）。第2便で配置した河本・斎藤・田原・小宮の4枚は、本文にない具体的な妄想を一枚絵の側で足していたため、作者の判断で削除しました。配置と削除の記録は [docs/cg-staging.md](docs/cg-staging.md) にまとめています。
