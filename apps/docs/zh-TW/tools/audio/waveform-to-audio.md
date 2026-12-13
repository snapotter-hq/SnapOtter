---
description: "從波形圖片重建音訊包絡。"
i18n_source_hash: eaf78e23892e
i18n_provenance: machine
i18n_output_hash: ae8085bf835d
i18n_hash_version: 2
---

# 波形轉音訊 {#waveform-to-audio}

把波形圖片變回聲音。結果跟隨圖片的振幅包絡，而不是原始錄音。波形圖片保留隨時間的響度，遺失原始相位與頻率內容，因此這個工具寫入由該包絡塑形的新音調或雜訊。

## API 端點 {#api-endpoint}

`POST /api/v1/tools/audio/waveform-to-audio`

接受包含圖片檔案與 JSON `settings` 欄位的 multipart 表單資料。

## 參數 {#parameters}

| 參數 | 類型 | 必需 | 預設值 | 說明 |
|-----------|------|----------|---------|-------------|
| duration | number | 否 | `5` | 輸出長度，單位為秒（0.5 到 120） |
| carrier | string | 否 | `"tone"` | `tone` 或 `noise`，即包絡塑形的訊號 |
| frequency | number | 否 | `220` | 音調頻率，單位為 Hz（40 到 12000），雜訊時忽略 |
| gainDb | number | 否 | `0` | 增益，單位為 dB（-30 到 24） |
| channelMode | string | 否 | `"mono"` | `mono` 讀取一個波形；`stereo` 讀取上下兩個波形，上方為左，下方為右 |

## 請求範例 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/waveform-to-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@waveform.png" \
  -F 'settings={"duration": 8, "carrier": "tone", "frequency": 180, "gainDb": -3}'
```

## 回應範例 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/waveform_waveform.wav",
  "originalSize": 180000,
  "processedSize": 705644
}
```

## 說明 {#notes}

- 工具把墨跡最多的列當作基準線，為圖片的每一欄取一個振幅，再把這些欄鋪開到輸出長度上。
- 純色背景效果最好；背景色從圖片四角讀取。沒有可讀波形的圖片會回傳 400，而不是產生靜音檔案。
- 輸出始終是 44.1 kHz 的 16 位元 PCM WAV。單聲道為一個聲道；立體聲需要上下兩個波形。
- 這是把圖片可聽化，不是還原。需要原始聲音時請使用原始音訊檔案。
