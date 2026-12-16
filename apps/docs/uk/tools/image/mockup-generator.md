---
description: "Розмістіть дизайн на шаблоні телефона, ноутбука, постера, кружки чи футболки з перспективним спотворенням або на власному зображенні шаблону."
i18n_source_hash: fd56c74fd8d0
i18n_provenance: machine
i18n_output_hash: aef231366d8f
i18n_hash_version: 2
---

# Генератор макетів {#mockup-generator}

Розмістіть дизайн на шаблоні продукту. Дизайн спотворюється на екран або область друку шаблону перспективним перетворенням, а потім компонується з необов'язковою тінню та фоном. Вбудовані шаблони охоплюють телефони, планшети, ноутбуки, монітор, постери, кружку та футболку. Користувацький режим приймає ваше власне зображення шаблону та чотири кути області друку.

## Кінцева точка API {#api-endpoint}

`POST /api/v1/tools/image/mockup-generator`

Приймає дані форми multipart з одним файлом зображення (дизайном) і полем JSON `settings`. У користувацькому режимі надішліть два файли зображень: спочатку дизайн, потім зображення шаблону.

## Параметри {#parameters}

| Параметр | Тип | Обов'язковий | Типове значення | Опис |
|-----------|------|----------|---------|-------------|
| template | string | Ні | `"iphone"` | Ідентифікатор вбудованого шаблону або `"custom"` |
| customCorners | array | Ні | прямокутник з відступом 10% | Чотири точки `{x, y}`, кожне значення 0-1, як частки зображення шаблону, за годинниковою стрілкою від лівого верхнього. Лише користувацький режим |
| fit | string | Ні | `"cover"` | Як дизайн заповнює область друку: `cover`, `contain` або `stretch` |
| backgroundType | string | Ні | `"transparent"` | `transparent`, `solid`, `linear-gradient`, або `radial-gradient` |
| backgroundColor | string | Ні | `"#f3f4f6"` | Шістнадцятковий колір суцільного фону |
| gradientStops | array | Ні | фіолетовий градієнт | Дві або більше опорних точок `{color, position}` (позиція 0-100) |
| gradientAngle | number | Ні | `135` | Кут лінійного градієнта (0-360) |
| padding | integer | Ні | `0` | Відступ навколо макета в пікселях (0-256) |
| shadowPreset | string | Ні | `"none"` | `none`, `subtle`, `medium`, або `dramatic` |
| outputFormat | string | Ні | `"png"` | `png`, `jpeg`, або `webp` |

Ідентифікатори вбудованих шаблонів: `iphone`, `iphone-dark`, `ipad`, `ipad-dark`, `macbook`, `macbook-dark`, `phone-tilted`, `monitor`, `poster-frame`, `poster-angled`, `mug`, `tshirt`.

## Приклад запиту {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/mockup-generator \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@design.png" \
  -F 'settings={"template": "phone-tilted", "backgroundType": "solid", "padding": 48, "shadowPreset": "medium"}'
```

Користувацький шаблон:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/mockup-generator \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@design.png" \
  -F "file=@my-template.jpg" \
  -F 'settings={"template": "custom", "customCorners": [{"x":0.2,"y":0.25},{"x":0.78,"y":0.22},{"x":0.8,"y":0.7},{"x":0.19,"y":0.72}]}'
```

## Приклад відповіді {#example-response}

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

## Примітки {#notes}

- `designCorners` містить піксельну позицію чотирьох кутів дизайну у результаті (лівий верхній, правий верхній, правий нижній, лівий нижній) після застосування відступу та тіні.
- Чотири користувацькі кути в цьому порядку мають утворювати опуклу фігуру. Фігура у вигляді метелика (bow-tie) або увігнута фігура відхиляється з помилкою 400.
- Шаблони кружки та футболки використовують пласку область друку з легким затіненням. Дизайн не огортає вигин кружки.
- З `contain` будь-яка незакрита частина екрана пристрою залишається чорною, а будь-яка незакрита частина області друку показує продукт.
- Розмір результату залежить від шаблону (або вашого зображення шаблону) плюс відступ і тінь та підлягає тим самим обмеженням результату, що й Resize.
