# ほかのプログラムとのやりとり（ファイルの形式）

AI エージェントや自作のスクリプトが、開発の状況を読んだり、記録の変更を頼んだりするための決まりです。
やりとりはファイルだけで行います。相手がどんなプログラムかは問いません。

データファイルが `X.json`（既定は `phaseledger-data.json`）のとき、同じフォルダに次のものを使います。

| 場所 | 書く人 | 中身 |
| --- | --- | --- |
| `X.status.json` | アプリ | 計算済みの状況。ほかのプログラムは読むだけ |
| `X.inbox\` | ほかのプログラム | 変更の依頼（`*.json`）を置くフォルダ。なければ作る |
| `X.inbox\done\` | アプリ | 処理した依頼（`*.request.json`）と、その結果（`*.result.json`） |
| `X.json` | アプリ | データファイル本体。**ほかのプログラムは書き込まない** |
| `X.guide.md` | アプリ | この説明。アプリがデータファイルの隣に置く |
| `X.files\` | アプリ | 添付ファイル（エビデンス）の保管フォルダ。**ほかのプログラムは書き込まない** |

アプリの「設定」に、実際の場所が出ます。

## できること（早見表）

細かい決まりは、この後の各節にあります。まずここで、何ができて何ができないかをつかんでください。

### 読む

| 知りたいこと | 読む場所 |
| --- | --- |
| 対応が要る行（抜け・期限超過・滞留）を急ぐ順に | 状況ファイルの `attention` |
| 品質の指標が基準値を外れた行 | `qualityAttention` |
| 機能 × 工程の1行ずつの記録（手順の日付と回、省略、対象外、状態、担当、予定日、チケット、備考、リンク、添付、品質の数字、最終更新） | `records` |
| 開発アイテム・工程・機能の一覧（親機能、リリース予定日と残りの営業日数、アーカイブ） | `items` |
| 件数の集計 | `summary` |
| 品質の数字・指標の定義と基準値 | `metrics`・`thresholds` |
| 休みの曜日と休日 | `calendar` |
| 判定した日と、使ったデータの保存時刻 | `asOf`・`dataSavedAt` |
| 過去に処理した依頼と、何がどう変わったか | `X.inbox\done\` の `*.result.json` |

### 頼む（依頼ファイルの `op`）

| したいこと | `op` |
| --- | --- |
| 手順の実施日を入れる・消す | `setStep` |
| 同じ手順の2回目以降を足す | `addStepRound` |
| 手順を省略にする・やめる | `setSkip` |
| 行を対象外にする・戻す | `setNa` |
| レビュー予定日・チケット・担当・備考を変える | `setField` |
| 品質の数字を入れる | `setMetric` |
| 品質の数字の項目を足す・変える・外す | `setMetricItem`・`removeMetricItem` |
| 品質の指標（計算式・％・使う工程）を足す・変える・外す | `setIndicator`・`removeIndicator` |
| 品質の基準値（工程ごとの下限と上限）を入れる・消す | `setThreshold` |
| リンクを足す・外す | `addLink`・`removeLink` |
| 開発アイテムを足す | `addItem` |
| 開発アイテムをアーカイブする・戻す | `setArchived` |
| 機能を足す・変える（名前・担当・備考・親機能・リリース予定日） | `addFunction`・`updateFunction` |
| 休みの曜日を変える、休日を足す・外す、1年分をまとめて入れる | `setOffDays`・`setHoliday`・`removeHoliday`・`setHolidays` |

どの依頼でも、`dryRun`（反映せずに結果だけ見る）、`ifSavedAt`（読んだ後にデータが変わっていたら反映しない）、`by`・`source`（誰が何をもとに頼んだか）が使えます。1つの依頼の操作は、全部通るか、何も変えないかのどちらかです。

### できないこと

- 削除（開発アイテム・機能・工程）と、添付ファイルを足すこと。人が画面で行います。
- 開発アイテムの名前・タグ・責任者の変更、開発アイテムが通る工程の変更、設定（工程のひな形・滞留の日数）の変更。人が画面で行います。
- 入力済みの数字がある品質の項目を外すこと（数字も消えるため）。人が画面で行います。
- データファイル `X.json` への直接の書き込み。必ず依頼ファイルで頼んでください。

## エージェントへの伝え方

エージェントには、データのフォルダにある説明のファイルを読ませるだけで足ります。たとえば次のように伝えます。

```text
\\fileserver\share\phaseledger\phaseledger-data.guide.md を読んで、その決まりに従って、
いま対応が要る工程を担当ごとにまとめて。
```

```text
同じフォルダの phaseledger-data.guide.md を読んで、ITEM-101 の受注登録・内部設計の
検認を今日の日付で記録して。先に dryRun で確かめてから反映して。
```

状況ファイルの `files` にも、説明・状況・依頼フォルダのファイル名が入っています。状況ファイルだけを渡された場合も、ここから説明にたどり着けます。

## まず読むもの：状況ファイル `X.status.json`

状態（抜け・期限超過など）は、アプリが画面と同じ決まりで判定して書き出します。
読む側で判定を作り直す必要はありません。

### いつ書き直されるか

- アプリを開いているPCのどれかが、データの変化と日付の変わり目を見て書き直します（10秒ごとに確かめます）。
- 中身が変わらないときは書きません。何台で開いていても、同じデータなら同じ中身になります。
- **アプリを開いている人が誰もいないと、書き直されません。** `asOf`（判定した日）が今日でなければ、古い状況です。

### 全体の形

```json
{
  "format": "phaseledger-status",
  "version": 1,
  "files": {"guide": "phaseledger-data.guide.md", "status": "phaseledger-data.status.json", "inbox": "phaseledger-data.inbox", "results": "phaseledger-data.inbox/done", "attachments": "phaseledger-data.files"},
  "asOf": "2026-12-06",
  "dataSavedAt": "2026-12-06T12:49:35.000Z",
  "staleDays": 7,
  "calendar": {"offDays": [0, 6], "holidays": [{"date": "2026-12-30", "name": "年末年始"}]},
  "steps": [{"key": "review", "label": "レビュー", "meaning": "レビューを実施した日"}],
  "statusCodes": {"gap": {"label": "抜け", "attention": true}},
  "summary": {"records": 10, "byStatus": {"gap": 1, "todo": 8}, "attention": 1, "requiredSteps": 40, "completedSteps": 4},
  "attention": [],
  "items": [],
  "records": []
}
```

| 項目 | 意味 |
| --- | --- |
| `files` | 同じフォルダにある、説明・状況・依頼フォルダ・結果フォルダ・添付の保管フォルダの名前 |
| `asOf` | 状態を判定した日（そのPCの日付）。期限超過・滞留の日数はこの日で数える |
| `dataSavedAt` | 判定に使ったデータが保存された時刻。依頼の `ifSavedAt` に使う |
| `staleDays` | 滞留とみなす日数（設定の値） |
| `calendar` | 休日。`offDays` は毎週の休みの曜日（0=日 … 6=土）、`holidays` は個別の休日（日付と名前。名前がなければ `null`）。リリースまでの営業日を数えるのに使う。滞留の日数は休みも含めて数える |
| `summary.requiredSteps` / `completedSteps` | 対象外を除き、省略していない手順の数と、そのうち日付が入っている数 |
| `attention` | 対応が要る行（抜け・期限超過・滞留）だけを、急ぐ順に並べたもの |
| `qualityAttention` | 品質の指標が基準値を外れた行。外れた指標を `outOfRange` に持つ |
| `summary.qualityOutOfRange` | 品質の指標が基準値を外れた行の数 |
| `metrics` | いま使っている品質の数字と指標の一覧。項目はチームが設定で決めるので、ここを見て確かめる |
| `thresholds` | 工程ごとの指標の基準値（設定の値） |
| `items` | 開発アイテム・工程・機能の一覧（id と名前）。アーカイブした開発アイテムは `archived` にその日付が入る（していなければ `null`） |
| `records` | 機能 × 工程の1行ずつの記録と状態。アーカイブした開発アイテムの行は `archived: true` |
| `summary.archivedItems` | アーカイブした開発アイテムの数 |

アーカイブは、終わった開発アイテムを普段の画面から隠すことです。記録は消えません。アーカイブした開発アイテムの行は `records` には出ますが、`summary` の件数、`attention`、`qualityAttention` には入りません。

### 1行の記録（`records[]`）

```json
{
  "itemId": "i1", "item": "ITEM-101 受注管理の刷新",
  "functionId": "f1", "parent": null, "function": "受注登録", "release": "2027-01-15",
  "phaseId": "p2", "phase": "内部設計",
  "status": {"code": "stale", "label": "検認待ち（15日）", "ageDays": 15, "attention": true},
  "owner": "佐藤", "ownerSource": "function",
  "due": null, "tickets": ["4588"], "note": "検認者の都合待ち", "na": false,
  "steps": {
    "review":    {"date": "2026-11-16", "rounds": ["2026-11-14", "2026-11-16"], "skipped": false, "skipReason": null},
    "minutes":   {"date": "2026-11-17", "skipped": false, "skipReason": null},
    "circulate": {"date": "2026-11-21", "skipped": false, "skipReason": null},
    "approve":   {"date": null,         "skipped": false, "skipReason": null}
  },
  "links": [{"label": "内部設計書", "target": "\\\\fileserver\\share\\設計\\内部設計書.docx", "kind": "share"}],
  "updated": "2026-11-21",
  "lastChange": {"via": "request", "by": "議事録の取り込み", "source": "\\\\fileserver\\share\\議事録\\2026-12-10_DR.md", "request": "2026-12-10_DR.json", "at": "2026-12-10T04:12:30.000Z"},
  "attachments": [
    {"name": "内部設計レビュー記録.xlsx", "path": "ITEM-101 受注管理の刷新/受注登録/内部設計/20261206-223000_内部設計レビュー記録.xlsx",
     "size": 48213, "sha256": "9f2c…", "added": "2026-12-06T13:30:00.000Z", "by": "sato"}
  ],
  "metrics": {"reviewHours": 3, "findings": 2, "testCases": 30, "bugs": 4, "kloc": 2},
  "quality": [
    {"key": "testDensity", "label": "試験密度", "unit": "件/KLOC", "value": 15, "min": 20, "max": 60, "state": "low"},
    {"key": "bugDensity", "label": "バグ密度", "unit": "件/KLOC", "value": 2, "min": null, "max": 3, "state": "ok"}
  ],
  "qualityJudgement": {"code": "out", "label": "未達", "achieved": 1, "outOfRange": 1, "missing": []}
}
```

- 同じ工程で同じ手順を何回か行ったとき（時間が足りずにレビューを2日に分けた、など）は、`rounds` にすべての回の日付が古い順に入ります。`date` は最後の回の日付で、状態の判定はこの日付を使います。
- `lastChange` は、この行を最後に変えたのが誰で、どこからか。`via` は `screen`（画面で人が変えた。`by` はそのPCの利用者名）か `request`（依頼で変えた。`by`・`source`・`request` は依頼の値と依頼ファイルの名前）。まだ誰も変えていない行は `null`。
- `owner` は、この行の担当、なければ機能の担当、なければ開発アイテムの責任者です。どれから来たかは `ownerSource`（`record` / `function` / `item`）でわかります。
- `links[].kind` は `web`（URL）、`local`（`C:\…`）、`share`（`\\サーバ\共有\…`）のどれかです。
- `attachments` は、その行に添付したファイル（外したものは除く）です。`path` は添付の保管フォルダ（`files.attachments`）からの場所で、区切りは `/` です。
  `sha256` は添付したときの中身のハッシュ値で、いまのファイルと比べれば、変わっていないかを確かめられます。

### 手順と状態の決まり

手順は、レビュー → 議事録 → 回覧 → 検認 の順です。「省略」にした手順は、ないものとして数えます。

| `code` | 表示 | 決まり |
| --- | --- | --- |
| `na` | 対象外 / 全手順省略 | 対象外にした行、またはすべての手順を省略した行 |
| `gap` | 〇〇抜け | 終わっていない手順より後の手順に日付がある |
| `done` | 検認完了 | 省略していない手順すべてに日付がある |
| `overdue` | レビュー期限超過（N日） | どの手順も終わっておらず、レビュー予定日が `asOf` より前（レビューを省略していれば判定しない） |
| `todo` | 〇〇未実施 | どの手順も終わっていない（期限超過ではない） |
| `stale` | 〇〇待ち（N日） | 最後に終わった手順の日から `staleDays` 日を**超えて**、次の手順が終わっていない |
| `wip` | 〇〇待ち | 途中まで終わっていて、滞留ではない |

`attention: true` になるのは `gap`・`overdue`・`stale` で、急ぐ順もこの順です。
同じ種類の中では、日数（`ageDays`）が多いものが先です。

### 品質の数字と指標

品質の数字と指標は、チームが「設定 → 品質の項目」で足したり消したりします。**項目は固定ではありません。** 状況ファイルの `metrics` に、いまの項目が入っています。

`metrics.inputs[]`（数字）

| 項目 | 意味 |
| --- | --- |
| `key` | 項目の id。依頼の `metric` と、`records[].metrics` のキーに使う。名前を変えても変わらない |
| `label` / `unit` | 名前と単位 |
| `integer` | 整数だけを受け付けるか |
| `scope` | `row`：行（機能 × 工程）ごとに入れる。`function`：機能に1つ（例：コード量）で、その機能の全工程で使う |
| `phases` | この数字を使う工程の名前。`null` ならすべての工程。2回目以降の工程（「外部設計（2回目）」）は1回目の名前で判定する |

`metrics.indicators[]`（指標）

| 項目 | 意味 |
| --- | --- |
| `key` / `label` / `unit` | id・名前・単位（分子の単位/分母の単位。％で出すものは `%`） |
| `formula` | 式を文字で書いたもの（例：`(指摘件数 − 修正済み件数) ÷ ページ数`） |
| `numeratorTerms[]` / `denominatorTerms[]` | 分子と分母。`key`（数字の id）と `sign`（`1` は足す、`-1` は引く）の並び |
| `numerator` / `denominator` | 分子と分母が数字1つだけのときの、その id。足し引きがあれば `null` なので `…Terms` を見る |
| `percent` | `true` なら値も基準値も％（100倍した値） |
| `phases` | この指標を使う工程の名前。`null` なら、式の数字を使う工程すべて |
| `skipWhen` | この数字が入っている行では、この指標を出さない（例：ページ数のある行では KLOC あたりの指摘密度を出さない） |

`records[].metrics` には、その行の工程で使う数字だけが入ります（`scope: function` の数字も含む）。

指標は、式の数字がどれもその工程で使う数字で、すべて入っていて、分母が0より大きいときだけ出します。値は小数第2位で丸めます。
`state` は、基準値の下限より小さいと `low`、上限より大きいと `high`、範囲内なら `ok`、基準値がなければ `none` です。引き算で値が0を下回ったときは、上限だけの基準でも `low` にします。

行の判定は `records[].qualityJudgement` に入ります（基準がない行と対象外の行は `null`）。

| `code` | 意味 |
| --- | --- |
| `ok` 達成 | 基準のある指標をすべて満たした |
| `out` 未達 | 1つ以上の指標が基準を外れた（`outOfRange` がその数） |
| `wait` 未判定 | 外れた指標はないが、基準があるのに数字がそろっていない指標がある（`missing` がその名前） |

`summary.qualityJudgement` は、アーカイブを除いた件数です。

足し引き・％・使う工程のある指標は、それに対応する前の版のアプリでは正しく計算されません（最初の数字どうしの割り算になります）。同じデータファイルを使う全員が新しい版にしてから使ってください。
基準値は工程の名前ごとに決めます。2回目以降の工程は、その名前の基準がなければ1回目の基準を使います。

初めの項目（チームが変えていなければこのまま）は次のとおりです。

| 数字 | 単位 | 使う工程 |
| --- | --- | --- |
| `kloc` コード量 | KLOC | 機能に1つ |
| `pages` ページ数 | ページ | 外部設計・内部設計 |
| `reviewHours` レビュー時間 | 時間 | 外部設計・内部設計・コーディング |
| `findings` 指摘件数 | 件 | 外部設計・内部設計・コーディング |
| `testCases` 試験項目数 | 件 | 単体テスト・結合テスト |
| `bugs` バグ件数 | 件 | 単体テスト・結合テスト |

指標は、指摘密度・レビュー工数密度（ページあたり、ページ数のない行では KLOC あたり）、試験密度・バグ密度（KLOC あたり）です。

## 変更を頼む：依頼ファイル

### 置き方

1. `X.inbox\` に、拡張子 `.json` の依頼ファイルを置きます。名前は自由です（例：`2026-12-06-review.json`）。
2. 書きかけを読まれないように、別の名前（例：`…json.tmp`）で書いてから `.json` に名前を変えてください。アプリは、置かれてから2秒たったファイルだけを受け取ります。
3. アプリを開いているPCのどれかが、10秒ごとに依頼を受け取って反映します。同じ依頼を二重に処理することはありません。
4. 終わると、`done\` に依頼（`名前.request.json`）と結果（`名前.result.json`）ができます。同じ名前がすでにあれば、`名前-2` のように番号が付きます。

**アプリを開いている人が誰もいないと、依頼は処理されません。** 依頼はそのまま残り、誰かが開いたときに処理されます。
受け取ったまま10分たっても終わらなかった依頼（アプリが途中で落ちたなど）は、反映済みかもしれないので、もう一度は反映しません。
失敗の結果（`ok: false`）を付けて `done\` に移すので、状況ファイルで確かめて、必要なら置き直してください。

### 依頼の形

```json
{
  "format": "phaseledger-request",
  "version": 1,
  "id": "任意。結果にそのまま返す",
  "by": "任意。依頼した人やプログラムの名前",
  "source": "任意。依頼のもとになったもの（議事録のファイルのパスなど。500文字まで）",
  "ifSavedAt": "任意。状況ファイルの dataSavedAt",
  "dryRun": false,
  "ops": [
    {"op": "setStep", "item": "ITEM-101 受注管理の刷新", "function": "受注登録", "phase": "内部設計", "step": "approve", "date": "2026-12-06"}
  ]
}
```

- **すべて成功したときだけ反映します。** `ops` の1つでも失敗すると、何も変えずに失敗を返します。
- `ifSavedAt` を付けると、状況を読んだあとにデータが変わっていたときは反映しません。状況を見て判断した依頼には付けてください。
- `dryRun: true` にすると、反映はせずに、確かめた結果と変わる内容だけを返します。
- 反映した変更は、画面で人が変えたのと同じように保存されます。同時にほかの人が別の所を変えていても、まとめて保存されます。
- `ops` は1回に500件までです。依頼ファイルの大きさは1MBまでです。

### 対象の指定

行（機能 × 工程）は、開発アイテム・機能・工程の3つで決めます。それぞれ id か名前で指定します。

| 対象 | id で | 名前で |
| --- | --- | --- |
| 開発アイテム | `itemId` | `item` |
| 機能 | `functionId` | `function` |
| 工程 | `phaseId` | `phase` |

名前は、前後の空白を除いて完全に一致するものを探します。同じ名前が2つ以上あるときは失敗するので、id で指定してください。

機能には、親機能（もう1段上のまとまり。例：親機能「受注登録」の下に機能「画面編」「バッチ編」）を付けられます。親機能が違えば同じ名前の機能があってよいので、機能を名前で指すときは `parent`（親機能の名前）を添えると絞り込めます。状況ファイルの `items[].functions[].parent` と `records[].parent` に親機能の名前が入ります（なければ `null`）。

機能には、リリース予定日を1つ付けられます（`addFunction`・`updateFunction` の `release`）。状況ファイルでは `records[].release` にその日付（なければ `null`）、`items[].functions[].release` に `{"date": "2027-01-15", "done": false, "late": false, "daysLeft": 32, "workdaysLeft": 21}` が入ります。`done` はその機能のすべての工程が完了（対象外を除く）していること、`late` はリリース予定日を過ぎても終わっていない工程があることです（アーカイブした開発アイテムでは常に `false`）。`daysLeft` は `asOf` からリリース予定日までの日数（過ぎていれば負）、`workdaysLeft` は `asOf` の翌日からリリース予定日まで（その日を含む）の営業日の数（`calendar` の休みを除く。過ぎていれば 0）です。リリース予定日がなければ `null` です。
id と名前は、状況ファイルの `items` と `records` にあります。

手順（`step`）は `review` / `minutes` / `circulate` / `approve` か、`レビュー` / `議事録` / `回覧` / `検認` で指定します。
日付はすべて `YYYY-MM-DD` です。

### 操作（`op`）の一覧

| `op` | 指定するもの | すること |
| --- | --- | --- |
| `setStep` | 行、`step`、`date`（日付か `null`） | 手順の実施日を入れる。`null` で消す。省略中の手順には入れられない |
| `addStepRound` | 行、`step`、`date` | 同じ手順をもう1回行った日を足す（今の日付は前の回になり、`date` が最後の回になる）。1回目は `setStep` で入れる |
| `setSkip` | 行、`step`、`skipped`（true/false）、`reason`（任意） | 手順を省略にする・やめる |
| `setNa` | 行、`na`（true/false） | 行を対象外にする・戻す |
| `setField` | 行、`field`、`value` | `due`（レビュー予定日）・`ticket`（チケット番号、複数はカンマ区切り）・`owner`（担当）・`note`（備考）を書き換える。`value` が空か `null` なら消す |
| `setMetric` | 行（`scope: function` の数字なら開発アイテム・機能だけ）、`metric`（数字の id か名前）、`value`（数か `null`） | 品質の数字を入れる。`null` で消す。その工程で使わない数字は入れられない |
| `setMetricItem` | `key` か `label`、`unit`・`integer`（true/false）・`scope`（`row` / `function`）・`phases`（工程の名前の配列、`null` ですべて）・`hint`（変えるものだけ） | 品質の数字の項目を足すか変える。入力済みの数字がある項目の `scope` は変えられない |
| `removeMetricItem` | `key` か `label` | 品質の数字の項目を外す。指標で使っている項目と、入力済みの数字がある項目は外せない |
| `setIndicator` | `key` か `label`、`numerator`・`denominator`・`percent`（true/false）・`phases`・`skipWhen`（変えるものだけ） | 指標を足すか変える。新しく足すときは `numerator` と `denominator` が要る |
| `removeIndicator` | `key` か `label` | 指標と、その基準値を外す。入力済みの数字は残る |
| `setThreshold` | `phase`（工程の名前）、`indicator`（指標の key か名前）、`min`・`max`（数か `null`） | 基準値を入れる。渡さなかった側はそのまま、`null` はその側を消す。達成・未達はすぐ判定し直す |
| `addLink` | 行、`target`、`label`（任意） | リンクを足す。同じ場所がすでにあれば何もしない |
| `removeLink` | 行、`target` | リンクを外す |
| `addItem` | `name`、`owner`・`tags`（任意） | 開発アイテムを足す。工程は設定のひな形になる |
| `setArchived` | 開発アイテム、`archived`（true/false） | 開発アイテムをアーカイブする・普段の画面に戻す |
| `addFunction` | 開発アイテム、`name`、`parent`・`owner`・`note`・`release`（任意） | 機能を足す。`parent` は親機能の名前、`release` はリリース予定日（YYYY-MM-DD）。同じ親機能に同じ名前があれば失敗する |
| `updateFunction` | 開発アイテム・機能、`name`・`owner`・`note`・`newParent`・`release`（変えるものだけ） | 機能の名前・担当・備考・親機能・リリース予定日を変える。`newParent` が空か `null` なら親機能を外す。`release` は YYYY-MM-DD、`null` か空ならリリース予定日を消す |
| `setOffDays` | `days`（0=日 … 6=土 の数の配列） | 毎週の休みの曜日を決める。`[]` なら毎日が営業日。すべての曜日は休みにできない |
| `setHoliday` | `date`、`name`（任意） | 1日を休日にする（すでにあれば名前を変える） |
| `removeHoliday` | `date` | 休日を外す |
| `setHolidays` | `year`（数）、`holidays`（`{date, name}` の配列） | その年の休日を、渡した一覧で置き換える。祝日や会社のカレンダーをまるごと入れるときに使う。何度送っても同じ結果になる。`holidays` の日付はすべてその年でなければ失敗する |

休日を入れる例（祝日と年末年始をまとめて入れる。同じ年を送り直せば、その年はその一覧に置き換わる）：

```json
{
  "format": "phaseledger-request", "version": 1, "by": "休日の取り込み",
  "ops": [
    {"op": "setOffDays", "days": [0, 6]},
    {"op": "setHolidays", "year": 2027, "holidays": [
      {"date": "2027-01-01", "name": "元日"}, {"date": "2027-01-11", "name": "成人の日"},
      {"date": "2027-12-29", "name": "年末年始"}, {"date": "2027-12-30", "name": "年末年始"}, {"date": "2027-12-31", "name": "年末年始"}
    ]}
  ]
}
```

品質の項目・指標・基準値を入れる例（外部設計の指摘の消化率を80%以上にする）：

```json
{
  "format": "phaseledger-request", "version": 1, "by": "品質基準の取り込み", "dryRun": true,
  "ops": [
    {"op": "setMetricItem", "key": "fixed", "label": "修正済み件数", "unit": "件", "integer": true, "phases": ["外部設計", "内部設計"]},
    {"op": "setIndicator", "key": "fixRate", "label": "指摘の消化率", "numerator": "fixed", "denominator": "findings", "percent": true},
    {"op": "setIndicator", "key": "openPerPage", "label": "残りの指摘密度", "numerator": [{"key": "findings"}, {"key": "fixed", "sign": -1}], "denominator": "pages"},
    {"op": "setThreshold", "phase": "外部設計", "indicator": "fixRate", "min": 80}
  ]
}
```

- 今の項目・指標・基準値は、状況ファイルの `metrics` と `thresholds` で確かめます。`key` はその `key` です。
- `key` を渡すと、その項目を変えます（`label` も渡せば名前が変わります）。なければその `key` で新しく足します。`label` だけなら名前で探し、なければ新しく足します。**同じ名前の指標が2つある**ことがあるので（例：ページあたりと KLOC あたりの「指摘密度」）、変えるときは `key` で指定してください。
- 操作は上から順に当てるので、前の操作で足した項目を、同じ依頼の後の操作で使えます。
- 式は「分子 ÷ 分母」で、どちらも数字の `key` か名前を1つ、または `{"key", "sign"}` の配列で組みます（`sign` は `1` で足す、`-1` で引く。1つ目は足す）。文字で書いた式は受け付けません。
- `percent` を変えると、入っている基準値も100倍・100分の1に直します。`percent: true` の指標の基準値は％で入れます（80%なら `80`）。
- 工程は、回数（「（2回目）」）を付けない名前で指定します。
- 基準値を変えると、全員の画面で達成・未達が変わります。**先に `dryRun` で変わる内容を人に見せ、確かめてもらってから反映してください。** もとにした基準表などがあれば `source` に入れてください。

添付ファイルは、依頼では足せません。人が画面で添付してください（エビデンスとして、誰がいつ入れたかを残すため）。

削除（開発アイテム・機能・工程を消すこと）は、依頼ではできません。消すときは人が画面で行ってください。画面での削除は Ctrl+Z で戻せます。

行を変えた操作では、その行の「最終更新」が今日になります。

### 結果の形

```json
{
  "format": "phaseledger-result",
  "version": 1,
  "id": "依頼の id",
  "by": "依頼の by",
  "source": "依頼の source",
  "request": "2026-12-06-review.json",
  "processedAt": "2026-12-06T13:08:57.319Z",
  "ok": true,
  "dryRun": false,
  "saved": true,
  "savedAt": "2026-12-06T13:08:58.120Z",
  "changes": [
    {"index": 0, "op": "setStep", "where": "ITEM-101 受注管理の刷新 / 受注登録 / 内部設計",
     "itemId": "i1", "functionId": "f1", "phaseId": "p2", "field": "steps.approve", "before": null, "after": "2026-12-06"}
  ],
  "errors": []
}
```

| 項目 | 意味 |
| --- | --- |
| `ok` | すべての操作が通ったか。`false` のときは何も変えていない |
| `saved` | データファイルに書き込めたか。`ok` でも `false` のときは `note` に理由があり、アプリが保存を続ける |
| `changes` | 実際に変わった所（変わらなかった操作は入らない）。行（機能 × 工程）の変更には、その行の `itemId`・`functionId`・`phaseId` が付く |
| `errors` | 失敗した操作。`index` は `ops` の何番目か（0から） |

結果は `done\` に残り、アプリの「その他 → 依頼の反映履歴」で、いつ・誰の依頼で・何をもとに・どの行の何が変わったかを見られます。依頼で変えた行には、詳細パネルの下に「依頼で更新」と `source` のファイル名が出ます。議事録などから依頼を作るときは、`by` に依頼元の名前、`source` に議事録の場所を入れてください。あとから人が「この予定日はどの議事録で決まったか」をたどれます。

## 参考：データファイル `X.json` の形

ふだんは状況ファイルを読んでください。データファイルには判定した状態が入っておらず、形も変わることがあります。
**データファイルには書き込まないでください。** 同時に開いている人の保存とぶつかり、変更が消えることがあります。変更は依頼で頼んでください。

```text
version: 1
savedAt: 保存した時刻
settings:
  phases: [{id, name}]        新しい開発アイテムに最初に入る工程
  staleDays: 滞留とみなす日数
  redmineUrl: チケットのURLの前半
  quality: {                    なければ初めの項目を使う
    inputs: [{id, label, unit, int, scope: row|function, phases?: [工程の名前]}],
    indicators: [{id, label, num, den, numMore?: [{id, sign: 1|-1}], denMore?, percent?, phases?: [工程の名前], skipWhen?}],
    thresholds: {<工程の名前>: {<指標の id>: {min?, max?}}}}
items: [
  {id, name, owner, tags: [文字列],
   archived?: 日付            アーカイブした日。普段の画面から隠す（記録は残り、分析には含める）
   phases: [{id, name}],       この開発アイテムが通る工程（並び順どおり）
   functions: [
     {id, group?, name, owner, note, metrics?: {<scope: function の数字の id>: 数},
                               group は親機能の名前（任意）。同じ親機能の機能はまとめて表示する
      cells: {                 工程の id ごとの記録。まだ何もしていない工程はない
        <工程の id>: {
          na, steps: {review, minutes, circulate, approve}（日付か空）,
          skipped: {手順: true}, skipReasons: {手順: 理由},
          prior?: {手順: [日付]}   同じ手順の前の回の日付（古い順。最後の回は steps に入る）
          due, ticket, owner, note, links: [{label?, target}], updated,
          lastChange?: {via: screen|request, by?, source?, request?, at}   最後に変えたのは誰で、どこからか
          metrics?: {<数字の id>: 数},
          files?: [{id, name, path, size, sha256, added, by?, removed?, removedBy?}]
                                 添付。外したものも removed を付けて残る
        }}}]}]
```
