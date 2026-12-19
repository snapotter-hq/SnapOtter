---
description: "使用 Demucs 將歌曲分離為人聲、鼓、貝斯與其他音軌，以獨立檔案的形式打包在 ZIP 中。"
i18n_source_hash: 8b70b6e6b39f
i18n_provenance: machine
i18n_output_hash: 34487c77c9e2
i18n_hash_version: 2
---

# 音軌分離 {#stem-separation}

將歌曲分離為可用於重新混音、取樣或伴唱的音軌。雙音軌模式會提供人聲與其餘所有部分（清唱與伴奏）。四音軌模式會提供鼓、貝斯、其他與人聲。分離在您的伺服器上使用 Demucs 執行，因此音訊始終不會離開您的網路。

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/audio/stem-separation`

接受包含一個音訊檔案與選用 `settings` JSON 字串的 multipart form data。

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| mode | string | No | `"two-stem"` | `two-stem` 會回傳 `vocals` 與 `accompaniment`。`four-stem` 會回傳 `drums`、`bass`、`other` 與 `vocals`。 |
| model | string | No | `"htdemucs"` | `htdemucs` 是標準模型。`htdemucs_ft` 會執行四個微調模型，耗時約為四倍，分離效果略為乾淨。 |
| outputFormat | string | No | `"mp3"` | 每個音軌的格式：`mp3`（320 kbps）、`wav`（16 位元）或 `flac`（16 位元）。 |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/stem-separation \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@song.mp3" \
  -F 'settings={"mode": "four-stem", "outputFormat": "wav"}'
```

## Example Response {#example-response}

這是一個非同步工具。API 會立即回傳 `202 Accepted`：

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

透過 `GET /api/v1/jobs/{jobId}/progress` 的 SSE 追蹤進度。當工作完成時，SSE 串流會傳遞包含 `downloadUrl` 的最終結果。下載內容是名為 `<file>_stems.zip` 的 ZIP，每個音軌對應一個檔案，例如 `song_vocals.wav` 與 `song_drums.wav`。工作結果會在 `resultPayload.stems` 中列出各音軌的名稱。

## Notes {#notes}

- 需要安裝 **stem-separation** 功能套件包。若套件包無法使用，會回傳 `409` 並帶有代碼 `FEATURE_NOT_INSTALLED`、缺少的 `feature`、`featureName` 以及 `estimatedSize`。該套件包約 2-3 GB，包含兩個模型的權重，因此請求時不會下載任何內容。
- 在 CPU 上分離較慢：預計耗時為歌曲長度的數倍，使用 `htdemucs_ft` 時約為其四倍。NVIDIA GPU 可大幅加速。
- 伺服器能解碼的輸入都可以使用。分離本身以 44.1 kHz 立體聲執行，因此單聲道來源會在每個分軌中得到兩個相同的聲道。接著每個分軌會重新取樣回來源檔案的取樣率（MP3 分軌最高為 48 kHz）。
- 超過 `STEM_MAX_DURATION_S`（預設 20 分鐘）的曲目會回傳 `400`，因為模型會在記憶體中多次保存整首曲目。只有在容器記憶體充足時，才應調高此值，或設為 0 以取消限制。
- 音軌中可能帶有其他樂器的微弱痕跡。這是模型的運作方式，不是檔案的錯誤。
- 音軌分離一律在本機 AI 輔助程序中執行，不會轉交給遠端 AI 工作程序。
