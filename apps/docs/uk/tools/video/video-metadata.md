---
description: "Видаляє метадані з відео та повідомляє, що було знайдено."
i18n_source_hash: 9c0af022032a
i18n_provenance: machine
i18n_output_hash: d1da3d4f8c1d
i18n_hash_version: 2
---

# Очищення метаданих відео {#clean-video-metadata}

Видаляє метадані (дата створення, GPS-координати, модель камери, теги програмного забезпечення тощо) з відео та повідомляє, що було видалено.

## Кінцева точка API {#api-endpoint}

`POST /api/v1/tools/video/video-metadata`

Приймає дані форми multipart із відеофайлом. Цей інструмент не має налаштувань.

## Параметри {#parameters}

Цей інструмент не має параметрів. Він видаляє всі метадані з відеоконтейнера.

## Приклад запиту {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/video-metadata \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4"
```

## Приклад відповіді {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip_clean.mp4",
  "originalSize": 12500000,
  "processedSize": 12480000,
  "metadata": {
    "container": "mov,mp4,m4a,3gp,3g2,mj2",
    "durationS": 42.5,
    "bitrateKbps": 2350,
    "streams": [
      { "type": "video", "codec": "h264", "width": 1920, "height": 1080 },
      { "type": "audio", "codec": "aac", "sampleRate": 48000 }
    ],
    "removed": ["title", "comment", "location", "creation_time"]
  }
}
```

## Примітки {#notes}

- `metadata.removed` перелічує назви тегів контейнера, які було видалено. Значення не повертаються. Порожній масив означає, що нічого не видалено.
- Видалені метадані включають мітки часу створення, дані GPS/розташування, інформацію про камеру/пристрій і теги програмного забезпечення.
- Відео- та аудіопотоки копіюються без перекодування, тому втрати якості немає.
- Корисно для приватності перед публічним поширенням відео.
