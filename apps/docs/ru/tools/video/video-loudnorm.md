---
description: "Нормализация громкости аудио видео до цели стриминга -16 LUFS."
i18n_source_hash: 29e0d52b3f79
i18n_provenance: human
i18n_output_hash: 2f959a54a3a6
---

# Нормализация звука видео {#normalize-audio}

Нормализуйте громкость аудио видео до -16 LUFS, целевого уровня для стриминга и подкастов, с измерением громкости по EBU R128.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/video/video-loudnorm`

Принимает multipart form data с файлом видео. У этого инструмента нет настраиваемых параметров.

## Parameters {#parameters}

У этого инструмента нет параметров. Он применяет нормализацию громкости EBU R128 на уровне -16 LUFS к аудиодорожке.

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/video-loudnorm \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4"
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip.mp4",
  "originalSize": 12500000,
  "processedSize": 12500000
}
```

## Notes {#notes}

- Использует фильтр `loudnorm` из FFmpeg с целевой интегральной громкостью -16 LUFS, истинным пиком -1.5 dBTP и диапазоном громкости 11 LU. EBU R128 служит измерением громкости, а -16 LUFS является целью для стриминга и подкастов.
- Частота дискретизации исходного аудио сохраняется в выходном файле.
- Если у видео нет аудиодорожки, запрос возвращает ошибку 400.
