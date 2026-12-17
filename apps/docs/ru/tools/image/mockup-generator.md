---
description: "Разместите дизайн на шаблоне телефона, ноутбука, постера, кружки или футболки с перспективным искажением либо на собственном изображении шаблона."
i18n_source_hash: fd56c74fd8d0
i18n_provenance: machine
i18n_output_hash: a6ad217c990a
i18n_hash_version: 2
---

# Генератор макетов {#mockup-generator}

Разместите дизайн на шаблоне продукта. Дизайн искажается по экрану или области печати шаблона с помощью перспективного преобразования, затем накладывается с необязательной тенью и фоном. Встроенные шаблоны включают телефоны, планшеты, ноутбуки, монитор, постеры, кружку и футболку. Режим custom принимает собственное изображение шаблона и четыре угла области печати.

## Конечная точка API {#api-endpoint}

`POST /api/v1/tools/image/mockup-generator`

Принимает multipart form data с одним файлом изображения (дизайн) и JSON-полем `settings`. В режиме custom отправьте два файла изображений: сначала дизайн, затем изображение шаблона.

## Параметры {#parameters}

| Параметр | Тип | Обязательный | По умолчанию | Описание |
|-----------|------|----------|---------|-------------|
| template | string | Нет | `"iphone"` | Идентификатор встроенного шаблона или `"custom"` |
| customCorners | array | Нет | прямоугольник с отступом 10% | Четыре точки `{x, y}`, каждое значение от 0 до 1, в долях изображения шаблона по часовой стрелке от левого верхнего. Только режим custom |
| fit | string | Нет | `"cover"` | Как дизайн заполняет область печати: `cover`, `contain` или `stretch` |
| backgroundType | string | Нет | `"transparent"` | `transparent`, `solid`, `linear-gradient` или `radial-gradient` |
| backgroundColor | string | Нет | `"#f3f4f6"` | Шестнадцатеричный цвет сплошного фона |
| gradientStops | array | Нет | фиолетовый градиент | Две или более точек `{color, position}` (позиция от 0 до 100) |
| gradientAngle | number | Нет | `135` | Угол линейного градиента (от 0 до 360) |
| padding | integer | Нет | `0` | Отступ вокруг макета в пикселях (от 0 до 256) |
| shadowPreset | string | Нет | `"none"` | `none`, `subtle`, `medium` или `dramatic` |
| outputFormat | string | Нет | `"png"` | `png`, `jpeg` или `webp` |

Идентификаторы встроенных шаблонов: `iphone`, `iphone-dark`, `ipad`, `ipad-dark`, `macbook`, `macbook-dark`, `phone-tilted`, `monitor`, `poster-frame`, `poster-angled`, `mug`, `tshirt`.

## Пример запроса {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/mockup-generator \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@design.png" \
  -F 'settings={"template": "phone-tilted", "backgroundType": "solid", "padding": 48, "shadowPreset": "medium"}'
```

Собственный шаблон:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/mockup-generator \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@design.png" \
  -F "file=@my-template.jpg" \
  -F 'settings={"template": "custom", "customCorners": [{"x":0.2,"y":0.25},{"x":0.78,"y":0.22},{"x":0.8,"y":0.7},{"x":0.19,"y":0.72}]}'
```

## Пример ответа {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/design-mockup.png",
  "originalSize": 48000,
  "processedSize": 210000,
  "template": "phone-tilted",
  "width": 1600,
  "height": 1600,
  "designCorners": [
    { "x": 470, "y": 300 },
    { "x": 970, "y": 240 },
    { "x": 1030, "y": 1200 },
    { "x": 420, "y": 1270 }
  ]
}
```

## Примечания {#notes}

- `designCorners` содержит положение четырёх углов дизайна в пикселях результата (левый верхний, правый верхний, правый нижний, левый нижний) после применения отступа и тени.
- Четыре пользовательских угла должны образовывать выпуклую фигуру в этом порядке. Фигура в виде «бабочки» или вогнутая отклоняется с кодом 400.
- Шаблоны кружки и футболки используют плоскую область печати с лёгким затенением. Дизайн не огибает изгиб кружки.
- В режиме `contain` любая незакрытая часть экрана устройства остаётся чёрной, а незакрытая часть области печати показывает продукт.
- Размер результата определяется шаблоном (или вашим изображением шаблона) плюс отступ и тень и подчиняется тем же ограничениям на вывод, что и «Изменение размера».
