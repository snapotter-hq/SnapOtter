---
description: "Извлечение дорожки субтитров из видео в виде файла SRT, WebVTT или ASS."
i18n_source_hash: 5af4dad67936
i18n_provenance: machine
i18n_output_hash: f664a7780b80
i18n_hash_version: 2
---

# Извлечь субтитры {#extract-subtitles}

Извлечение встроенной дорожки субтитров из контейнера видео и её загрузка в виде файла SRT, WebVTT или ASS.

## Конечная точка API {#api-endpoint}

`POST /api/v1/tools/video/extract-subtitles`

Принимает multipart form data с файлом видео и необязательной JSON-строкой `settings`.

## Параметры {#parameters}

| Название | Тип | По умолчанию | Описание |
|------|------|---------|-------------|
| `format` | string | `"srt"` | Выходной формат: `srt`, `vtt` (WebVTT) или `ass` |

Извлекается первая дорожка субтитров, найденная в контейнере видео.

## Пример запроса {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/extract-subtitles \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"format":"vtt"}'
```

## Пример ответа {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip.vtt",
  "originalSize": 12500000,
  "processedSize": 4500
}
```

## Примечания {#notes}

- Видео должно содержать встроенную дорожку субтитров. Если дорожка субтитров не найдена, запрос возвращает ошибку 400.
- Если у видео несколько дорожек субтитров, извлекается первая.
- Текстовые дорожки (SubRip, ASS, mov_text, WebVTT) конвертируются в любой из трёх выходных форматов. При конвертации дорожки ASS в SRT или WebVTT теряются её позиционирование и эффекты.
- Дорожки на основе изображений (Blu-ray PGS, DVD VobSub) нельзя превратить в текст без OCR, для них возвращается ошибка 422.
