---
description: "使用純色橫條、模糊填充或裁切，將影片調整為社群媒體長寬比。"
i18n_source_hash: 85ecab94a80b
i18n_provenance: machine
i18n_output_hash: 39e8ef367bbd
i18n_hash_version: 2
---

# 長寬比填充 {#aspect-pad}

將影片調整為目標長寬比。工具可以加上純色橫條、以影片的模糊副本填滿多餘空間，或將畫面裁切為目標形狀。

## API 端點 {#api-endpoint}

`POST /api/v1/tools/video/aspect-pad`

接受包含影片檔案與 JSON `settings` 欄位的 multipart 表單資料。

## 參數 {#parameters}

| 參數 | 類型 | 必填 | 預設值 | 說明 |
|-----------|------|----------|---------|-------------|
| target | string | 否 | `"9:16"` | 目標長寬比：`16:9`、`9:16`、`1:1`、`4:5`、`4:3`、`3:4` 或 `custom` |
| ratioW | integer | 否 | `1` | 自訂比例寬度（1-100），當 `target` 為 `custom` 時使用 |
| ratioH | integer | 否 | `1` | 自訂比例高度（1-100），當 `target` 為 `custom` 時使用 |
| fill | string | 否 | `"pad"` | 達到目標比例的方式：`pad`、`blur` 或 `crop` |
| color | string | 否 | `"#000000"` | 當 `fill` 為 `pad` 時，填充橫條的十六進位色碼（例如 `"#000000"` 代表黑色） |
| blur | number | 否 | `20` | 當 `fill` 為 `blur` 時，背景的高斯模糊 sigma（2-50） |

## 預設與填充模式 {#presets-and-fill-modes}

四個預設涵蓋常見的社群媒體格式。輸出會保留來源解析度，因此畫布會圍繞影片擴張（或裁切），而不是以固定像素尺寸算繪。

| 預設 | 常見用途 |
|--------|-------------|
| `9:16` | Reels、TikTok、Shorts、限時動態 |
| `4:5` | Instagram 動態貼文 |
| `1:1` | 方形動態貼文 |
| `16:9` | YouTube 及其他橫向影片 |

若為其他形狀，請將 `target` 設為 `custom`，並以 1 到 100 的整數傳入 `ratioW` 與 `ratioH`。例如 `ratioW: 21` 與 `ratioH: 9` 會產生 21:9 超寬畫面。

`fill` 設定決定影片與目標比例之間的空間如何處理：

| 模式 | 結果 |
|------|--------|
| `pad` | 讓畫面維持原始大小，並在周圍加上 `color` 顏色的純色橫條。 |
| `blur` | 讓畫面維持原始大小，疊在影片的模糊放大副本上。`blur` 設定模糊強度，範圍為 2 到 50。 |
| `crop` | 放大影片以覆蓋目標形狀，並裁掉超出的部分。畫布是能容納在來源內的最大目標比例，因此裁切永遠不會放大影片。 |

例如，要將橫向片段裁切為 Instagram 動態貼文：

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/aspect-pad \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"target": "4:5", "fill": "crop"}'
```

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/aspect-pad \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"target": "1:1", "color": "#ffffff"}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip.mp4",
  "originalSize": 12500000,
  "processedSize": 13200000
}
```

## 注意事項 {#notes}

- 若來源已符合目標比例，就沒有需要加上的橫條，輸出會保留來源尺寸。
- 垂直/直向的社群媒體格式（TikTok、Reels、Shorts）請使用 `9:16`，Instagram 動態貼文請使用 `4:5`，它比 1:1 提供更多縱向空間，又不需要完整 Reel 的高度。
- 音訊軌會直接複製而不重新編碼，輸出會保留輸入容器。
- 若想使用模糊填充而非純色，請將 `fill` 設為 `blur`。
