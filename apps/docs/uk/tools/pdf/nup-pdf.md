---
description: "Розміщення кількох сторінок PDF на аркуші (2-up, 4-up тощо)."
i18n_source_hash: 1035309b73d7
i18n_provenance: human
i18n_output_hash: 84c19dc82baf
i18n_hash_version: 2
---

# Сторінок на аркуш (N-up) {#n-up-pdf}

Розміщуйте кілька сторінок на аркуші, щоб заощадити папір під час друку, наприклад у розкладках 2-up або 4-up.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/pdf/nup-pdf`

Приймає багаточастинні (multipart) дані форми з файлом PDF та полем JSON `settings`.

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| perSheet | integer | No | `2` | Сторінок на аркуш: `2`, `3`, `4`, `8`, `9`, `12` або `16` |
| border | boolean | No | `true` | Малює рамку навколо кожної сторінки. Установіть `false`, щоб друкувати без ліній між сторінками |
| margin | number | Ні | `0` | Відступ навколо кожної розміщеної сторінки в пунктах (0-72). `0` зберігає розкладку за замовчуванням |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/nup-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@document.pdf" \
  -F 'settings={"perSheet": 4}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/document.pdf",
  "originalSize": 2450000,
  "processedSize": 2300000
}
```

## Notes {#notes}

- Сторінки розміщуються в порядку читання (зліва направо, зверху вниз).
- Розмір вихідної сторінки відповідає оригіналу; окремі сторінки масштабуються, щоб вкластися в сітку.
- 20-сторінковий документ з `perSheet: 4` дає 5-сторінковий результат.
- Установіть `"border": false`, щоб прибрати рамку навколо кожної розміщеної сторінки.
- `margin` додає відступ навколо кожної сторінки на аркуші, в пунктах. Один пункт дорівнює 1/72 дюйма, тож `18` лишає проміжок у чверть дюйма. Значення обмежене 72 пунктами.
