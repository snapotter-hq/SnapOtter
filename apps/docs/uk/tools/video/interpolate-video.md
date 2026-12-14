---
description: "Підвищує частоту кадрів відео, створюючи нові проміжні кадри."
i18n_source_hash: 2c574cf3a950
i18n_provenance: machine
i18n_output_hash: 96ae3e2cf582
i18n_hash_version: 2
---

# Інтерполяція відео {#interpolate-video}

Підвищує частоту кадрів відео, створюючи проміжні кадри з оцінкою руху. Кліп 30 fps стає справжнім 60 fps замість дублювання кожного кадру. Це сильно навантажує процесор і працює значно повільніше, ніж [Змінити FPS](/uk/tools/video/change-fps).

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/video/interpolate-video`

Приймає multipart-дані з відеофайлом і полем JSON `settings`.

## Parameters {#parameters}

| Параметр | Тип | Обов'язковий | За замовчуванням | Опис |
|-----------|------|----------|---------|-------------|
| mode | string | No | `fps` | `fps` задає абсолютну цільову частоту. `multiplier` множить вихідну частоту |
| fps | number | No | `60` | Цільова частота кадрів (1-240), використовується коли `mode` дорівнює `fps` |
| multiplier | number | No | `2` | Множник вихідної частоти, `2` або `4`, використовується коли `mode` дорівнює `multiplier` |
| quality | string | No | `standard` | `standard` або `high`. `high` розширює пошук руху й потребує помітно більше процесорного часу |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/interpolate-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"mode": "multiplier", "multiplier": 2}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip_interpolated.mp4",
  "originalSize": 12500000,
  "processedSize": 18400000
}
```

## Notes {#notes}

- Результат зберігає контейнер і звук джерела. Аудіодоріжку скопійовано, тому її тривалість і синхронізація не змінюються.
- Оцінка руху погано працює з перекриттями та різкими склейками, через що краї можуть розмазуватися. Якість `high` шукає ширше, але це не усуває.
- Множнику потрібна зчитувана вихідна частота кадрів. Файл без частоти або з частотою `0/0` відповідає 400 і просить указати цільову частоту.
- Цей інструмент працює як довге завдання. Десятихвилинний кліп 1080p при 2x може тривати багато хвилин.
