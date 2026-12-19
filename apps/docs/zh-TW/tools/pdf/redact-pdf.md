---
description: "從 PDF 中永久移除文字或你繪製的任意區域（經驗證的真實塗黑）。"
i18n_source_hash: 786c1fd9f36e
i18n_provenance: machine
i18n_output_hash: 4e66b6ddc010
i18n_hash_version: 2
---

# 塗黑 PDF {#redact-pdf}

使用經驗證的真實塗黑，從 PDF 中永久移除指定的文字，或你標記的頁面上的任意區域。被塗黑的內容會從檔案中完全移除，而不僅僅是以黑框覆蓋。

在應用程式中，點選 **Draw areas** 開啟頁面，並在所有需要移除的內容上拖曳出方框：文字、圖片、掃描內容、簽名。拖曳方框可移動它，拖曳其角落可調整大小。標記的區域一次只作用於一個檔案。

## API 端點 {#api-endpoint}

`POST /api/v1/tools/pdf/redact-pdf`

接受包含 PDF 檔案與 JSON `settings` 欄位的 multipart 表單資料。

## 參數 {#parameters}

| 參數 | 類型 | 必填 | 預設值 | 說明 |
|-----------|------|----------|---------|-------------|
| terms | string[] | 二選一：`terms` 或 `areas` | `[]` | 要塗黑的文字字串（最多 50 個詞，每個最多 200 個字元） |
| areas | object[] | 二選一：`terms` 或 `areas` | `[]` | 要塗黑的區域，最多 200 個。每個區域為 `{page, x, y, w, h}`：`page` 從 0 開始，`x`、`y`、`w`、`h` 是依頁面顯示效果計算的比例（原點在左上角，已套用頁面旋轉與裁切框） |
| fill | string | 否 | `"black"` | 留下的方框顏色：`black` 或 `white` |
| caseSensitive | boolean | 否 | `false` | 比對是否區分大小寫 |

## 範例請求 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/redact-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"terms": ["John Doe", "555-0123"], "caseSensitive": false}'
```

依位置塗黑一個區域（這裡是第 1 頁頂端附近的一個方框）：

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/redact-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"areas": [{"page": 0, "x": 0.1, "y": 0.08, "w": 0.35, "h": 0.04}], "fill": "black"}'
```

## 範例回應 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract.pdf",
  "originalSize": 245000,
  "processedSize": 243000,
  "found": 7,
  "areas": 1
}
```

## 注意事項 {#notes}

- 接受的輸入格式：`.pdf`。
- 這是一個快速（同步）工具，會直接回傳結果。
- 這會執行真實塗黑：比對到的文字會從 PDF 內容串流中移除，而不僅是在視覺上遮蔽。
- 回應中的 `found` 欄位表示有多少處詞被塗黑；`areas` 表示套用了多少個區域。
- 區域下的文字與圖片內容都會被移除：區域內的文字會從頁面刪除，該處的圖片像素會被清空。結果會被重新開啟並檢查，如果區域內仍有任何文字可被擷取，請求就會失敗。
- 你在單一請求中最多可塗黑 50 個詞和 200 個區域。請求至少需要二者之一。
