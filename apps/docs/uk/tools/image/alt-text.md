---
description: "Створіть опис зображення одним реченням локальною моделлю BLIP."
i18n_source_hash: 6f7fa36535d1
i18n_provenance: machine
i18n_output_hash: d49d955a0152
i18n_hash_version: 2
---

# ШІ-опис зображення {#ai-alt-text}

Опишіть зображення одним реченням, яке можна вставити в атрибут `alt`. Підпис створюється на вашому сервері локальною моделлю Salesforce BLIP, тому зображення не залишає вашу мережу.

## Кінцева точка API {#api-endpoint}

`POST /api/v1/tools/image/alt-text`

Приймає дані multipart-форми з одним зображенням і необов'язковим рядком JSON `settings`.

## Параметри {#parameters}

| Параметр | Значення | Типово | Дія |
|----------|----------|--------|-----|
| `length` | `short`, `medium`, `detailed` | `short` | Обмежує текст приблизно 80, 140 або 220 символами. |
| `style` | `neutral`, `descriptive` | `neutral` | Нейтральний дає простий опис. Описовий просить повнішу сцену. |

## Приклад запиту {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/alt-text \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"length":"short","style":"neutral"}'
```

## Що ви отримаєте {#what-you-get-back}

Результат: текстовий файл `.txt` із підписом. Результат завдання також містить поля `caption`, `length`, `style` і `truncated`.

## Примітки {#notes}

- Підписи створює модель. Перегляньте й відредагуйте текст перед публікацією.
- Потрібен пакет `blip-image-captioning`. Без нього маршрут відповідає `409 FEATURE_NOT_INSTALLED`.
- Перший запит завантажує модель і може тривати довше.
- Анімовані зображення описуються за першим кадром.
