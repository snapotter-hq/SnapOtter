---
description: "Зменште розмір відеофайлу з контролем якості або до цільового розміру файлу."
i18n_source_hash: 6716a522c29c
i18n_provenance: human
i18n_output_hash: 0580960e927e
i18n_hash_version: 2
---

# Compress Video {#compress-video}

Зменшуйте розмір відеофайлів із налаштовуваною силою стиснення та необов'язковим зменшенням роздільної здатності або стискайте до цільового розміру файлу, щоб результат умістився в ліміт завантаження.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/video/compress-video`

Приймає дані форми multipart із відеофайлом і полем JSON `settings`. Це асинхронний ендпоінт: він одразу повертає `202 Accepted`, а прогрес передається через SSE за адресою `GET /api/v1/jobs/{jobId}/progress`.

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| mode | string | No | `"quality"` | Режим стиснення: `quality` або `targetSize` |
| quality | string | No | `"balanced"` | Сила стиснення: `light`, `balanced`, `strong`. Використовується, коли режим `quality` |
| resolution | string | No | `"original"` | Вихідна роздільна здатність: `original`, `1080p`, `720p`, `480p` |
| targetSizeKb | number | No | - | Цільовий розмір файлу в КБ (1 КБ = 1000 байтів). Обов'язковий у режимі `targetSize` |

## Example Request {#example-request}

Стиснути з рівнем якості та роздільною здатністю:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/compress-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"quality": "strong", "resolution": "720p"}'
```

Стиснути до цілі 10 МБ:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/compress-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"mode": "targetSize", "targetSizeKb": 10000}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

## Notes {#notes}

- Пресет `light` зберігає якість, близьку до оригінальної. Пресет `strong` агресивно зменшує розмір файлу за рахунок візуальної точності.
- Зменшення роздільної здатності (наприклад, з 4K до 720p) поєднується зі стисненням для значного зменшення розміру.
- Оновлення прогресу доступні через SSE за адресою `GET /api/v1/jobs/{jobId}/progress` до завершення завдання.
- У режимі `targetSize` інструмент обчислює бітрейт відео з цілі та визначеної тривалості відео, віднімає частку аудіодоріжки й кодує H.264 MP4. Він вимірює результат і повторює спробу один раз із нижчим бітрейтом, якщо файл усе ще перевищує ціль; результат завдання додає `targetKb` і `targetMet: true`.
- Цільовий режим завжди записує H.264 MP4. `quality` ігнорується, а `resolution` усе ще застосовується.
- Вебінтерфейс пропонує пресети Discord (10 МБ), WhatsApp (16 МБ) та Email (25 МБ), які надсилають `targetSizeKb` зі значеннями 10000, 16000 і 25000.
- Ціль, замала для переглядної картинки, відхиляється з `TARGET_SIZE_EXCEEDED` замість повернення слайд-шоу. Відео, тривалість якого не вдається визначити, завершується помилкою `MEDIA_UNDECODABLE`.
