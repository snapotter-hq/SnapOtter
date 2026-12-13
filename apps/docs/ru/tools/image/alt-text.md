---
description: "Создайте описание изображения одним предложением с локальной моделью BLIP."
i18n_source_hash: 6f7fa36535d1
i18n_provenance: machine
i18n_output_hash: 4733c1d40faf
i18n_hash_version: 2
---

# ИИ-описание изображения {#ai-alt-text}

Опишите изображение одним предложением, которое можно вставить в атрибут `alt`. Подпись создаётся на вашем сервере локальной моделью Salesforce BLIP, поэтому изображение не покидает вашу сеть.

## Конечная точка API {#api-endpoint}

`POST /api/v1/tools/image/alt-text`

Принимает данные multipart-формы с одним изображением и необязательной строкой JSON `settings`.

## Параметры {#parameters}

| Параметр | Значения | По умолчанию | Действие |
|----------|----------|--------------|----------|
| `length` | `short`, `medium`, `detailed` | `short` | Ограничивает текст примерно 80, 140 или 220 символами. |
| `style` | `neutral`, `descriptive` | `neutral` | Нейтральный даёт простое описание. Подробный просит более полную сцену. |

## Пример запроса {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/alt-text \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"length":"short","style":"neutral"}'
```

## Что вы получите {#what-you-get-back}

Результат: текстовый файл `.txt` с подписью. Результат задачи также содержит поля `caption`, `length`, `style` и `truncated`.

## Примечания {#notes}

- Подписи создаёт модель. Проверьте и отредактируйте текст перед публикацией.
- Требуется пакет `blip-image-captioning`. Без него маршрут отвечает `409 FEATURE_NOT_INSTALLED`.
- Первый запрос загружает модель и может занять больше времени.
- Анимированные изображения описываются по первому кадру.
