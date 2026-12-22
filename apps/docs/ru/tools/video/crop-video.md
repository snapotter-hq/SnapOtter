---
description: "Обрезка области из видео."
i18n_source_hash: fab11f71a202
i18n_provenance: human
i18n_output_hash: 95162960a525
---

# Кадрирование видео {#crop-video}

Обрезка прямоугольной области из видео путём указания размера и положения области.

## Конечная точка API {#api-endpoint}

`POST /api/v1/tools/video/crop-video`

Принимает multipart form data с файлом видео и полем JSON `settings`.

## Параметры {#parameters}

| Параметр | Тип | Обязательный | По умолчанию | Описание |
|-----------|------|----------|---------|-------------|
| width | integer | Да | - | Ширина области обрезки в пикселях (минимум 16) |
| height | integer | Да | - | Высота области обрезки в пикселях (минимум 16) |
| x | integer | Нет | `0` | Горизонтальное смещение от левого верхнего угла |
| y | integer | Нет | `0` | Вертикальное смещение от левого верхнего угла |

## Пример запроса {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/crop-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"width": 640, "height": 480, "x": 100, "y": 50}'
```

## Пример ответа {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip.mp4",
  "originalSize": 12500000,
  "processedSize": 5200000
}
```

## Примечания {#notes}

- Область обрезки должна помещаться в пределах размеров видео. Если `x + width` или `y + height` превышает размер исходника, запрос возвращает ошибку 400.
- Минимальный размер обрезки - 16x16 пикселей.
- Размеры округляются до чётных чисел, как того требует большинство видеокодеков.
