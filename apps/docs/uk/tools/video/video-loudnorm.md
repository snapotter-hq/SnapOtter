---
description: "Нормалізує гучність аудіо відео до цілі стримінгу -16 LUFS."
i18n_source_hash: 29e0d52b3f79
i18n_provenance: human
i18n_output_hash: 25960ad24430
---

# Нормалізація звуку відео {#normalize-audio}

Нормалізуйте гучність аудіо відео до -16 LUFS, цільового рівня для стримінгу та подкастів, з вимірюванням гучності за EBU R128.

## Кінцева точка API {#api-endpoint}

`POST /api/v1/tools/video/video-loudnorm`

Приймає дані форми multipart із відеофайлом. Цей інструмент не має налаштувань.

## Параметри {#parameters}

Цей інструмент не має параметрів. Він застосовує нормалізацію гучності EBU R128 на рівні -16 LUFS до аудіодоріжки.

## Приклад запиту {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/video-loudnorm \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4"
```

## Приклад відповіді {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip.mp4",
  "originalSize": 12500000,
  "processedSize": 12500000
}
```

## Примітки {#notes}

- Використовує фільтр FFmpeg `loudnorm` з цільовою інтегральною гучністю -16 LUFS, істинним піком -1.5 dBTP і діапазоном гучності 11 LU. EBU R128 є вимірюванням гучності, а -16 LUFS є ціллю для стримінгу та подкастів.
- Частота дискретизації вихідного аудіо зберігається у вихідному файлі.
- Якщо у відео немає аудіодоріжки, запит повертає помилку 400.
