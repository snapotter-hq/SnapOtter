---
description: "Прискорює або сповільнює відео."
i18n_source_hash: 98dfc75c0507
i18n_provenance: human
i18n_output_hash: 3f27161c0020
---

# Швидкість відео {#video-speed}

Прискорює або сповільнює відео з можливістю збереження висоти тону аудіо.

## Кінцева точка API {#api-endpoint}

`POST /api/v1/tools/video/video-speed`

Приймає дані форми multipart із відеофайлом і полем JSON `settings`.

## Параметри {#parameters}

| Параметр | Тип | Обов'язковий | За замовчуванням | Опис |
|-----------|------|----------|---------|-------------|
| factor | number | Ні | `2` | Множник швидкості (0.25-4). Значення вище 1 прискорюють, нижче 1 сповільнюють |
| keepPitch | boolean | Ні | `true` | Зберігати висоту тону аудіо при зміні швидкості |

## Приклад запиту {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/video-speed \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"factor": 0.5, "keepPitch": true}'
```

## Приклад відповіді {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip.mp4",
  "originalSize": 12500000,
  "processedSize": 24800000
}
```

## Примітки {#notes}

- Множник `2` подвоює швидкість відтворення (удвічі скорочує тривалість). Множник `0.5` удвічі сповільнює відтворення (подвоює тривалість).
- Коли `keepPitch` дорівнює `true`, аудіо розтягується в часі так, що голоси звучать природно. Коли `false`, висота тону зміщується пропорційно швидкості.
- Допустимий діапазон - від 0.25x до 4x.
