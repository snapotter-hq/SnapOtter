---
description: "使用 AI 模糊背景，同時保持主體清晰。"
i18n_source_hash: b48c76c97662
i18n_provenance: human
i18n_output_hash: a95d6bdae650
i18n_hash_version: 2
---

# 模糊背景 {#blur-background}

模糊影像背景，同時保持主體清晰。AI 模型會分離主體、對原始背景套用模糊，並將清晰的主體合成於上層。

## API 端點 {#api-endpoint}

`POST /api/v1/tools/image/blur-background`

接受包含影像檔案及 JSON `settings` 欄位的 multipart form data。

## 參數 {#parameters}

| 參數 | 型別 | 必填 | 預設值 | 說明 |
|-----------|------|----------|---------|-------------|
| intensity | integer | 否 | `50` | 模糊強度（1-100） |
| feather | integer | 否 | `0` | 邊緣羽化半徑（0-20） |
| format | string | 否 | `"png"` | 輸出格式：`png` 或 `webp` |

## 範例請求 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/blur-background \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"intensity": 75, "feather": 3}'
```

## 範例回應 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

可透過 SSE 在 `GET /api/v1/jobs/{jobId}/progress` 追蹤進度。當工作完成時，SSE 串流會發出帶有下載 URL 的 `completed` 事件。

## 注意事項 {#notes}

- 這是一個 AI 驅動的工具，會回傳 `202 Accepted` 並以非同步方式處理。請連線至 SSE 端點以接收進度更新與最終結果。
- 需要安裝 **background-removal** 功能套件。若套件不可用，會回傳 `409`。
- 較高的強度值會產生更強的模糊效果。超過 80 的值會產生明顯的散景般的主體分離感。
- HEIC、RAW、PSD 及 SVG 輸入會在處理前自動解碼。
