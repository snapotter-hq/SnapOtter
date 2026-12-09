---
description: "從 CSV 或 JSON 資料建立長條圖、折線圖或圓餅圖。"
i18n_source_hash: 91941b1e86f7
i18n_provenance: machine
i18n_output_hash: 39e6c1335885
i18n_hash_version: 2
---

# 圖表製作 {#chart-maker}

從 CSV 或 JSON 資料建立長條圖、折線圖或圓餅圖。回傳所繪製圖表的 PNG 影像。

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/files/chart-maker`

接受包含一個 CSV 或 JSON 檔案以及一個 JSON `settings` 欄位的 multipart form data。

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| kind | string | No | `"bar"` | 圖表類型：`bar`、`line`、`pie` |
| title | string | No | - | 圖表標題（最多 120 個字元） |
| width | integer | No | `960` | 圖表寬度（像素）（320-2048） |
| height | integer | No | `540` | 圖表高度（像素）（240-1536） |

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

- 上傳 `.csv` 或 `.json` 檔案。資料格式會從檔案內容讀取，因此名為 `.json` 的 CSV 檔案仍會被解析。
- 數值欄是列中超過一半含有數字的最右側欄。最右側的欄若含負值會被略過，因為圖表值不能為負。
- 標籤欄是列中超過一半不含數字的最左側欄。
- 當所有欄都是數值時，第一欄用於標籤，最後一欄用於數值。
- 單欄數字會以編號 1、2、3 的列繪製圖表。
- 當第一列沒有任何儲存格是數字時，該列會被視為標題列。
- JSON 輸入可以是物件陣列（有 `label` 和 `value` 時使用它們，否則依 CSV 的方式偵測欄）、名稱對應數值的物件，或包在單一屬性中的陣列，例如 `{"data": [...]}`。
- 為了顯示而寫的數字，例如 `"1,200"` 和 `$40`，會以數字讀取。
- 預設最多 100 個資料點，可透過 `MAX_CHART_DATA_POINTS` 提高（0 表示取消上限）。所有值都必須為零或以上。
- 無論輸入格式為何，輸出一律為 PNG 影像。
