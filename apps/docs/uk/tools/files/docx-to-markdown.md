---
description: "Перетворює документ Word на Markdown, а зображення зберігає в папці media."
i18n_source_hash: 5914acfdd8cd
i18n_provenance: human
i18n_output_hash: 8a3b93d3cb66
i18n_hash_version: 2
---

# Word у Markdown {#word-to-markdown}

Перетворіть документ Word (DOCX) на Markdown, який можна тримати у вікі, на сайті документації або в репозиторії Git.

## Кінцева точка API {#api-endpoint}

`POST /api/v1/tools/files/docx-to-markdown`

Приймає multipart-дані форми з файлом `.docx`.

## Параметри {#parameters}

Цей інструмент не має налаштовуваних параметрів. Завантажте документ Word і отримайте Markdown.

## Приклад запиту {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/docx-to-markdown \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@report.docx"
```

## Приклад відповіді {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/report.zip",
  "originalSize": 240000,
  "processedSize": 118000
}
```

## Що ви отримуєте {#what-you-get-back}

Документ без зображень повертається одним файлом `.md`. Документ із зображеннями повертається як `.zip` із файлом `<name>.md` і папкою `media/`. Посилання на зображення в Markdown відносні, тому тримайте папку поруч із файлом.

Заголовки, списки, жирний, курсив, посилання, блоки коду й таблиці переносяться в Markdown. Перетворення виконується на сервері в Pandoc.

## Примітки {#notes}

- Підтримуваний формат введення: `.docx`.
- Пошкоджений або нечитабельний DOCX відхиляється з `400` і кодом `DOCUMENT_UNREADABLE` замість порожнього файлу.
- У зворотному напрямку [Markdown у Word](./markdown-to-docx) читає файли `.md`.
- [PDF у Markdown](../pdf/pdf-to-markdown) робить те саме для PDF.
