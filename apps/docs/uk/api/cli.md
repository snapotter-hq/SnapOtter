---
description: "Клієнт командного рядка для самостійно розміщеного сервера SnapOtter. Встановлення, налаштування, команди, режим JSON і коди виходу."
i18n_source_hash: 1fd73e07cab0
i18n_provenance: machine
i18n_output_hash: 3917472d1e02
i18n_hash_version: 2
---

# SnapOtter CLI {#snapotter-cli}

Клієнт командного рядка для самостійно розміщеного сервера SnapOtter. Він завантажує файл в інструмент, відстежує завдання (синхронно `200` або в черзі `202`) і зберігає результат, тож скриптам і CI-завданням не потрібно збирати multipart-запити за допомогою curl.

CLI - це тонкий клієнт поверх публічного API. Він не містить рушіїв для зображень, медіа та документів.

## Встановлення {#install}

Пакет не опубліковано в npm. Запускайте його з клону репозиторію або підключіть через link після збирання.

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

Потрібен Node 22.22 або новіший.

## Налаштування {#configure}

Створіть API-ключ у SnapOtter у розділі Settings > API Keys. Токен сесії від `POST /api/auth/login` теж підійде.

```bash
snapotter config set --url http://localhost:1349 --api-key si_...
snapotter config show
```

Файл записується в `~/.config/snapotter/config.json` з правами `0600`. У Windows він слідує `XDG_CONFIG_HOME` або `%USERPROFILE%\.config`. Змінити розташування можна через `--config` або `SNAPOTTER_CONFIG`.

Прапорці мають пріоритет над змінними середовища, а змінні середовища - над файлом:

| Параметр | Прапорець | Змінна середовища |
|---|---|---|
| URL сервера | `--url` | `SNAPOTTER_URL` |
| API-ключ | `--api-key` | `SNAPOTTER_API_KEY` |

У CI можна взагалі обійтися без файлу конфігурації:

```bash
SNAPOTTER_URL=https://snapotter.example.com \
SNAPOTTER_API_KEY=si_... \
  snapotter resize photo.jpg -s '{"width":800}'
```

## Використання {#use}

```bash
snapotter resize photo.jpg -s '{"width":800}'
snapotter run compress photo.jpg -s '{"quality":80}' -o small.jpg
snapotter run compress photo.jpg -s @settings.json
snapotter tools --section image
```

Ідентифікатор інструмента також може бути командою, тож `snapotter resize photo.jpg` - те саме, що `snapotter run resize photo.jpg`.

Налаштування - це один JSON-об'єкт, безпосередньо або як `@file`. `snapotter tools` показує ідентифікатори, відомі цій збірці. Якщо CLI старіший за сервер, передайте необроблений шлях через `--path image/new-tool`.

Без `-o` результат зберігається в поточний каталог під іменем файлу, яке вибрав сервер. Наявний файл не перезаписується, якщо не передано `--force`.

Хід виконання виводиться в stderr. У разі успіху stdout містить лише абсолютний шлях до збереженого файлу, тож `out=$(snapotter resize photo.jpg -s '{"width":100}')` працює.

### Пайплайни {#pipelines}

Ендпоінт пайплайнів в API приймає те саме завантаження, тож `run` може ним керувати:

```bash
snapotter run --pipeline @pipeline.json photo.jpg
```

```json
{ "steps": [ { "toolId": "resize", "settings": { "width": 1200 } } ] }
```

### Завдання в черзі {#queued-jobs}

Довгі інструменти, а також будь-який інструмент, у якого минає вікно синхронної відповіді, повертають `202`. CLI опитує `GET /api/v1/jobs/:jobId`, доки завдання не завершиться. Використовуйте `--timeout`, щоб обмежити це очікування (типово 300 секунд), і `--request-timeout` для кожного HTTP-запиту (типово 120 секунд).

Якщо час очікування минув, завдання може ще виконуватися. Помилка містить його ідентифікатор:

```bash
snapotter job 6f1c8a52-... --wait -o result.png
snapotter job 6f1c8a52-... --json
```

### Режим JSON {#json-mode}

`--json` виводить один об'єкт у stdout і вимикає виведення ходу виконання. Помилки теж повертаються як JSON із кодом виходу всередині.

```bash
snapotter run resize photo.jpg --json | jq -r .output
```

Формат у разі успіху:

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

Формат у разі помилки:

```json
{ "error": { "message": "Authentication required", "exitCode": 4, "status": 401 } }
```

## Коди виходу {#exit-codes}

| Код | Значення |
|---|---|
| 0 | Успіх |
| 1 | Неочікувана помилка |
| 2 | Помилка використання (неправильний прапорець, відсутній файл, невідомий інструмент) |
| 3 | Помилка конфігурації (немає URL або API-ключа) |
| 4 | Помилка автентифікації |
| 5 | Помилка сервера або мережі |
| 6 | Завдання завершилося з помилкою або було скасоване |
| 7 | Минув час очікування завдання |

## Обмеження {#limits}

- Один файл за виклик, якщо інструмент не приймає більше; передайте всі файли після ідентифікатора інструмента, і CLI надішле їх окремими частинами `file`.
- Пакетні операції (`/batch`) та операції з бібліотекою файлів поки не підтримуються.
- Перед завантаженням увесь файл зчитується в пам'ять, тож дуже великі відео поки краще надсилати через `curl`.
