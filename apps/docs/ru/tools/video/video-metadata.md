---
description: "Удаление метаданных из видео и отчёт о найденном."
i18n_source_hash: 9c0af022032a
i18n_provenance: machine
i18n_output_hash: cfdff78a3030
i18n_hash_version: 2
---

# Очистка метаданных видео {#clean-video-metadata}

Удаление метаданных (даты создания, координат GPS, модели камеры, тегов программного обеспечения и т. д.) из видео и отчёт о том, что было удалено.

## Конечная точка API {#api-endpoint}

`POST /api/v1/tools/video/video-metadata`

Принимает multipart form data с файлом видео. У этого инструмента нет настраиваемых параметров.

## Параметры {#parameters}

У этого инструмента нет параметров. Он удаляет все метаданные из контейнера видео.

## Пример запроса {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/video-metadata \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4"
```

## Пример ответа {#example-response}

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

## Примечания {#notes}

- `metadata.removed` перечисляет имена удалённых тегов контейнера. Значения не возвращаются. Пустой массив означает, что ничего не было удалено.
- Удаляемые метаданные включают отметки времени создания, данные GPS/местоположения, сведения о камере/устройстве и теги программного обеспечения.
- Видео- и аудиопотоки копируются без перекодирования, поэтому потери качества нет.
- Полезно для конфиденциальности перед публичным распространением видео.
