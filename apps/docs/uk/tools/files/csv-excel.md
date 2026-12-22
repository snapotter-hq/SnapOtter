---
description: "Конвертація між CSV та Excel (XLSX) в обох напрямках."
i18n_source_hash: 213297311e36
i18n_provenance: human
i18n_output_hash: ea756ad786ed
---

# CSV у Excel {#csv-to-excel}

Конвертація між форматами CSV та Excel (XLSX) в обох напрямках. Завантажте файл CSV чи TSV, щоб отримати XLSX, або завантажте файл XLSX, щоб отримати CSV.

## Кінцева точка API {#api-endpoint}

`POST /api/v1/tools/files/csv-excel`

Приймає дані форми multipart з файлом CSV, TSV чи XLSX та JSON-полем `settings`.

## Параметри {#parameters}

| Параметр | Тип | Обов'язковий | За замовчуванням | Опис |
|-----------|------|----------|---------|-------------|
| sheet | integer | Ні | `1` | Номер аркуша для експорту під час конвертації з XLSX (мінімум 1) |

## Приклад запиту {#example-request}

CSV у Excel:

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/csv-excel \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@data.csv" \
  -F 'settings={"sheet": 1}'
```

Excel у CSV:

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/csv-excel \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@report.xlsx" \
  -F 'settings={"sheet": 2}'
```

## Приклад відповіді {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/data.xlsx",
  "originalSize": 2048,
  "processedSize": 5120
}
```

## Примітки {#notes}

- Напрямок конвертації визначається автоматично з розширення вхідного файлу: `.csv` або `.tsv` дає `.xlsx`, а `.xlsx` дає `.csv`.
- Параметр `sheet` застосовується лише під час конвертації з XLSX. Він вибирає, який аркуш експортувати.
- Файли TSV (значення, розділені табуляцією) підтримуються поряд із CSV.
