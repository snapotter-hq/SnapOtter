---
description: "Конвертація між CSV та JSON в обох напрямках."
i18n_source_hash: 5b24abf5e9d2
i18n_provenance: human
i18n_output_hash: 57977c64f185
---

# CSV у JSON {#csv-to-json}

Конвертація між форматами CSV та JSON в обох напрямках. Завантажте файл CSV чи TSV, щоб отримати масив об'єктів JSON, або завантажте JSON (масив об'єктів чи об'єкт, що його містить), щоб отримати файл CSV.

## Кінцева точка API {#api-endpoint}

`POST /api/v1/tools/files/csv-json`

Приймає дані форми multipart з файлом CSV, TSV чи JSON та JSON-полем `settings`.

## Параметри {#parameters}

| Параметр | Тип | Обов'язковий | За замовчуванням | Опис |
|-----------|------|----------|---------|-------------|
| pretty | boolean | Ні | `true` | Форматований вивід JSON з відступами |

## Приклад запиту {#example-request}

CSV у JSON:

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/csv-json \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@users.csv" \
  -F 'settings={"pretty": true}'
```

JSON у CSV:

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/csv-json \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@users.json" \
  -F 'settings={}'
```

## Приклад відповіді {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/users.json",
  "originalSize": 1500,
  "processedSize": 2200
}
```

## Примітки {#notes}

- Напрямок конвертації визначається автоматично з розширення вхідного файлу: `.csv` або `.tsv` дає `.json`, а `.json` дає `.csv`.
- Параметр `pretty` впливає лише на вивід JSON. Коли встановлено `false`, вивід є компактним однорядковим рядком JSON.
- Вхідні дані JSON можуть бути масивом об'єктів, об'єктом з одним ключем, що містить такий масив (наприклад, `{"data": [...]}`), або пласким об'єктом зі скалярними значеннями. Кожен об'єкт стає рядком, а кожен ключ стає заголовком стовпця. Плаский об'єкт перетворюється на таблицю з двох стовпців `key,value`. Об'єкти з кількома ключами верхнього рівня та порожні масиви відхиляються.
- Файли TSV (значення, розділені табуляцією) підтримуються поряд із CSV.
