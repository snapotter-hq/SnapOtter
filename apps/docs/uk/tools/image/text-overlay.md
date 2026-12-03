---
description: "Додавання стилізованих текстових накладень із тінями та фоновими блоками."
i18n_source_hash: c8f0cda8c53a
i18n_provenance: human
i18n_output_hash: 0922c135e506
i18n_hash_version: 2
---

# Текстове накладення {#text-overlay}

Додайте стилізований текст на зображення з опційною тінню та напівпрозорим фоновим блоком. Підходить для заголовків, підписів або анотацій на фотографіях.

## Кінцева точка API {#api-endpoint}

`POST /api/v1/tools/image/text-overlay`

Приймає багаточастинні дані форми із файлом зображення та полем JSON `settings`.

## Параметри {#parameters}

| Параметр | Тип | Обов’язковий | За замовчуванням | Опис |
|-----------|------|----------|---------|-------------|
| text | string | Так | - | Текст для накладення (від 1 до 500 символів) |
| fontSize | number | Ні | `48` | Розмір шрифту у пікселях (від 8 до 200) |
| color | string | Ні | `"#FFFFFF"` | Колір тексту у шістнадцятковому форматі (`#RRGGBB`) |
| position | string | Ні | `"bottom"` | Розміщення: `top`, `center`, `bottom` або `custom`, щоб розмістити текст у точці `x` і `y` |
| x | number | Ні | `50` | Горизонтальний центр текстового блоку у відсотках ширини зображення (від 0 до 100). Використовується лише коли `position` має значення `custom` |
| y | number | Ні | `50` | Вертикальний центр текстового блоку у відсотках висоти зображення (від 0 до 100). Використовується лише коли `position` має значення `custom` |
| wrap | boolean | Ні | `true` | Переносити довгий текст на кілька рядків |
| maxWidth | number | Ні | `90` | Найбільша ширина рядка після переносу у відсотках ширини зображення (від 10 до 100) |
| backgroundBox | boolean | Ні | `false` | Показувати напівпрозорий фоновий прямокутник за текстом |
| backgroundColor | string | Ні | `"#000000"` | Колір фонового блоку у шістнадцятковому форматі (`#RRGGBB`) |
| shadow | boolean | Ні | `true` | Застосувати тінь за текстом |

## Приклад запиту {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "Hello World", "fontSize": 64, "color": "#FFFFFF", "position": "bottom", "shadow": true}'
```

У довільній позиції, з перенесенням до половини ширини зображення:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "A longer caption that wraps", "fontSize": 40, "position": "custom", "x": 30, "y": 20, "maxWidth": 50}'
```

З фоновим блоком:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "Caption", "fontSize": 36, "position": "bottom", "backgroundBox": true, "backgroundColor": "#000000"}'
```

## Приклад відповіді {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 2470000
}
```

## Примітки {#notes}

- Для `top`, `center` або `bottom` текст центрується горизонтально. `top` і `bottom` зберігають відступ від краю, що дорівнює розміру шрифту.
- Для `custom` блок центрується за `x` і `y` та залишається в межах зображення, якщо поміщається.
- Перенесені рядки центруються. Одне слово, ширше за `maxWidth`, розривається між символами.
- Тінь використовує зсув 2px із розмиттям 3px при 70% чорної непрозорості.
- Фоновий блок охоплює всю ширину зображення при 70% непрозорості та покриває текстовий блок плюс відступ, що дорівнює 0,4 розміру шрифту зверху й знизу.
- Текст рендериться стандартним шрифтом без засічок сервера.
- В анімованих вхідних GIF і WebP текст накладається на кожен кадр.
- Текст, який у відрендереному вигляді перевищив би 32767 пікселів за однією зі сторін, відхиляється з кодом 400. Використайте менший розмір шрифту або коротший текст.
- Формат виводу відповідає формату вводу. Вхідні файли HEIC, RAW, PSD та SVG автоматично декодуються перед обробкою.
