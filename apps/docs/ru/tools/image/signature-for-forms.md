---
description: "Обрежьте подпись по линиям туши, задайте точную рамку в пикселях и уложитесь в лимит по КБ."
i18n_source_hash: 5fefbe282325
i18n_provenance: machine
i18n_output_hash: bdd283bfdaf1
i18n_hash_version: 2
---

# Подпись для форм {#signature-for-forms}

Превратите фото или скан подписи в чистое изображение нужного размера для онлайн-формы. Инструмент разделяет скан на тушь и бумагу по порогу, обрезает пустые поля, вписывает подпись в выбранную вами рамку и сжимает результат до заданного лимита размера.

## Эндпоинт API {#api-endpoint}

`POST /api/v1/tools/image/signature-for-forms`

Принимает multipart form data с файлом изображения и JSON-полем `settings`.

## Параметры {#parameters}

| Параметр | Тип | Обязательный | По умолчанию | Описание |
|-----------|------|----------|---------|-------------|
| width | integer | Нет | `140` | Ширина рамки подписи в пикселях |
| height | integer | Нет | `60` | Высота рамки подписи в пикселях |
| background | string | Нет | `"white"` | `white` сохраняет непрозрачный белый фон; `transparent` оставляет только тушь и принудительно выдаёт PNG |
| format | string | Нет | `"png"` | `png` или `jpeg`. Прозрачный фон всегда даёт PNG |
| maxSizeKb | number | Нет | `10` | Наибольший размер файла, который может вернуть инструмент, в КБ (1 КБ = 1000 байт), до 10240 |
| threshold | integer | Нет | `180` | Порог от 1 до 254. Пиксели темнее этого значения считаются тушью |

### Что делает инструмент {#what-the-tool-does}

- Заливает прозрачность белым, переводит изображение в оттенки серого и применяет порог `threshold`.
- Находит рамку подписи и обрезает окружающую бумагу.
- Вписывает обрезанную подпись в рамку `width` x `height` без растяжения, поэтому соотношение сторон сохраняется. Остальная часть рамки остаётся белой или прозрачной.
- Сжимает результат до `maxSizeKb` без уменьшения рамки.

## Пример запроса {#example-request}

Прозрачный PNG в рамке 140 x 60, не больше 10 КБ:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/signature-for-forms \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@signature-scan.jpg" \
  -F 'settings={"width": 140, "height": 60, "background": "transparent", "maxSizeKb": 10}'
```

## Пример ответа {#example-response}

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

- `trimmedTo` показывает рамку подписи до её вписывания в результат.
- `formatChanged` равно `true`, когда запрос JPEG был заменён на PNG из-за прозрачного фона.

## Примечания {#notes}

- Если ни один пиксель не достаточно тёмный при `threshold`, запрос завершается ошибкой `NO_SIGNATURE_INK`. Повысьте порог или загрузите более тёмный скан.
- Если рамку не удаётся уложить в `maxSizeKb` без уменьшения, запрос завершается ошибкой `TARGET_SIZE_UNREACHABLE`. Увеличьте `maxSizeKb` или используйте рамку поменьше.
- Запрос `jpeg` с `background: "transparent"` возвращает PNG и устанавливает `formatChanged` в `true`.
