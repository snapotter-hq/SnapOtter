---
description: "CSV または JSON データから棒グラフ、折れ線グラフ、円グラフを作成します。"
i18n_source_hash: 91941b1e86f7
i18n_provenance: machine
i18n_output_hash: 95d9edd637af
i18n_hash_version: 2
---

# Chart Maker {#chart-maker}

CSV または JSON データから棒グラフ、折れ線グラフ、円グラフを作成します。描画されたグラフの PNG 画像を返します。

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/files/chart-maker`

CSV または JSON ファイルと JSON `settings` フィールドを含む multipart フォームデータを受け付けます。

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| kind | string | No | `"bar"` | グラフの種類: `bar`、`line`、`pie` |
| title | string | No | - | グラフのタイトル（最大 120 文字） |
| width | integer | No | `960` | グラフの幅（ピクセル、320〜2048） |
| height | integer | No | `540` | グラフの高さ（ピクセル、240〜1536） |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/chart-maker \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@sales.csv" \
  -F 'settings={"kind": "line", "title": "Monthly Sales", "width": 960, "height": 540}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/sales_chart.png",
  "originalSize": 1024,
  "processedSize": 48500
}
```

## Notes {#notes}

- `.csv` または `.json` ファイルをアップロードします。データ形式はファイルの内容から読み取られるため、`.json` という名前の CSV ファイルも読み込まれます。
- 値の列は、行の半数以上に数値が含まれる最も右の列です。右端の列に負の値がある場合はスキップされます。グラフの値は負にできないためです。
- ラベルの列は、行の半数以上に数値が含まれない最も左の列です。
- すべての列が数値の場合、最初の列がラベルに、最後の列が値に使用されます。
- 数値のみの単一列は、行に 1、2、3 の番号を付けてグラフ化されます。
- どのセルにも数値がない場合、最初の行はヘッダーとして扱われます。
- JSON 入力は、オブジェクトの配列（`label` と `value` があればそれを使用し、なければ CSV と同じ方法で列を検出します）、名前から数値へのオブジェクト、または `{"data": [...]}` のように 1 つのプロパティでラップされた配列を使用できます。
- `"1,200"` や `$40` のように表示用に書かれた数値も、数値として読み取られます。
- 既定では最大 100 個のデータポイントです。`MAX_CHART_DATA_POINTS` で増やせます（0 で上限なし）。すべての値は 0 以上である必要があります。
- 入力形式にかかわらず、出力は常に PNG 画像です。
