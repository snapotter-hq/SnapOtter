---
description: "Повышает частоту кадров видео, создавая новые промежуточные кадры."
i18n_source_hash: 2c574cf3a950
i18n_provenance: machine
i18n_output_hash: ef7c21b24d74
i18n_hash_version: 2
---

# Интерполяция видео {#interpolate-video}

Повышает частоту кадров видео, создавая промежуточные кадры с оценкой движения. Клип 30 fps становится настоящим 60 fps вместо дублирования каждого кадра. Это сильно нагружает процессор и работает намного медленнее, чем [Изменить FPS](/ru/tools/video/change-fps).

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/video/interpolate-video`

Принимает multipart-данные с видеофайлом и полем JSON `settings`.

## Parameters {#parameters}

| Параметр | Тип | Обязательный | По умолчанию | Описание |
|-----------|------|----------|---------|-------------|
| mode | string | No | `fps` | `fps` задаёт абсолютную целевую частоту. `multiplier` умножает исходную частоту |
| fps | number | No | `60` | Целевая частота кадров (1-240), используется когда `mode` равно `fps` |
| multiplier | number | No | `2` | Множитель исходной частоты, `2` или `4`, используется когда `mode` равно `multiplier` |
| quality | string | No | `standard` | `standard` или `high`. `high` расширяет поиск движения и требует заметно больше процессорного времени |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/interpolate-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"mode": "multiplier", "multiplier": 2}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip_interpolated.mp4",
  "originalSize": 12500000,
  "processedSize": 18400000
}
```

## Notes {#notes}

- Результат сохраняет контейнер и звук источника. Аудиодорожка копируется, поэтому её длительность и синхронизация не меняются.
- Оценка движения плохо справляется с перекрытиями и резкими склейками, из-за чего края могут смазываться. Качество `high` ищет шире, но не устраняет это.
- Множителю нужна читаемая исходная частота кадров. Файл без частоты или с частотой `0/0` отвечает 400 и просит указать целевую частоту.
- Этот инструмент работает как длинная задача. Десятиминутный клип 1080p при 2x может занять много минут.
