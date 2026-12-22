---
description: "Обріжте підпис по лініях туші, задайте точну рамку в пікселях і вкладіться в ліміт у КБ."
i18n_source_hash: 5fefbe282325
i18n_provenance: machine
i18n_output_hash: c37b9076c9e7
i18n_hash_version: 2
---

# Підпис для форм {#signature-for-forms}

Перетворіть фото або скан підпису на чисте зображення потрібного розміру для онлайн-форми. Інструмент розділяє скан на туш і папір за порогом, обрізає порожні поля, вписує підпис у вибрану вами рамку та стискає результат до заданого ліміту розміру.

## Кінцева точка API {#api-endpoint}

`POST /api/v1/tools/image/signature-for-forms`

Приймає дані форми multipart із файлом зображення та полем JSON `settings`.

## Параметри {#parameters}

| Параметр | Тип | Обов'язковий | За замовчуванням | Опис |
|-----------|------|----------|---------|-------------|
| width | integer | Ні | `140` | Ширина рамки підпису в пікселях |
| height | integer | Ні | `60` | Висота рамки підпису в пікселях |
| background | string | Ні | `"white"` | `white` зберігає непрозорий білий фон; `transparent` лишає тільки туш і примусово видає PNG |
| format | string | Ні | `"png"` | `png` або `jpeg`. Прозорий фон завжди дає PNG |
| maxSizeKb | number | Ні | `10` | Найбільший розмір файлу, який може повернути інструмент, у КБ (1 КБ = 1000 байтів), до 10240 |
| threshold | integer | Ні | `180` | Поріг від 1 до 254. Пікселі темніші за це значення вважаються тушшю |

### Що робить інструмент {#what-the-tool-does}

- Заливає прозорість білим, перетворює зображення на відтінки сірого й застосовує поріг `threshold`.
- Знаходить рамку підпису й обрізає навколишній папір.
- Вписує обрізаний підпис у рамку `width` x `height` без розтягування, тож співвідношення сторін зберігається. Решта рамки лишається білою або прозорою.
- Стискає результат до `maxSizeKb` без зменшення рамки.

## Приклад запиту {#example-request}

Прозорий PNG у рамці 140 x 60, не більше 10 КБ:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/signature-for-forms \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@signature-scan.jpg" \
  -F 'settings={"width": 140, "height": 60, "background": "transparent", "maxSizeKb": 10}'
```

## Приклад відповіді {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/signature-scan_signature.png",
  "originalSize": 1840000,
  "processedSize": 6800,
  "width": 140,
  "height": 60,
  "background": "transparent",
  "format": "png",
  "formatChanged": false,
  "maxSizeKb": 10,
  "byteSize": 6800,
  "trimmedTo": { "width": 812, "height": 304 }
}
```

- `trimmedTo` показує рамку підпису до її вписування у результат.
- `formatChanged` дорівнює `true`, коли запит JPEG було замінено на PNG через прозорий фон.

## Примітки {#notes}

- Якщо жоден піксель не досить темний за `threshold`, запит завершується помилкою `NO_SIGNATURE_INK`. Підвищте поріг або завантажте темніший скан.
- Якщо рамку не вдається вкласти в `maxSizeKb` без зменшення, запит завершується помилкою `TARGET_SIZE_UNREACHABLE`. Збільште `maxSizeKb` або використайте меншу рамку.
- Запит `jpeg` із `background: "transparent"` повертає PNG і встановлює `formatChanged` у `true`.
