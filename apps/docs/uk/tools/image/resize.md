---
description: "Змінюйте розмір зображень за пікселями, відсотками, фізичним розміром при вибраному DPI або з режимами вписування."
i18n_source_hash: e46d9f139a0b
i18n_provenance: human
i18n_output_hash: ae4297c07b12
i18n_hash_version: 2
---

# Зміна розміру зображення {#resize}

Змінюйте розмір зображень, вказуючи точні розміри в пікселях, фізичний розмір у сантиметрах, міліметрах або дюймах при вибраному DPI, коефіцієнт масштабу у відсотках або режим вписування, який контролює, як зображення адаптується до цільових розмірів.

## Кінцева точка API {#api-endpoint}

`POST /api/v1/tools/image/resize`

Приймає дані форми multipart із файлом зображення та полем JSON `settings`.

## Параметри {#parameters}

| Параметр | Тип | Обов'язковий | За замовчуванням | Опис |
|-----------|------|----------|---------|-------------|
| width | number | Ні | - | Цільова ширина в пікселях, коли `unit` дорівнює `px` (максимум 16383), або фізичний розмір у вибраній одиниці |
| height | number | Ні | - | Цільова висота в пікселях, коли `unit` дорівнює `px` (максимум 16383), або фізичний розмір у вибраній одиниці |
| unit | string | Ні | `"px"` | Одиниця для `width` і `height`: `px`, `cm`, `mm` або `in`. Фізичні одиниці перетворюються на пікселі при `dpi` і не можуть поєднуватися з `percentage` або `preset` |
| dpi | integer | Ні | `300` | Роздільність друку, що використовується для перетворення фізичних одиниць і записується у вихідний файл, від 1 до 2400 |
| fit | string | Ні | `"contain"` | Як зображення вписується в розміри: `contain`, `cover`, `fill`, `inside`, `outside` |
| withoutEnlargement | boolean | Ні | `false` | Запобігти збільшенню, якщо зображення менше за ціль |
| percentage | number | Ні | - | Масштабувати за відсотком (наприклад, 50 для половинного розміру) |
| preset | string | Ні | - | ID полотна для соцмереж зі списку нижче. Задає ширину та висоту, а `fit` за замовчуванням установлює в `cover` |
| background | string | Ні | - | Шестизначний hex-колір заливки для `fit: "contain"` (наприклад, `"#ffffff"`). Без нього формати з альфа-каналом лишаються прозорими, а JPEG доповнюється чорним |

Потрібно вказати принаймні один з `width`, `height`, `percentage` або `preset`. Пресет задає розмір, тому не надсилайте його разом із `width`, `height` або `percentage`.

### Режими вписування {#fit-modes}

- **contain** - Змінити розмір, щоб вписатися в розміри, зберігаючи співвідношення сторін (може залишити порожній простір)
- **cover** - Змінити розмір, щоб покрити розміри, зберігаючи співвідношення сторін (може обрізати)
- **fill** - Розтягнути точно до розмірів (ігнорує співвідношення сторін)
- **inside** - Як `contain`, але тільки зменшує, ніколи не збільшує
- **outside** - Як `cover`, але тільки зменшує, ніколи не збільшує

### Пресети для соцмереж {#social-media-presets}

`preset` називає полотно платформи й задає його точні ширину та висоту, тож рахувати пікселі самостійно не потрібно. Сам пресет заповнює полотно з обрізанням (`fit: "cover"`). Установіть `fit: "contain"`, щоб натомість додати поля, а `background`, щоб вибрати колір заливки. API відхиляє невідомий ID пресета.

- Instagram: `instagram-post-square`, `instagram-story`, `instagram-profile`, `instagram-landscape-post`, `instagram-portrait-post`
- Twitter/X: `x-post-image`, `x-header`, `x-profile`
- Facebook: `facebook-post-image`, `facebook-cover`, `facebook-profile`, `facebook-event-cover`
- YouTube: `youtube-thumbnail`, `youtube-channel-banner`, `youtube-profile`
- LinkedIn: `linkedin-post-image`, `linkedin-banner`, `linkedin-profile`
- TikTok: `tiktok-video-cover`, `tiktok-profile`
- WhatsApp: `whatsapp-profile`
- Pinterest: `pinterest-pin`
- Threads: `threads-post-image`

### Фізичні розміри {#physical-sizes}

Установіть `unit` як `cm`, `mm` або `in`, щоб задати `width` і `height` як друкований розмір, а не піксельну сітку. Кожна сторона перетворюється на пікселі при `dpi` за допомогою `Math.round`, тому 3,5 см при 300 DPI дають 413 px. Укажіть один вимір, і інший слідуватиме співвідношенню сторін джерела, точно як у піксельному режимі.

Фізичний режим застосовує обмеження 16383 пікселі на сторону та загальну межу пікселів до перетвореного розміру, а не до надісланого числа. Він записує DPI у тег щільності вихідного файлу, щоб файл друкувався в заданому розмірі. `dpi` типово дорівнює 300 і приймає цілі числа від 1 до 2400.

Фізичний розмір не можна поєднувати з `percentage` або `preset`. Його також відхилено для анімованих APNG, багатосторінкових TIFF і форматів виводу, які не можуть зберігати тег щільності (WebP, GIF, AVIF, JXL). Спершу конвертуйте файл у PNG, JPEG або TIFF чи змініть розмір у пікселях.

## Приклад запиту {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"width": 800, "height": 600, "fit": "contain"}'
```

Зміна розміру за відсотком:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"percentage": 50}'
```

Зміна розміру до друкованого розміру:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"width": 3.5, "unit": "cm", "dpi": 300}'
```

## Приклад відповіді {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 980000
}
```

## Примітки {#notes}

- Максимальний розмір становить 16383 пікселі по будь-якій осі (обмеження Sharp/libvips).
- Вихідний формат збігається з вхідним. Вхідні дані HEIC, RAW, PSD та SVG автоматично декодуються перед обробкою.
- Орієнтація EXIF автоматично застосовується перед зміною розміру.
- Прапорець `withoutEnlargement` корисний для пакетної обробки, де деякі зображення можуть вже бути меншими за ціль.
