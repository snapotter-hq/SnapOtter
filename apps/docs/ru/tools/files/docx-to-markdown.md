---
description: "Преобразует документ Word в Markdown, а изображения сохраняются в папке media."
i18n_source_hash: 5914acfdd8cd
i18n_provenance: human
i18n_output_hash: 5c842b87a7e4
i18n_hash_version: 2
---

# Word в Markdown {#word-to-markdown}

Преобразуйте документ Word (DOCX) в Markdown, который можно хранить в вики, на сайте документации или в репозитории Git.

## Конечная точка API {#api-endpoint}

`POST /api/v1/tools/files/docx-to-markdown`

Принимает multipart-данные формы с файлом `.docx`.

## Параметры {#parameters}

У этого инструмента нет настраиваемых параметров. Загрузите документ Word и получите Markdown.

## Пример запроса {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/docx-to-markdown \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@report.docx"
```

## Пример ответа {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/report.zip",
  "originalSize": 240000,
  "processedSize": 118000
}
```

## Что вы получаете {#what-you-get-back}

Документ без изображений возвращается одним файлом `.md`. Документ с изображениями возвращается как `.zip` с файлом `<name>.md` и папкой `media/`. Ссылки на изображения в Markdown относительные, поэтому держите папку рядом с файлом.

Заголовки, списки, полужирный, курсив, ссылки, блоки кода и таблицы переносятся в Markdown. Преобразование выполняется на сервере в Pandoc.

## Примечания {#notes}

- Поддерживаемый формат ввода: `.docx`.
- Повреждённый или нечитаемый DOCX отклоняется с `400` и кодом `DOCUMENT_UNREADABLE` вместо пустого файла.
- В обратную сторону [Markdown в Word](./markdown-to-docx) читает файлы `.md`.
- [PDF в Markdown](../pdf/pdf-to-markdown) делает то же самое для PDF.
