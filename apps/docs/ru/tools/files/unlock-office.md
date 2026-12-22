---
description: "Снимите защиту листа и книги с файлов Office или расшифруйте файл известным паролем."
i18n_source_hash: bcf4e9fd1c0a
i18n_provenance: machine
i18n_output_hash: 4dd441fbc7c3
i18n_hash_version: 2
---

# Разблокировать файл Office {#unlock-office}

Снимите защиту листа и книги с файла Excel или расшифруйте файл .xlsx, .docx или .pptx, если знаете его пароль.

## Конечная точка API {#api-endpoint}

`POST /api/v1/tools/files/unlock-office`

Принимает данные multipart-формы с файлом Office и полем JSON `settings`.

## Параметры {#parameters}

| Параметр | Тип | Обязательно | По умолчанию | Описание |
|-----------|------|----------|---------|-------------|
| password | string | Нет | - | Пароль для расшифровки зашифрованного файла (1-256 символов) |

## Пример запроса {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/unlock-office \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@budget.xlsx" \
  -F 'settings={}'
```

## Пример ответа {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/budget_unlocked.xlsx",
  "originalSize": 18200,
  "processedSize": 18140
}
```

## Примечания {#notes}

- Защита листа и книги не является шифрованием. Оставьте пароль пустым, чтобы снять её без пароля.
- Для файла, зашифрованного паролем открытия, укажите этот пароль в поле настроек.
- Удаляются только элементы защиты. Значения, формулы, стили и связи остаются прежними.
- Неверный пароль возвращает ошибку 400 и не создаёт выходной файл.
- Старые файлы .xls, .doc и .ppt используют другой двоичный формат и не поддерживаются.
