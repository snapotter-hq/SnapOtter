---
description: "透過產生新的中間影格來提高影片影格率。"
i18n_source_hash: 2c574cf3a950
i18n_provenance: machine
i18n_output_hash: 71040391f43e
i18n_hash_version: 2
---

# 影片補幀 {#interpolate-video}

透過動作估計產生新的中間影格來提高影片影格率。30 fps 的片段會變成真正的 60 fps，而不是把每個影格複製一次。這會大量佔用 CPU，比[變更影格率](/zh-TW/tools/video/change-fps)慢得多。

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/video/interpolate-video`

接受包含影片檔案和 JSON `settings` 欄位的 multipart 表單資料。

## Parameters {#parameters}

| 參數 | 類型 | 必填 | 預設 | 說明 |
|-----------|------|----------|---------|-------------|
| mode | string | No | `fps` | `fps` 設定絕對目標影格率。`multiplier` 乘以來源影格率 |
| fps | number | No | `60` | 目標影格率（1-240），當 `mode` 為 `fps` 時使用 |
| multiplier | number | No | `2` | 來源影格率倍數，`2` 或 `4`，當 `mode` 為 `multiplier` 時使用 |
| quality | string | No | `standard` | `standard` 或 `high`。`high` 會擴大動作搜尋範圍，CPU 開銷明顯更高 |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/interpolate-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"mode": "multiplier", "multiplier": 2}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip_interpolated.mp4",
  "originalSize": 12500000,
  "processedSize": 18400000
}
```

## Notes {#notes}

- 輸出保留來源的容器和音訊。音訊軌直接複製，長度與同步都不會改變。
- 動作估計在遮擋和快速剪接處容易吃力，邊緣可能被抹開。`high` 品質會搜尋得更廣，但無法消除這點。
- 倍數模式需要能讀出來源影格率。缺少影格率或影格率為 `0/0` 的檔案會回傳 400，並要求改用目標影格率。
- 此工具以長工作執行，十分鐘的 1080p 片段以 2x 目標補幀可能要好幾分鐘。
