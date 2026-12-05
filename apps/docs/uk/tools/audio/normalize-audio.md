---
description: "Вирівняйте гучність до -16 LUFS для стримінгу та подкастів (вимірювання гучності EBU R128)."
i18n_source_hash: a0f66bd9bdbe
i18n_provenance: human
i18n_output_hash: 4bba79932777
---

# Нормалізувати аудіо {#normalize-audio}

Вирівняйте гучність аудіо до -16 LUFS за допомогою нормалізації EBU R128, цільового рівня для стримінгу та подкастів.

## Кінцева точка API {#api-endpoint}

`POST /api/v1/tools/audio/normalize-audio`

Приймає багаточастинні дані форми з аудіофайлом та JSON-полем `settings`.

## Параметри {#parameters}

Цей інструмент не має налаштовуваних параметрів. Він автоматично застосовує нормалізацію гучності EBU R128 на рівні -16 LUFS.

## Приклад запиту {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/normalize-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.mp3"
```

## Приклад відповіді {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/audio.mp3",
  "originalSize": 4500000,
  "processedSize": 4500000
}
```

## Примітки {#notes}

- Використовує вимірювання гучності EBU R128 із ціллю -16 LUFS для стримінгу та подкастів.
- Ідеально для подкастів, аудіокниг та іншого стримінгового контенту, де важлива стала гучність.
- Вихідна частота дискретизації зберігається у виході.
- Вихід зазвичай зберігає вхідний контейнер. Вхід AAC записується як M4A, а непідтримувані входи лише для декодування переходять на MP3.
