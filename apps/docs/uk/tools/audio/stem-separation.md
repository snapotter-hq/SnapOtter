---
description: "Розділіть пісню на вокал, ударні, бас та інші стеми за допомогою Demucs, окремими файлами в ZIP."
i18n_source_hash: 11a2747236fc
i18n_provenance: machine
i18n_output_hash: 44b91369994d
i18n_hash_version: 2
---

# Розділення на стеми {#stem-separation}

Розділіть пісню на стеми, які можна ремікшувати, семплувати або співати поверх них. Режим двох стемів дає вокал і все інше (акапелу та мінус). Режим чотирьох стемів дає ударні, бас, інше та вокал. Розділення виконується на вашому сервері за допомогою Demucs, тож трек ніколи не залишає вашу мережу.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/audio/stem-separation`

Приймає дані форми multipart з одним аудіофайлом та необов'язковим JSON-рядком `settings`.

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| mode | string | No | `"two-stem"` | `two-stem` повертає `vocals` та `accompaniment`. `four-stem` повертає `drums`, `bass`, `other` та `vocals`. |
| model | string | No | `"htdemucs"` | `htdemucs` є стандартною моделлю. `htdemucs_ft` запускає чотири донавчені моделі, триває приблизно вчетверо довше й розділяє трохи чистіше. |
| outputFormat | string | No | `"mp3"` | Формат кожного стему: `mp3` (320 kbps), `wav` (16 біт) або `flac` (16 біт). |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/stem-separation \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@song.mp3" \
  -F 'settings={"mode": "four-stem", "outputFormat": "wav"}'
```

## Example Response {#example-response}

Це асинхронний інструмент. API повертає `202 Accepted` негайно:

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

Відстежуйте прогрес через SSE за адресою `GET /api/v1/jobs/{jobId}/progress`. Коли завдання завершується, потік SSE доставляє кінцевий результат із `downloadUrl`. Завантаження є ZIP-архівом з назвою `<file>_stems.zip`, що містить по одному файлу на кожен стем, наприклад `song_vocals.wav` та `song_drums.wav`. Результат завдання перелічує назви стемів у `resultPayload.stems`.

## Notes {#notes}

- Потребує встановлення набору функцій **stem-separation**. Якщо набір недоступний, повертає `409` із кодом `FEATURE_NOT_INSTALLED`, відсутніми `feature`, `featureName` та `estimatedSize`. Набір займає приблизно 2-3 ГБ і містить ваги обох моделей, тому під час запиту нічого не завантажується.
- Розділення на CPU повільне: очікуйте в кілька разів більше за тривалість пісні, а з `htdemucs_ft` приблизно вчетверо більше. GPU від NVIDIA значно його прискорює.
- Підходить будь-який вхід, який сервер здатен декодувати. Він спершу перетворюється на стерео 44.1 kHz, тож моно-джерело дає два однакові канали для кожного стему.
- Стем може містити слабкі сліди інших інструментів. Так працює модель, це не помилка у файлі.
- Розділення на стеми завжди виконується на локальному допоміжному процесі ШІ і не переноситься на віддаленого працівника ШІ.
