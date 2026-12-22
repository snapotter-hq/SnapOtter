---
description: "Видаляйте небажані об'єкти із зображень за допомогою AI-домальовування (LaMa), керованого маскою області для стирання."
i18n_source_hash: b286a8a48659
i18n_provenance: human
i18n_output_hash: f073b2287581
i18n_hash_version: 2
---

# Видалення об'єктів {#object-eraser}

Видаляйте небажані об'єкти із зображень за допомогою AI-домальовування (модель LaMa). Приймає зображення та маску, що вказує область для стирання.

## Кінцева точка API {#api-endpoint}

`POST /api/v1/tools/image/erase-object`

**Processing:** Асинхронна (повертає 202, опитуйте `/api/v1/jobs/{jobId}/progress` для отримання статусу через SSE)

**Model bundle:** `object-eraser-colorize` (1-2 GB)

## Параметри {#parameters}

| Параметр | Тип | Обов'язковий | За замовчуванням | Опис |
|-----------|------|----------|---------|-------------|
| file | file | Так | - | Файл вихідного зображення (multipart) |
| mask | file | Так | - | Зображення-маска (біле = область для стирання, чорне = зберегти). Має завантажуватися з іменем поля `mask` |
| format | string | Ні | `"auto"` | Вихідний формат: `auto`, `png`, `jpg`, `jpeg`, `webp`, `tiff`, `gif`, `avif`, `heic`, `heif`, `jxl` |
| quality | integer | Ні | `95` | Якість вихідного файлу (1-100) |
| qualityMode | string | Ні | `"fast"` | `fast` використовує LaMa. `hq` використовує інпейнтинг Stable Diffusion 1.5 і потребує пакета `inpaint-hq` (5-7 GB) |

## Приклад запиту {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/erase-object \
  -F "file=@photo.jpg" \
  -F "mask=@mask.png" \
  -F "format=png" \
  -F "quality=95"
```

## Відповідь {#response}

### Початкова відповідь (202 Accepted) {#initial-response-202-accepted}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

### Прогрес (SSE на `/api/v1/jobs/{jobId}/progress`) {#progress-sse-at-api-v1-jobs-jobid-progress}

```
event: progress
data: {"phase":"processing","stage":"Inpainting...","percent":70}
```

### Кінцевий результат (через SSE) {#final-result-via-sse}

```json
{
  "phase": "complete",
  "percent": 100,
  "result": {
    "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "downloadUrl": "/api/v1/download/{jobId}/photo_erased.png",
    "previewUrl": "/api/v1/download/{jobId}/preview.webp",
    "originalSize": 245000,
    "processedSize": 230000
  }
}
```

## Примітки {#notes}

- Потрібно встановити пакет моделі `object-eraser-colorize` (1-2 GB).
- Маска має бути того самого розміру, що й вихідне зображення. Білі пікселі позначають області для стирання; AI заповнює їх правдоподібним вмістом.
- За замовчуванням використовує LaMa (Large Mask Inpainting).
- `qualityMode=hq` спершу заповнює область маски з її оточення, а потім уточнює результат інпейнтингом Stable Diffusion 1.5. Без пакета `inpaint-hq` відповідає `409` із `code: "FEATURE_NOT_INSTALLED"`. На хості з CPU, ліміт пам'яті якого не вміщує модель, відповідає `422` ще до запуску. Налаштування моделі задаються змінними [`SD15_INPAINT_*`](/uk/guide/configuration#env-sd15-inpaint-dir).
- Для вихідних форматів, які не можна переглянути в браузері, поряд з основним виводом генерується попередній перегляд WebP.
- Підтримує вхідні формати HEIC/HEIF, RAW, TGA, PSD, EXR та HDR через автоматичне декодування.
