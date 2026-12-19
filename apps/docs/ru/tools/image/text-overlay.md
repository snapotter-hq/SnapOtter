---
description: "Добавление стилизованных текстовых наложений с тенями и фоновыми блоками."
i18n_source_hash: b4ee89d77bca
i18n_provenance: human
i18n_output_hash: f4d7c354560a
i18n_hash_version: 2
---

# Текстовое наложение {#text-overlay}

Добавьте стилизованный текст на изображения с опциональной тенью и полупрозрачным фоновым блоком. Подходит для заголовков, подписей или аннотаций на фотографиях.

## Конечная точка API {#api-endpoint}

`POST /api/v1/tools/image/text-overlay`

Принимает multipart form data с файлом изображения и JSON-полем `settings`.

## Параметры {#parameters}

| Параметр | Тип | Обязательный | По умолчанию | Описание |
|-----------|------|----------|---------|-------------|
| text | string | Да | - | Текст для наложения. Фиксированного ограничения длины нет; границей является размер полезной нагрузки настроек. |
| fontSize | number | Нет | `48` | Размер шрифта в пикселях (от 8 до 200) |
| color | string | Нет | `"#FFFFFF"` | Цвет текста в шестнадцатеричном формате (`#RRGGBB`) |
| position | string | Нет | `"bottom"` | Размещение: `top`, `center`, `bottom` или `custom`, чтобы поместить текст в точку `x` и `y` |
| x | number | Нет | `50` | Горизонтальный центр текстового блока в процентах от ширины изображения (от 0 до 100). Используется только при `position` равном `custom` |
| y | number | Нет | `50` | Вертикальный центр текстового блока в процентах от высоты изображения (от 0 до 100). Используется только при `position` равном `custom` |
| wrap | boolean | Нет | `true` | Переносить длинный текст на несколько строк |
| maxWidth | number | Нет | `90` | Максимальная ширина строки при переносе в процентах от ширины изображения (от 10 до 100) |
| backgroundBox | boolean | Нет | `false` | Показать полупрозрачный фоновый прямоугольник за текстом |
| backgroundColor | string | Нет | `"#000000"` | Цвет фонового блока в шестнадцатеричном формате (`#RRGGBB`) |
| shadow | boolean | Нет | `true` | Применить тень за текстом |

## Пример запроса {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "Hello World", "fontSize": 64, "color": "#FFFFFF", "position": "bottom", "shadow": true}'
```

В произвольной позиции, с переносом по половине ширины изображения:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "A longer caption that wraps", "fontSize": 40, "position": "custom", "x": 30, "y": 20, "maxWidth": 50}'
```

С фоновым блоком:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "Caption", "fontSize": 36, "position": "bottom", "backgroundBox": true, "backgroundColor": "#000000"}'
```

## Пример ответа {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 2470000
}
```

## Примечания {#notes}

- При `top`, `center` или `bottom` текст центрируется по горизонтали. При `top` и `bottom` от края сохраняется отступ, равный размеру шрифта.
- При `custom` блок центрируется по `x` и `y` и остаётся внутри изображения, если помещается.
- Строки после переноса центрируются. Одно слово, шире `maxWidth`, разрывается между символами.
- Тень использует смещение 2px с размытием 3px при 70% непрозрачности чёрного.
- Фоновый блок занимает всю ширину изображения при 70% непрозрачности и охватывает текстовый блок плюс отступ 0,4 размера шрифта сверху и снизу.
- Текст рендерится шрифтом sans-serif сервера по умолчанию.
- В анимированные GIF и WebP текст добавляется на каждый кадр.
- Текст, который при рендеринге превысил бы 32767 пикселей по любой стороне, отклоняется с ошибкой 400. Используйте меньший размер шрифта или более короткий текст.
- Формат вывода соответствует формату ввода. Входные данные HEIC, RAW, PSD и SVG автоматически декодируются перед обработкой.
