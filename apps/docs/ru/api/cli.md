---
description: "Клиент командной строки для самостоятельно размещённого сервера SnapOtter. Установка, настройка, команды, режим JSON и коды выхода."
i18n_source_hash: 1fd73e07cab0
i18n_provenance: machine
i18n_output_hash: 7dbef69f2202
i18n_hash_version: 2
---

# SnapOtter CLI {#snapotter-cli}

Клиент командной строки для самостоятельно размещённого сервера SnapOtter. Он загружает файл в инструмент, отслеживает задачу (синхронно `200` или в очереди `202`) и сохраняет результат, поэтому скриптам и CI-задачам не нужно собирать multipart-запросы с помощью curl.

CLI — это тонкий клиент поверх публичного API. Он не включает движки для изображений, медиа и документов.

## Установка {#install}

Пакет не опубликован в npm. Запускайте его из клона репозитория или подключите через link после сборки.

```bash
pnpm install

# Run from the checkout without building
pnpm cli --help

# Or build and link the binary
pnpm --filter @snapotter/cli build
cd packages/cli
pnpm link --global
snapotter --help
```

Требуется Node 22.22 или новее.

## Настройка {#configure}

Создайте API-ключ в SnapOtter в разделе Settings > API Keys. Токен сессии от `POST /api/auth/login` тоже подойдёт.

```bash
snapotter config set --url http://localhost:1349 --api-key si_...
snapotter config show
```

Файл записывается в `~/.config/snapotter/config.json` с правами `0600`. В Windows он следует `XDG_CONFIG_HOME` или `%USERPROFILE%\.config`. Изменить расположение можно через `--config` или `SNAPOTTER_CONFIG`.

Флаги имеют приоритет над переменными окружения, а переменные окружения — над файлом:

| Параметр | Флаг | Переменная окружения |
|---|---|---|
| URL сервера | `--url` | `SNAPOTTER_URL` |
| API-ключ | `--api-key` | `SNAPOTTER_API_KEY` |

В CI можно вообще обойтись без файла конфигурации:

```bash
SNAPOTTER_URL=https://snapotter.example.com \
SNAPOTTER_API_KEY=si_... \
  snapotter resize photo.jpg -s '{"width":800}'
```

## Использование {#use}

```bash
snapotter resize photo.jpg -s '{"width":800}'
snapotter run compress photo.jpg -s '{"quality":80}' -o small.jpg
snapotter run compress photo.jpg -s @settings.json
snapotter tools --section image
```

Идентификатор инструмента также может быть командой, поэтому `snapotter resize photo.jpg` равнозначно `snapotter run resize photo.jpg`.

Настройки передаются одним JSON-объектом, напрямую или как `@file`. `snapotter tools` выводит идентификаторы, известные этой сборке. Если CLI старше сервера, передайте необработанный путь через `--path image/new-tool`.

Без `-o` результат сохраняется в текущий каталог под именем файла, выбранным сервером. Существующий файл не перезаписывается, если не передан `--force`.

Ход выполнения выводится в stderr. При успехе stdout содержит только абсолютный путь к сохранённому файлу, поэтому `out=$(snapotter resize photo.jpg -s '{"width":100}')` работает.

### Пайплайны {#pipelines}

Эндпоинт пайплайнов в API принимает ту же загрузку, поэтому `run` может с ним работать:

```bash
snapotter run --pipeline @pipeline.json photo.jpg
```

```json
{ "steps": [ { "toolId": "resize", "settings": { "width": 1200 } } ] }
```

### Задачи в очереди {#queued-jobs}

Долгие инструменты, а также любой инструмент, у которого истекло окно синхронного ответа, возвращают `202`. CLI опрашивает `GET /api/v1/jobs/:jobId`, пока задача не завершится. Используйте `--timeout`, чтобы ограничить это ожидание (по умолчанию 300 секунд), и `--request-timeout` для каждого HTTP-запроса (по умолчанию 120 секунд).

Если время ожидания истекло, задача может всё ещё выполняться. Ошибка содержит её идентификатор:

```bash
snapotter job 6f1c8a52-... --wait -o result.png
snapotter job 6f1c8a52-... --json
```

### Режим JSON {#json-mode}

`--json` выводит один объект в stdout и отключает вывод хода выполнения. Ошибки тоже возвращаются в виде JSON с кодом выхода внутри.

```bash
snapotter run resize photo.jpg --json | jq -r .output
```

Формат при успехе:

```json
{
  "jobId": "6f1c8a52-...",
  "status": "completed",
  "output": "/abs/path/photo.png",
  "bytes": 48120,
  "downloadUrl": "/api/v1/download/6f1c8a52-.../photo.png",
  "warnings": null,
  "result": { "originalSize": 91234, "processedSize": 48120 }
}
```

Формат при ошибке:

```json
{ "error": { "message": "Authentication required", "exitCode": 4, "status": 401 } }
```

## Коды выхода {#exit-codes}

| Код | Значение |
|---|---|
| 0 | Успех |
| 1 | Непредвиденная ошибка |
| 2 | Ошибка использования (неверный флаг, отсутствует файл, неизвестный инструмент) |
| 3 | Ошибка конфигурации (нет URL или API-ключа) |
| 4 | Ошибка аутентификации |
| 5 | Ошибка сервера или сети |
| 6 | Задача завершилась с ошибкой или была отменена |
| 7 | Истекло время ожидания задачи |

## Ограничения {#limits}

- Один файл за вызов, если инструмент не принимает больше; передайте все файлы после идентификатора инструмента, и CLI отправит их отдельными частями `file`.
- Пакетные операции (`/batch`) и операции с библиотекой файлов пока не поддерживаются.
- Перед загрузкой файл целиком читается в память, поэтому очень большие видео пока лучше отправлять через `curl`.
