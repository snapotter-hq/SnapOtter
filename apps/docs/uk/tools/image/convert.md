---
description: "Конвертуйте зображення між форматами, включно із сучасними форматами, як-от AVIF, JXL та HEIC."
i18n_source_hash: efed8299847c
i18n_provenance: human
i18n_output_hash: 950f82f189a7
i18n_hash_version: 2
---

# Конвертація зображення {#convert}

Конвертуйте зображення між форматами. Підтримує поширені веб-формати, а також спеціалізовані формати, як-от HEIC, JXL, BMP, ICO, JP2, QOI та PSD.

## Кінцева точка API {#api-endpoint}

`POST /api/v1/tools/image/convert`

Приймає дані форми multipart із файлом зображення та полем JSON `settings`.

## Параметри {#parameters}

| Параметр | Тип | Обов'язковий | За замовчуванням | Опис |
|-----------|------|----------|---------|-------------|
| format | string | Так | - | Цільовий формат: `jpg`, `png`, `webp`, `avif`, `tiff`, `gif`, `heic`, `heif`, `jxl`, `bmp`, `ico`, `jp2`, `qoi`, `psd`, `ppm`, `eps`, `tga` |
| quality | number | Ні | - | Якість вихідного файлу (1-100). Застосовується до форматів зі втратами, як-от jpg, webp, avif, heic. |

## Підтримувані вихідні формати {#supported-output-formats}

| Format | Тип | Примітки |
|--------|------|-------|
| jpg | Lossy | JPEG, найкраща сумісність |
| png | Lossless | Підтримує прозорість |
| webp | Both | Сучасний веб-формат, хороше стиснення |
| avif | Lossy | Формат нового покоління, чудове стиснення |
| tiff | Both | Робочі процеси друку/видавництва |
| gif | Lossless | Обмежено 256 кольорами |
| heic / heif | Lossy | Формат екосистеми Apple |
| jxl | Both | JPEG XL, формат нового покоління |
| bmp | Lossless | Нестиснена растрова карта |
| ico | Lossless | Формат значків Windows |
| jp2 | Lossy | JPEG 2000 |
| qoi | Lossless | Формат Quite OK Image |
| psd | Layered | Adobe Photoshop (потребує ImageMagick) |
| ppm | Lossless | Portable Pixmap (PPM/PGM/PBM) |
| eps | Vector | Encapsulated PostScript |
| tga | Lossless | Формат зображень Targa |

## Приклад запиту {#example-request}

Конвертувати у WebP:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/convert \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"format": "webp", "quality": 85}'
```

Конвертувати у PNG (без втрат):

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/convert \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"format": "png"}'
```

## Приклад відповіді {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.webp",
  "originalSize": 2450000,
  "processedSize": 680000
}
```

## Примітки {#notes}

- Розширення вихідного файлу автоматично оновлюється відповідно до цільового формату.
- Анімований GIF або WebP зберігає всі кадри, коли цільовий формат GIF, WebP або AVIF. Анімований AVIF кодується за допомогою FFmpeg. Для інших цільових форматів береться перший кадр.
- Багатосторінковий TIFF зберігає всі сторінки, коли цільовий формат TIFF.
- Вхідні дані SVG растеризуються з роздільною здатністю 300 DPI перед конвертацією.
- Конвертація PSD потребує встановлення ImageMagick на сервері.
- BMP, EPS, ICO, JP2, JXL, PPM, QOI та TGA використовують спеціалізовані CLI-кодувальники та обходять обробку Sharp.
- Кодування HEIC/HEIF використовує системну бібліотеку кодувальника HEIC.
- Вхідні формати широкі: JPEG, PNG, WebP, AVIF, TIFF, GIF, HEIC, RAW (CR2, NEF, ARW тощо), PSD, SVG, BMP та інші.
