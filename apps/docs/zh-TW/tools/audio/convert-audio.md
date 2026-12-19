---
description: "在 MP3、WAV、OGG、FLAC 與 M4A 格式之間轉換音訊，或轉換至目標檔案大小。"
i18n_source_hash: 181f374ac8f1
i18n_provenance: human
i18n_output_hash: 88aa78f66007
i18n_hash_version: 2
---

# 轉換音訊 {#convert-audio}

在 MP3、WAV、OGG、FLAC 與 M4A 等常見格式之間轉換音訊檔案，可設定輸出位元率與取樣率；也可以壓縮至目標檔案大小，讓結果符合上傳限制。

## API 端點 {#api-endpoint}

`POST /api/v1/tools/audio/convert-audio`

接受包含一個音訊檔案與一個 JSON `settings` 欄位的 multipart form data。

## 參數 {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| format | string | No | `"mp3"` | 輸出格式：`mp3`、`wav`、`ogg`、`flac`、`m4a` |
| mode | string | No | `"bitrate"` | 轉換模式：`bitrate` 或 `targetSize` |
| bitrateKbps | integer | No | `192` | 輸出位元率（kbps）（32 至 320）。模式為 `bitrate` 時使用 |
| targetSizeKb | number | No | - | 目標檔案大小（KB）（1 KB = 1000 位元組）。模式為 `targetSize` 時必填。只有 `mp3` 與 `m4a` 能符合 |
| sampleRate | integer | No | 原始取樣率 | 輸出取樣率（Hz）：`8000`、`16000`、`22050`、`32000`、`44100`、`48000` 或 `96000`。96000 適用於 mp3 以外的格式；mp3 最高為 48000。省略則保留原始取樣率 |

## 範例請求 {#example-request}

轉換為 192 kbps 的 MP3：

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/convert-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.mp3" \
  -F 'settings={"format": "mp3", "bitrateKbps": 192, "sampleRate": 44100}'
```

壓縮至 5 MB 目標：

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/convert-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.wav" \
  -F 'settings={"format": "mp3", "mode": "targetSize", "targetSizeKb": 5000}'
```

## 範例回應 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/audio.mp3",
  "originalSize": 4500000,
  "processedSize": 2800000
}
```

## 附註 {#notes}

- 支援的輸入格式包含 MP3、WAV、OGG、FLAC、AAC、M4A、WMA、AIFF 與 OPUS。
- 位元率只適用於有損格式（MP3、OGG、M4A）。像 WAV 與 FLAC 這類無損格式會忽略此設定。
- MP3 輸出支援最高 48000 Hz 的取樣率。96000 Hz 選項只適用於 WAV、OGG、FLAC 與 M4A。
- MP3 位元率的上限取決於取樣率：8000 Hz 時最高 64 kbps，16000 或 22050 Hz 時最高 160 kbps。超過上限的請求會被拒絕，而不會被默默調低。
- 輸出檔名會保留原始名稱並換上新的副檔名。
- 在 `targetSize` 模式下，工具會依目標與偵測到的音訊長度計算固定位元率，讓輸出維持在目標或以下。工作結果會附加 `targetKb`、`targetMet: true` 以及所選的 `bitrateKbps`。
- 目標模式需要 `mp3` 或 `m4a` 輸出：它們是大小會隨位元率變動的固定位元率編碼器。`wav`、`flac` 與 `ogg` 會以 `AUDIO_TARGET_FORMAT_UNSUPPORTED` 拒絕。
- 目標模式不會低於 32 kbps。在此下限下，對片段而言過小的目標會以 `AUDIO_TARGET_UNREACHABLE` 拒絕，並在訊息中說明音訊能達到的最小大小。若無法偵測長度，請求會以 `AUDIO_DURATION_UNKNOWN` 失敗。
- 在 MP3 目標模式下，輸出取樣率較低時，計算出的位元率會降至該格式的上限（8000 Hz 時 64 kbps，16000 或 22050 Hz 時 160 kbps）。此時檔案只會更小。
