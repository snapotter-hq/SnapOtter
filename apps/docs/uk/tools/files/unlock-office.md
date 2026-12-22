---
description: "Зніміть захист аркуша й книги з файлів Office або розшифруйте файл відомим паролем."
i18n_source_hash: bcf4e9fd1c0a
i18n_provenance: machine
i18n_output_hash: 28c739971383
i18n_hash_version: 2
---

# Розблокувати файл Office {#unlock-office}

Зніміть захист аркуша й книги з файлу Excel або розшифруйте файл .xlsx, .docx чи .pptx, якщо знаєте його пароль.

## Кінцева точка API {#api-endpoint}

`POST /api/v1/tools/files/unlock-office`

Приймає дані multipart-форми з файлом Office і полем JSON `settings`.

## Параметри {#parameters}

| Параметр | Тип | Обов'язково | За замовчуванням | Опис |
|-----------|------|----------|---------|-------------|
| password | string | Ні | - | Пароль для розшифрування зашифрованого файлу (1-256 символів) |

## Приклад запиту {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/unlock-office \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@budget.xlsx" \
  -F 'settings={}'
```

## Приклад відповіді {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/budget_unlocked.xlsx",
  "originalSize": 18200,
  "processedSize": 18140
}
```

## Примітки {#notes}

- Захист аркуша й книги не є шифруванням. Залиште пароль порожнім, щоб зняти його без пароля.
- Для файлу, зашифрованого паролем відкриття, вкажіть цей пароль у полі налаштувань.
- Видаляються лише елементи захисту. Значення, формули, стилі та зв'язки залишаються незмінними.
- Неправильний пароль повертає помилку 400 і не створює вихідний файл.
- Старі файли .xls, .doc і .ppt використовують інший двійковий формат і не підтримуються.
