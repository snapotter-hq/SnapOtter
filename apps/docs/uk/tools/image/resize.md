---
description: "Змінюйте розмір зображень за пікселями, відсотками або з режимами вписування."
i18n_source_hash: 156bd44896ea
i18n_provenance: human
i18n_output_hash: c71a4c6af1b5
i18n_hash_version: 2
---

# Зміна розміру зображення {#resize}

Змінюйте розмір зображень, вказуючи точні розміри в пікселях, коефіцієнт масштабу у відсотках або режим вписування, який контролює, як зображення адаптується до цільових розмірів.

## Кінцева точка API {#api-endpoint}

`POST /api/v1/tools/image/resize`

Приймає дані форми multipart із файлом зображення та полем JSON `settings`.

## Параметри {#parameters}

| Параметр | Тип | Обов'язковий | За замовчуванням | Опис |
|-----------|------|----------|---------|-------------|
| width | integer | Ні | - | Цільова ширина в пікселях (максимум 16383) |
| height | integer | Ні | - | Цільова висота в пікселях (максимум 16383) |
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
