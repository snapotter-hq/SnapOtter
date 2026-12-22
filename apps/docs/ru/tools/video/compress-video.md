---
description: "Уменьшение размера файла видео с контролем качества или до целевого размера файла."
i18n_source_hash: 6716a522c29c
i18n_provenance: human
i18n_output_hash: 42bd5ede751f
i18n_hash_version: 2
---

# Сжатие видео {#compress-video}

Уменьшайте размер видеофайлов с настраиваемой степенью сжатия и необязательным понижением разрешения или сжимайте до целевого размера файла, чтобы результат уложился в лимит загрузки.

## Конечная точка API {#api-endpoint}

`POST /api/v1/tools/video/compress-video`

Принимает multipart form data с файлом видео и полем JSON `settings`. Это асинхронная конечная точка: она сразу возвращает `202 Accepted`, а прогресс передаётся через SSE по адресу `GET /api/v1/jobs/{jobId}/progress`.

## Параметры {#parameters}

| Параметр | Тип | Обязательный | По умолчанию | Описание |
|-----------|------|----------|---------|-------------|
| mode | string | Нет | `"quality"` | Режим сжатия: `quality` или `targetSize` |
| quality | string | Нет | `"balanced"` | Степень сжатия: `light`, `balanced`, `strong`. Используется, когда режим `quality` |
| resolution | string | Нет | `"original"` | Выходное разрешение: `original`, `1080p`, `720p`, `480p` |
| targetSizeKb | number | Нет | - | Целевой размер файла в КБ (1 КБ = 1000 байт). Обязателен в режиме `targetSize` |

## Пример запроса {#example-request}

Сжать с уровнем качества и разрешением:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/compress-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"quality": "strong", "resolution": "720p"}'
```

Сжать до цели 10 МБ:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/compress-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"mode": "targetSize", "targetSizeKb": 10000}'
```

## Пример ответа {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

## Примечания {#notes}

- Пресет `light` сохраняет качество, близкое к исходному. Пресет `strong` агрессивно уменьшает размер файла за счёт визуальной точности.
- Понижение разрешения (например, с 4K до 720p) в сочетании со сжатием даёт значительное сокращение размера.
- Обновления прогресса доступны через SSE по адресу `GET /api/v1/jobs/{jobId}/progress` до завершения задания.
- В режиме `targetSize` инструмент вычисляет битрейт видео из цели и определённой длительности видео, вычитает долю аудиодорожки и кодирует H.264 MP4. Он измеряет результат и один раз повторяет попытку с меньшим битрейтом, если файл всё ещё превышает цель; результат задания добавляет `targetKb` и `targetMet: true`.
- Целевой режим всегда пишет H.264 MP4. `quality` игнорируется, а `resolution` по-прежнему применяется.
- Веб-интерфейс предлагает пресеты Discord (10 МБ), WhatsApp (16 МБ) и Email (25 МБ), которые отправляют `targetSizeKb` со значениями 10000, 16000 и 25000.
- Цель, слишком малая для смотрибельной картинки, отклоняется с `TARGET_SIZE_EXCEEDED` вместо возврата слайд-шоу. Видео, длительность которого не удаётся определить, завершается ошибкой `MEDIA_UNDECODABLE`.
