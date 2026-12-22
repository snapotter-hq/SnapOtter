---
description: "Конвертація між форматами Excel, OpenDocument та CSV."
i18n_source_hash: b813b1b06962
i18n_provenance: human
i18n_output_hash: 586f6b3bc56f
---

# Конвертація таблиці {#convert-spreadsheet}

Конвертація електронних таблиць між форматами Excel (XLSX), OpenDocument Spreadsheet (ODS) та CSV. Багатоаркушеві книги експортують перший аркуш під час конвертації в CSV.

## Кінцева точка API {#api-endpoint}

`POST /api/v1/tools/files/convert-spreadsheet`

Приймає дані форми multipart з файлом Excel/ODS/CSV та JSON-полем `settings`.

## Параметри {#parameters}

| Параметр | Тип | Обов'язковий | За замовчуванням | Опис |
|-----------|------|----------|---------|-------------|
| format | string | Так | - | Формат виводу: `xlsx`, `ods`, `csv` |

## Приклад запиту {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/convert-spreadsheet \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@data.xlsx" \
  -F 'settings={"format": "csv"}'
```

## Приклад відповіді {#example-response}

Повертає `202 Accepted`. Відстежуйте прогрес через SSE за адресою `/api/v1/jobs/{jobId}/progress`.

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

## Примітки {#notes}

- Прийнятні вхідні формати: `.xlsx`, `.xls`, `.ods`, `.csv`.
- Під час конвертації багатоаркушевої книги в CSV експортується лише перший аркуш.
- Формули обчислюються та експортуються як статичні значення у виводі CSV.
- Формат виводу має відрізнятися від вхідного формату.
