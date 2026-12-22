---
description: "Полный справочник REST API. Эндпоинты инструментов, пакетная обработка, конвейеры, файловая библиотека, аутентификация, команды и административные операции."
i18n_source_hash: 2be5240e2303
i18n_provenance: human
i18n_output_hash: 44db44084e9a
i18n_hash_version: 2
---

# Справочник REST API {#rest-api-reference}

Интерактивная документация API с примерами запросов и ответов доступна по адресу [http://localhost:1349/api/docs](http://localhost:1349/api/docs).

Машиночитаемые спецификации:
- `/api/v1/openapi.yaml` - спецификация OpenAPI 3.1
- `/llms.txt` - удобная для LLM сводка
- `/llms-full.txt` - полная удобная для LLM документация

## Ограничения частоты {#rate-limits}

Каждая операция проходит через глобальный ограничитель частоты, поэтому любой эндпоинт может вернуть `429`, когда клиент превышает своё окно, даже если операция не задаёт собственный лимит. Операции с собственным лимитом также указывают `429` в ответах. Заголовок `Retry-After` сообщает, когда повторить запрос.

## Аутентификация {#authentication}

Все эндпоинты требуют аутентификации, если `AUTH_ENABLED=false`.

### Токен сессии {#session-token}

После новой установки учётная запись по умолчанию `admin` должна сменить пароль, иначе вызов инструмента ниже не сработает. См. [Первый вход](#first-login).

```bash
# Login
curl -X POST http://localhost:1349/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"username":"admin","password":"admin"}'
# Returns: {"token":"<session-token>"}

# Use token (tool routes are POST multipart)
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer <session-token>" \
  -F "file=@photo.jpg" \
  -F 'settings={"width":800}'
```

Сессии истекают через 7 дней (настраивается через `SESSION_DURATION_HOURS`).

### Первый вход {#first-login}

Пока учётная запись по умолчанию `admin` не сменит пароль, её токен сессии получает `403` с кодом ошибки `MUST_CHANGE_PASSWORD` от большинства эндпоинтов, включая вызовы инструментов и создание API-ключей. То же относится к любой учётной записи, пароль которой сбросил администратор. Ответ на вход отмечает это полем `user.mustChangePassword: true`. Смените пароль с помощью токена сессии, полученного при входе:

```bash
curl -X POST http://localhost:1349/api/auth/change-password \
  -H "Authorization: Bearer <session-token>" \
  -H "Content-Type: application/json" \
  -d '{"currentPassword":"admin","newPassword":"<new-password>"}'
```

Сессия, отправившая запрос, остаётся действительной. Все остальные сессии учётной записи завершаются, а все её API-ключи отзываются. `SKIP_MUST_CHANGE_PASSWORD=true` отключает это требование; оно предназначено для CI и разработки.

### API-ключи {#api-keys}

```bash
# Create a key (returns key once - store it)
curl -X POST http://localhost:1349/api/v1/api-keys \
  -H "Authorization: Bearer <session-token>" \
  -H "Content-Type: application/json" \
  -d '{"name":"my-script"}'
# Returns: {"key":"si_<96 hex chars>","id":"...","name":"my-script"}

# Use the key
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_<your-key>" \
  -F "file=@photo.jpg" \
  -F 'settings={"width":800}'
```

Ключи имеют префикс `si_` и хранятся как scrypt-хеши: необработанный ключ показывается один раз и после этого получить его повторно невозможно.

### Эндпоинты аутентификации {#auth-endpoints}

| Метод | Путь | Доступ | Описание |
|--------|------|--------|-------------|
| `POST` | `/api/auth/login` | Публичный | Вход, получение токена сессии |
| `POST` | `/api/auth/logout` | Auth | Уничтожение текущей сессии |
| `GET` | `/api/auth/session` | Auth | Проверка текущей сессии |
| `POST` | `/api/auth/change-password` | Auth | Смена собственного пароля (аннулирует все остальные сессии и API-ключи) |
| `GET` | `/api/auth/users` | Admin | Список всех пользователей |
| `POST` | `/api/auth/register` | Admin (`users:manage`; полномочия на предлагаемую роль) | Создание нового пользователя |
| `PUT` | `/api/auth/users/:id` | Admin (`users:manage`; полномочия в отношении цели) | Обновление роли или команды пользователя |
| `POST` | `/api/auth/users/:id/reset-password` | Admin (`users:manage`; полномочия в отношении цели) | Сброс пароля пользователя |
| `DELETE` | `/api/auth/users/:id` | Admin (`users:manage`; полномочия в отношении цели) | Удаление пользователя |
| `GET` | `/api/v1/config/auth` | Публичный | Проверка, включена ли аутентификация и какие методы SSO доступны |
| `POST` | `/api/auth/mfa/enroll` | Auth | Начало регистрации TOTP MFA. Требует enterprise-функцию `mfa` |
| `POST` | `/api/auth/mfa/verify` | Auth | Подтверждение регистрации MFA кодом TOTP |
| `POST` | `/api/auth/mfa/complete` | Публичный | Завершение ожидающего запроса на вход через MFA |
| `POST` | `/api/auth/mfa/disable` | Auth | Отключение MFA для текущего пользователя |
| `POST` | `/api/auth/users/:id/mfa/reset` | Admin (`users:manage`; полномочия в отношении цели) | Сброс MFA для пользователя |
| `GET` | `/api/auth/oidc/login` | Публичный | Начало входа через OIDC, когда OIDC включён |
| `GET` | `/api/auth/oidc/callback` | Публичный | Callback авторизации OIDC |
| `GET` | `/api/auth/saml/metadata` | Публичный | XML-метаданные SAML SP, когда SAML включён |
| `GET` | `/api/auth/saml/login` | Публичный | Начало входа через SAML |
| `POST` | `/api/auth/saml/callback` | Публичный | Служба потребителя утверждений SAML |

Когда для пользователя включён MFA, `POST /api/auth/login` возвращает `{"requiresMfa":true,"mfaToken":"..."}` вместо токена сессии. Отправьте этот `mfaToken` вместе с кодом TOTP или кодом восстановления на `/api/auth/mfa/complete`.

`GET /api/v1/config/auth` returns `authEnabled`, `authMode`, `libraryEnabled`, `pipelinesEnabled`, `apiKeysEnabled`, `jobHistoryEnabled`, `toolPresetsEnabled` and `ssoEnforced` on every instance. `authMode` is `required`, `optional`, `disabled` or `sso`, and `breakGlassActive` reports whether an SSO-only instance has its time-limited local recovery window open. `libraryEnabled`, `pipelinesEnabled`, `apiKeysEnabled`, `jobHistoryEnabled` and `toolPresetsEnabled` are false on a no-login instance whose restricted anonymous role withholds the shared file library, saved pipelines, API keys, job history and cancellation, or tool presets. `authOptional` is true when the app stays open without a login and still shows a sign-in entry. OIDC adds `oidcEnabled`, `oidcProviderName` (null when unset) and `oidcLoginUrl` only when OIDC is enabled. SAML adds `samlEnabled`, `samlProviderName` and `samlLoginUrl` only when SAML is enabled and licensed. `defaultCredentialsActive` is present only when authentication is enabled. When authentication is disabled, or when it is optional and nobody has signed in, `anonymousRole` and `anonymousPermissions` describe the synthetic user. `ssoEnforced` stays false unless the instance is licensed for SSO enforcement.

### Разрешения {#permissions}

| Разрешение | Admin | User |
|-----------|:-----:|:----:|
| Использование инструментов | ✓ | ✓ |
| Собственные файлы/конвейеры/API-ключи | ✓ | ✓ |
| Просмотр файлов/конвейеров/ключей всех пользователей | ✓ | - |
| Запись настроек | ✓ | - |
| Управление пользователями и командами | ✓ | - |
| Управление брендингом | ✓ | - |

## Проверка состояния {#health-check}

| Метод | Путь | Доступ | Описание |
|--------|------|--------|-------------|
| `GET` | `/api/v1/health` | Публичный | Базовая проверка состояния. Возвращает `{"status":"healthy","version":"..."}` с кодом 200 или `{"status":"unhealthy"}` с кодом 503, если база данных недоступна. |
| `GET` | `/api/v1/readyz` | Публичный | Проба готовности. Проверяет PostgreSQL, Redis, дисковое пространство и S3, если он настроен. Возвращает 503, когда экземпляр не должен принимать трафик. |
| `GET` | `/api/v1/admin/health` | Admin (`system:health`) | Подробная диагностика, включая время работы, режим хранилища, состояние базы данных, состояние очереди и доступность GPU. |

## Использование инструментов {#using-tools}

Каждый инструмент следует одному и тому же шаблону:

```bash example
# Single file
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer <token>" \
  -F "file=@input.jpg" \
  -F 'settings={"width":800,"height":600}'

# Batch (returns ZIP)
curl -X POST http://localhost:1349/api/v1/tools/image/resize/batch \
  -H "Authorization: Bearer <token>" \
  -F "files=@a.jpg" \
  -F "files=@b.jpg" \
  -F 'settings={"width":800}'
```

`<section>` - это одно из `image`, `video`, `audio`, `pdf` или `files`.

- Загрузка - это `multipart/form-data`.
- `settings` - это JSON-строка с опциями конкретного инструмента.
- `clientJobId` - необязательное поле формы для корреляции прогресса, задаваемой вызывающей стороной.
- `fileId` - необязательное поле формы, ссылающееся на существующий элемент файловой библиотеки. Если оно присутствует, обработанный результат сохраняется как новая версия, и ответ включает `savedFileId`.
- **Быстрые инструменты** обычно возвращают JSON с кодом 200: `{"jobId":"...","downloadUrl":"/api/v1/download/<jobId>/<filename>","originalSize":1234,"processedSize":567}`. Получите обработанный файл из `downloadUrl`.
- **Любой поставленный в очередь инструмент** может вернуть JSON с кодом 202, если он долго выполняется или превышает окно синхронного ожидания: `{"jobId":"...","async":true,"statusUrl":"/api/v1/jobs/<jobId>","progressUrl":"/api/v1/jobs/<jobId>/progress"}`. Заголовок `Location` содержит тот же `statusUrl`. Подключитесь к SSE для отслеживания прогресса или опрашивайте [статус задания](#job-status), затем загрузите результат по завершении (см. [Отслеживание прогресса](#progress-tracking)).
- **Пакетные** маршруты возвращают ZIP-архив, передаваемый напрямую (с заголовком `X-Job-Id`), для инструментов, зарегистрированных в общем пакетном реестре.

## Справочник инструментов {#tools-reference}

### Пресеты конвертации {#conversion-presets}

Общий каталог включает 121 специальный эндпоинт пресетов конвертации, таких как `jpg-to-png`, `mov-to-mp4`, `m4a-to-mp3`, `pdf-to-jpg` и `excel-to-csv`. Пресеты - это полноценные маршруты инструментов:

`POST /api/v1/tools/<section>/<presetId>`

Каждый пресет фиксирует выходной формат и делегирует базовому инструменту, такому как `convert`, `convert-video`, `extract-audio`, `convert-audio`, `image-to-pdf`, `pdf-to-image`, `svg-to-raster` или `convert-spreadsheet`. Полную таблицу маршрутов и необязательные настройки см. в [Пресеты конвертации](/ru/tools/conversion-presets).

Пресеты сжатия работают так же. `compress-image-to-20kb`, `compress-image-to-50kb`, `compress-image-to-100kb`, `compress-image-to-200kb` и `compress-image-to-500kb` запускают `compress`; `compress-pdf-to-100kb`, `compress-pdf-to-200kb`, `compress-pdf-to-500kb`, `compress-pdf-to-1mb` и `compress-pdf-to-2mb` запускают `compress-pdf`. Каждый из них фиксирует `mode` в значении `targetSize`, а `targetSizeKb` в размере, указанном в его названии. Пять путей `compress-image-to-*kb` объявлены устаревшими, но по-прежнему работают. Вместо них вызывайте `compress` с `{"mode":"targetSize","targetSizeKb":N}`.

### Основное {#essentials}

| ID инструмента | Название | Ключевые настройки |
|---------|------|-------------|
| `resize` | Изменение размера | `width`, `height` (пиксели или физический размер, если `unit` равен `cm`/`mm`/`in`), `unit` (`px`/`cm`/`mm`/`in`), `dpi` (1-2400, по умолчанию 300), `fit` (cover/contain/fill/inside/outside), `percentage`, `withoutEnlargement`, `preset` (23 ID холстов для соцсетей), `background` (hex-цвет заливки полей для contain) |
| `crop` | Обрезка | `left`, `top`, `width`, `height`, `unit` (px/percent) |
| `document-scanner` | Сканировать документ | `corners` (percent), `mode` (color/grayscale/black-white), `maxDimension` |
| `rotate` | Поворот и отражение | `angle`, `horizontal` (bool), `vertical` (bool), `transparent` (bool; только PNG/WebP/AVIF/TIFF/JXL, JPEG/GIF остаются чёрными) |
| `convert` | Конвертация | `format` (jpg/png/webp/avif/tiff/gif/heic/heif), `quality` |
| `compress` | Сжатие | `mode` (quality/targetSize), `quality` (1–100), `targetSizeKb` |
| `signature-for-forms` | Подпись для форм | `width`, `height`, `background` (white/transparent), `format` (png/jpeg), `maxSizeKb`, `threshold` (1-254) |

### Оптимизация {#optimization}

| ID инструмента | Название | Ключевые настройки |
|---------|------|-------------|
| `optimize-for-web` | Оптимизация для веба | `format` (webp/jpeg/avif/png), `quality`, `maxWidth`, `maxHeight`, `progressive`, `stripMetadata` |
| `optimize-svg` | Оптимизация SVG | `precision` (0-8), `multipass` (bool), `removeMetadata` (bool), `pretty` (bool) |
| `strip-metadata` | Удаление метаданных | - |
| `edit-metadata` | Редактирование метаданных | `title`, `description`, `author`, `copyright`, `keywords`, `gps` (lat/lon), `dateTime` |
| `image-dpi` | Задать DPI изображения | `dpi` (1-2400, предустановки 72/96/150/300/600), `mode` (metadataOnly/resample) |
| `bulk-rename` | Массовое переименование | `pattern` (поддерживает `{n}`, `{date}`, `{original}`), `startIndex`, `padding` |
| `image-to-pdf` | Изображение в PDF | `pageSize` (A4/Letter/...), `orientation`, `margin`, `targetSize` ({value, unit}) |
| `favicon` | Генератор фавиконов | `padding`, `backgroundColor`, `borderRadius` - генерирует все стандартные размеры |

### Корректировки {#adjustments}

| ID инструмента | Название | Ключевые настройки |
|---------|------|-------------|
| `adjust-colors` | Настройка цветов | `brightness`, `contrast`, `exposure`, `saturation`, `temperature`, `tint`, `hue`, `sharpness`, `red`, `green`, `blue`, `effect` (none/grayscale/sepia/invert) |
| `sharpening` | Резкость | `method` (adaptive/unsharp-mask/high-pass), `sigma`, `m1`, `m2`, `x1`, `y2`, `y3`, `amount`, `radius`, `threshold`, `strength`, `kernelSize` (3/5), `denoise` (off/light/medium/strong) |
| `replace-color` | Замена цвета | `sourceColor`, `targetColor` (замена), `makeTransparent`, `tolerance` |
| `color-blindness` | Симуляция дальтонизма | `simulationType` (protanopia/deuteranopia/tritanopia/protanomaly/deuteranomaly/tritanomaly/achromatopsia/blueConeMonochromacy, по умолчанию "deuteranomaly") |
| `duotone` | Дуотон | `shadow` (hex), `highlight` (hex), `intensity` (0-100) |
| `pixelate` | Пикселизация | `blockSize` (2-128), `region` ({left, top, width, height} для частичной пикселизации) |
| `vignette` | Виньетка | `strength` (0.1-1), `color` (hex), `radius`, `softness`, `roundness`, `centerX`, `centerY` |

### AI-инструменты {#ai-tools}

Все AI-инструменты работают на вашем оборудовании: по умолчанию на CPU или на NVIDIA CUDA, когда доступен поддерживаемый графический процессор NVIDIA. Аппаратное ускорение iGPU Intel/AMD через VA-API, Quick Sync или OpenCL для AI-инференса сегодня не поддерживается. Интернет не требуется.

| ID инструмента | Название | AI-модель | Ключевые настройки |
|---------|------|---------|-------------|
| `remove-background` | Удаление фона | rembg (BiRefNet / U2-Net) | Этап 1: `model`, `edgeRefine` (0-3), `decontaminate`. Этап 2 (`/api/v1/tools/image/remove-background/effects`), `/batch` и конвейеры: `backgroundType` (transparent/color/gradient/blur, а также image на `/effects`), `backgroundColor`, `gradientColor1`, `gradientColor2`, `gradientAngle`, `blurEnabled`, `blurIntensity`, `shadowEnabled`, `shadowOpacity`, `outputFormat` (png/webp/avif) |
| `remove-gif-background` | Удаление фона GIF | rembg, кадр за кадром | `model`, `outputFormat` (webp/gif/apng), `backgroundType` (transparent/color/gradient/blur/image), `backgroundColor`, `gradientColor1`, `gradientColor2`, `gradientAngle`, `blurIntensity` (0-100), `shadowEnabled`, `shadowOpacity` (0-100), `edgeRefine` (0-3), `decontaminate` |
| `upscale` | Апскейл изображения | RealESRGAN | `scale` (2/4), `model`, `faceEnhance`, `denoise`, `format`, `quality` |
| `erase-object` | Ластик объектов | LaMa (ONNX) | Маска отправляется как вторая файловая часть (fieldname `mask`), `format`, `quality` |
| `ocr` | OCR / Извлечение текста | Tesseract (быстрый); RapidOCR + PP-OCR ONNX (сбалансированный/лучший) | `quality` (быстрый/сбалансированный/лучший), `language`, `enhance` |
| `blur-faces` | Размытие лиц / PII | MediaPipe | `blurRadius`, `sensitivity` |
| `smart-crop` | Умная обрезка | MediaPipe + Sharp | `mode` (subject/face/trim), `strategy` (attention/entropy), `width`, `height`, `padding`, `facePreset` (closeup/head-shoulders/upper-body/half-body), `sensitivity`, `threshold`, `padToSquare`, `padColor`, `targetSize`, `quality` |
| `remove-text-watermark` | Удаление текстового водяного знака | LaMa (ONNX) + Tesseract / RapidOCR | `regions`, `detect`, `sensitivity`, `padding`, `detector` (fast/balanced/best), `language`, `outputFormat` (png/jpeg/webp/avif), `quality` |
| `product-photo-finish` | Доводка фото товара | rembg (BiRefNet) + Sharp | `margin`, `liftStrength`, `backdrop` (keep/color), `backgroundColor`, `outputFormat` (png/jpeg/webp/avif), `quality` |
| `image-enhancement` | Улучшение изображения | На основе анализа | `mode` (auto/exposure/contrast/color/sharpness), `strength` |
| `enhance-faces` | Улучшение лиц | GFPGAN / CodeFormer | `model` (gfpgan/codeformer), `strength`, `sensitivity`, `centerFace` |
| `colorize` | AI-колоризация | DDColor | `intensity`, `model` |
| `alt-text` | AI Alt Text | Salesforce BLIP | `length` (short/medium/detailed), `style` (neutral/descriptive) |
| `noise-removal` | Удаление шума | Ступенчатое шумоподавление | `tier` (quick/balanced/quality/maximum), `strength`, `detailPreservation`, `colorNoise`, `format`, `quality` |
| `red-eye-removal` | Удаление красных глаз | Ориентиры лица + анализ цвета | `sensitivity`, `strength` |
| `restore-photo` | Восстановление фото | Многоступенчатый конвейер | `mode` (auto/light/heavy), `scratchRemoval`, `faceEnhancement`, `fidelity`, `denoise`, `denoiseStrength`, `colorize` |
| `passport-photo` | Фото на паспорт | Ориентиры MediaPipe | Двухфазный процесс. Анализ использует multipart `file`; генерация использует JSON с `countryCode`, `bgColor`, `printLayout` (none/4x6/a4), ориентирами, размерами изображения |
| `content-aware-resize` | Контентно-зависимое изменение размера | Seam carving (caire) | `width`, `height`, `protectFaces`, `blurRadius`, `sobelThreshold`, `square` |
| `transparency-fixer` | Исправление прозрачности PNG | BiRefNet HR-matting | `defringe` (0-100), `outputFormat` (png/webp) |
| `background-replace` | Замена фона | rembg (BiRefNet) | `backgroundType` (color/gradient), `color` (hex), `gradientColor1`, `gradientColor2`, `gradientAngle`, `feather` (0-20), `format` (png/webp) |
| `blur-background` | Размытие фона | rembg (BiRefNet) | `intensity` (1-100), `feather` (0-20), `format` (png/webp) |
| `ai-canvas-expand` | AI-расширение холста | LaMa (outpainting) | `extendTop`, `extendRight`, `extendBottom`, `extendLeft` (px), `tier` (fast/balanced/high), `format`, `quality` |

### Водяной знак и наложение {#watermark-overlay}

| ID инструмента | Название | Ключевые настройки |
|---------|------|-------------|
| `watermark-text` | Текстовый водяной знак | `text`, `font`, `fontSize`, `color`, `opacity`, `position`, `rotation`, `tile` |
| `watermark-image` | Водяной знак-изображение | `opacity`, `position`, `scale` - второй файл является водяным знаком |
| `text-overlay` | Наложение текста | `text`, `font`, `fontSize`, `color`, `x`, `y`, `background`, `padding`, `borderRadius` |
| `compose` | Композиция изображений | `x`, `y`, `opacity`, `blend` - второй файл накладывается поверх |
| `meme-generator` | Генератор мемов | `templateId`, `textLayout` (top-bottom/top-only/bottom-only/center/side-by-side), `textBoxes` ([{id, text}]), `fontFamily` (anton/arial-black/comic-sans/montserrat/bebas-neue/permanent-marker/roboto), `fontSize`, `textColor`, `strokeColor`, `textAlign`, `allCaps`. Поддерживает режим шаблона (тело JSON с `templateId`) или режим пользовательского изображения (multipart с файлом). |
| `annotate` | Аннотирование | Необязательный второй файл `file` (прозрачный слой PNG) или декларативные `annotations` (`arrow`, `rect`, `ellipse`, `line`, `text`, `blur`), `format` (auto/png/jpeg/webp/avif/tiff), `quality` (1-100) |

### Утилиты {#utilities}

| ID инструмента | Название | Ключевые настройки |
|---------|------|-------------|
| `info` | Информация об изображении | - (возвращает width, height, format, size, channels, hasAlpha, DPI, EXIF) |
| `compare` | Сравнение изображений | `mode` (side-by-side/overlay/diff), `diffThreshold` - второй файл является целью сравнения |
| `find-duplicates` | Поиск дубликатов | `threshold` (расстояние перцептивного хеша, по умолчанию 8) - несколько файлов |
| `color-palette` | Цветовая палитра | `count` (количество доминирующих цветов), `format` (hex/rgb) |
| `qr-generate` | Генератор QR-кодов | `data`, `size`, `margin`, `colorDark`, `colorLight`, `errorCorrectionLevel`, `dotStyle`, `cornerStyle`, `logo` (необязательный файл) |
| `barcode-read` | Считыватель штрихкодов | - (автоматически определяет QR, EAN, Code128, DataMatrix и т. д.) |
| `image-to-base64` | Изображение в Base64 | `format` (data-uri/plain), `mimeType` |
| `html-to-image` | HTML в изображение | `url`, `format` (png/jpg/webp), `quality`, `fullPage`, `devicePreset` (desktop/tablet/mobile/custom), `viewportWidth`, `viewportHeight` |
| `histogram` | Гистограмма | `scale` (linear/log) - возвращает график RGB-гистограммы + статистику по каналам |
| `lqip-placeholder` | LQIP-заполнитель | `width` (4-64), `blur`, `strategy` (blur/pixelate/solid), `format` (webp/png/jpeg), `quality` |
| `barcode-generate` | Генератор штрихкодов | `text`, `type` (code128/ean13/upca/code39/itf14/datamatrix), `scale` (1-8), `includeText` (bool). Тело JSON, без загрузки файла. |
| `aspect-ratio-calculator` | Калькулятор соотношения сторон | `width`, `height`, `newWidth`, `newHeight`, `round` (bool). Тело JSON, без загрузки файла; возвращает недостающее значение. |

### Компоновка и композиция {#layout-composition}

| ID инструмента | Название | Ключевые настройки |
|---------|------|-------------|
| `collage` | Коллаж / Сетка | `template`, `gap`, `backgroundColor`, `borderRadius` - несколько файлов |
| `stitch` | Сшивка / Объединение | `direction` (horizontal/vertical/grid), `gap`, `backgroundColor`, `alignment` - несколько файлов |
| `split` | Разделение изображения | `mode` (grid/rows/cols), `rows`, `cols`, `tileWidth`, `tileHeight` |
| `multi-photo-extract` | Извлечь фотографии | `backgroundTolerance` (1-255), `minArea` (0.1-50, percent of page), `maxPhotos` (1-50), `padding` (0-200 px), `outputFormat` (png/jpg/webp), `quality` (1-100) |
| `border` | Рамка и обрамление | `width`, `color`, `style` (solid/gradient/pattern), `borderRadius`, `padding`, `shadow` |
| `beautify` | Оформление скриншота | `backgroundType` (solid/linear-gradient/radial-gradient/image/transparent), `gradientStops`, `padding`, `borderRadius`, `shadowPreset`, `frame` (none/macos-light/macos-dark/windows-light/windows-dark/browser-light/browser-dark/iphone/macbook/ipad/...), `socialPreset` (none/twitter/linkedin/instagram-square/instagram-story/facebook/producthunt), `watermarkText`, `outputFormat` |
| `mockup-generator` | Генератор макетов | `template` (iphone/ipad/macbook/phone-tilted/monitor/poster-frame/poster-angled/mug/tshirt/custom), `customCorners`, `fit` (cover/contain/stretch), `backgroundType`, `padding`, `shadowPreset`, `outputFormat` |
| `circle-crop` | Круглая обрезка | `zoom` (1-5), `offsetX`, `offsetY`, `borderWidth`, `borderColor`, `background` (transparent/hex), `outputSize` |
| `rounded-crop` | Обрезка со скруглением | `shape` (rounded-square/squircle), `cornerRadius` (0-50, процент от меньшей стороны), `zoom` (1-5), `offsetX`, `offsetY`, `borderWidth`, `borderColor`, `background` (transparent/hex), `outputSize` |
| `image-pad` | Отступы изображения | `target` (16:9/9:16/1:1/4:3/3:4/custom), `ratioW`, `ratioH`, `background` (color/transparent/blur), `color` (hex), `padding` (0-50%) |
| `sprite-sheet` | Спрайт-лист | `columns` (1-16), `padding`, `background` (hex), `format` (png/webp/jpeg), `quality` - несколько файлов (2-64 изображения) |

### Формат и конвертация {#format-conversion}

| ID инструмента | Название | Ключевые настройки |
|---------|------|-------------|
| `svg-to-raster` | SVG в растр | `format` (png/jpeg/webp/avif/tiff/gif/heif), `width`, `height`, `scale`, `dpi`, `background` |
| `vectorize` | Изображение в SVG | `colorMode` (bw/color), `threshold`, `colorPrecision`, `filterSpeckle`, `pathMode` (none/polygon/spline) |
| `gif-tools` | Инструменты GIF | `mode` (resize/optimize/speed/reverse/extract/rotate), `width`, `height`, `percentage`, `colors` (2/4/16/256), `dither`, `effort`, `speedFactor`, `extractMode` (single/range/all), `frameNumber`, `frameStart`, `frameEnd`, `extractFormat` (png/webp), `angle` (90/180/270), `flipH`, `flipV`, `loop` |
| `gif-webp` | Конвертер GIF/WebP | `quality` (1-100), `lossless` (bool), `resizePercent` (10-100) |

### Инструменты для видео {#video-tools}

| ID инструмента | Название | Ключевые настройки |
|---------|------|-------------|
| `convert-video` | Конвертация видео | `format` (mp4/mov/webm/avi/mkv), `quality` (high/balanced/small) |
| `compress-video` | Сжатие видео | `mode` (quality/targetSize), `quality` (light/balanced/strong), `resolution` (original/1080p/720p/480p), `targetSizeKb` |
| `trim-video` | Обрезка видео | `mode` (range/ends), `startS`, `endS`, `cutStartS`, `cutEndS`, `precise` (bool, покадрово точный срез) |
| `mute-video` | Отключение звука видео | - |
| `video-to-gif` | Видео в GIF | `fps` (1-30), `width`, `startS`, `durationS` (макс. 60 с) |
| `resize-video` | Изменение размера видео | `width`, `height`, `preset` (custom/2160p/1440p/1080p/720p/480p/360p) |
| `crop-video` | Обрезка кадра видео | `width`, `height`, `x`, `y` |
| `rotate-video` | Поворот видео | `transform` (cw90/ccw90/180/hflip/vflip) |
| `change-fps` | Изменение FPS | `fps` (1-120) |
| `interpolate-video` | Интерполяция видео | `mode` (fps/multiplier), `fps` (1-240), `multiplier` (2/4), `quality` (standard/high) |
| `upscale-video` | Увеличение видео | `scale` (2/4) |
| `video-color` | Цвет видео | `brightness`, `contrast`, `saturation`, `gamma` |
| `video-speed` | Скорость видео | `factor` (0.25-4), `keepPitch` (bool) |
| `reverse-video` | Реверс видео | - (по умолчанию макс. 5 минут; `REVERSE_VIDEO_MAX_DURATION_S`) |
| `video-loudnorm` | Нормализация звука | - (EBU R128) |
| `aspect-pad` | Отступы по соотношению сторон | `target` (16:9/9:16/1:1/4:5/4:3/3:4/custom), `ratioW`, `ratioH`, `fill` (pad/blur/crop), `color` (hex), `blur` (2-50) |
| `blur-pad` | Отступы с размытием | `target` (16:9/9:16/1:1/4:3/3:4), `blur` (2-50) |
| `watermark-video` | Водяной знак на видео | `text`, `position`, `fontSize`, `opacity`, `color` |
| `stabilize-video` | Стабилизация видео | `smoothing` (5-60, в кадрах) |
| `gif-to-video` | GIF в видео | `format` (mp4/webm/mov) |
| `video-to-webp` | Видео в WebP | `fps`, `width`, `quality`, `loop` (bool) |
| `video-to-avif` | Видео в AVIF | `fps` (1-30), `width` (64-1280), `startS`, `durationS` (макс. 60 с), `quality` (1-100), `loop` (bool) |
| `video-to-frames` | Видео в кадры | `mode` (all/nth/timestamps), `n`, `timestamps`, `format` (png/jpg) |
| `merge-videos` | Объединение видео | - (несколько файлов, приведённых к разрешению первого видео) |
| `replace-audio` | Замена аудио | - (видео + аудиофайл, два файла) |
| `burn-subtitles` | Вшивание субтитров | `fontSize` (8-72) - видео + файл субтитров |
| `embed-subtitles` | Встраивание субтитров | `language` (код ISO 639-2/B) - видео + файл субтитров |
| `extract-subtitles` | Извлечение субтитров | - (выводит SRT) |
| `convert-subtitles` | Конвертировать субтитры | `format` (srt/vtt/ass), `encoding` (auto/utf-8/windows-1252/windows-1250/windows-1251/windows-1256/iso-8859-2/gb18030/big5/shift_jis/euc-kr) |
| `images-to-video` | Изображения в видео | `secondsPerImage` (0.5-10), `resolution` (1080p/720p/square), `fps` - несколько файлов |
| `video-metadata` | Очистка метаданных видео | - |
| `auto-subtitles` | Автосубтитры (AI) | `language` (auto/en/de/fr/es/zh/ja/ko/id/th/vi), `format` (srt/vtt) |
| `extract-audio` | Извлечение аудио | `format` (mp3/wav/m4a/ogg) |

### Инструменты для аудио {#audio-tools}

| ID инструмента | Название | Ключевые настройки |
|---------|------|-------------|
| `convert-audio` | Конвертация аудио | `format` (mp3/wav/ogg/flac/m4a), `mode` (bitrate/targetSize), `bitrateKbps` (32-320), `targetSizeKb`, `sampleRate` |
| `trim-audio` | Обрезка аудио | `mode` (range/ends), `startS`, `endS`, `cutStartS`, `cutEndS` |
| `volume-adjust` | Регулировка громкости | `gainDb` (-30 до 30) |
| `normalize-audio` | Нормализация звука | - (EBU R128, -16 LUFS) |
| `fade-audio` | Затухание аудио | `fadeInS` (0-30), `fadeOutS` (0-30); хотя бы одно из значений должно быть больше 0 |
| `reverse-audio` | Реверс аудио | - |
| `audio-speed` | Скорость аудио | `factor` (0.25-4) |
| `pitch-shift` | Сдвиг тона | `semitones` (-12 до 12) |
| `audio-channels` | Аудиоканалы | `mode` (stereo-to-mono/mono-to-stereo/swap) |
| `silence-removal` | Удаление тишины | `thresholdDb` (-80 до -20), `minSilenceS` (0.1-5) |
| `noise-reduction` | Шумоподавление | `strength` (light/medium/strong) |
| `merge-audio` | Объединение аудио | `format` (mp3/wav/flac/m4a) - несколько файлов |
| `split-audio` | Разделение аудио | `mode` (time/parts/silence), `segmentS`, `parts`, `thresholdDb`, `minSilenceS` |
| `ringtone-maker` | Создание рингтона | `startS`, `durationS` (1-30) |
| `waveform-image` | Изображение осциллограммы | `width`, `height`, `color` (hex) |
| `waveform-to-audio` | Волновая форма в аудио | `duration` (0.5-120), `carrier` (tone/noise), `frequency` (40-12000), `gainDb` (-30 to 24), `channelMode` (mono/stereo) |
| `audio-metadata` | Метаданные аудио | `strip` (bool), `title`, `artist`, `album` |
| `transcribe-audio` | Транскрибация аудио (AI) | `language` (auto/en/de/fr/es/zh/ja/ko/id/th/vi), `outputFormat` (txt/srt/vtt) |
| `stem-separation` | Разделение на стемы (AI) | `mode` (two-stem/four-stem), `model` (htdemucs/htdemucs_ft), `outputFormat` (mp3/wav/flac) |

### Инструменты для документов {#document-tools}

| ID инструмента | Название | Ключевые настройки |
|---------|------|-------------|
| `merge-pdf` | Объединение PDF | - (несколько файлов, до 20 PDF) |
| `split-pdf` | Разделение PDF | `mode` (range/every), `range`, `everyN` (1-500) |
| `compress-pdf` | Сжатие PDF | `mode` (quality/targetSize), `quality` (1-100), `targetSizeKb` |
| `rotate-pdf` | Поворот PDF | `angle` (90/180/270), `range` (диапазон страниц) |
| `extract-pages` | Извлечение страниц | `range` (синтаксис qpdf, напр. "1-5,8,10-z") |
| `remove-pages` | Удаление страниц | `pages` (диапазон qpdf для удаления) |
| `organize-pdf` | Упорядочивание PDF | `order` (порядок страниц qpdf, напр. "3,1,2,5-z") |
| `multi-tool-pdf` | PDF-мультиинструмент | `items` (план страниц, `[{doc, page, rot}]`, до 1200 страниц), `pageCounts` - несколько файлов (до 20 PDF) |
| `protect-pdf` | Защита PDF | `userPassword`, `ownerPassword` (AES-256) |
| `unlock-pdf` | Снятие защиты PDF | `password` |
| `repair-pdf` | Восстановление PDF | - |
| `linearize-pdf` | Веб-оптимизация PDF | - (линеаризация для быстрого веб-просмотра) |
| `grayscale-pdf` | PDF в оттенки серого | - |
| `pdfa-convert` | Конвертация PDF/A | - (архивный PDF/A-2) |
| `crop-pdf` | Обрезка PDF | `mode` (uniform/sides/region), `margin` (0-2000 пунктов), `top`/`right`/`bottom`/`left`, `x`/`y`/`width`/`height` |
| `resize-pdf-pages` | Изменить размер страниц PDF | `pageSize` (`4x6in`, `100x150mm`, `a4`, `a5`, `a6`, `letter`, `legal`, `custom`), `width`, `height`, `unit` (`in`, `mm`), `keepOrientation` |
| `nup-pdf` | N-up PDF | `perSheet` (2/3/4/8/9/12/16), `border` (по умолчанию: true), `margin` (пункты, 0-72, по умолчанию: 0) |
| `booklet-pdf` | Буклет PDF | `perSheet` (2/4/6/8) |
| `watermark-pdf` | Водяной знак PDF | `text`, `position`, `fontSize`, `opacity`, `rotation` |
| `pdf-page-numbers` | Номера страниц PDF | `position` (bl/bc/br/tl/tc/tr), `fontSize` |
| `flatten-pdf` | Сведение PDF | - (запекает формы и аннотации) |
| `fill-pdf-form` | Заполнить PDF-форму | `fields` (object), `flatten` (bool) |
| `redact-pdf` | Редактирование (редакция) PDF | `terms` (string[]), `areas` (`{page,x,y,w,h}[]`), `fill` (black/white), `caseSensitive` (bool) |
| `annotate-pdf` | Аннотации в PDF | `items` (`{page,x,y,w,h}`) |
| `edit-pdf` | PDF Editor | Пользовательский multipart-маршрут с PDF `file` (и `password` для зашифрованного) или `sessionId` редактора, плюс JSON документа правок `ops` |
| `sign-pdf` | Подписание PDF | Пользовательский multipart-маршрут с PDF `file`, файлами подписи `sig0`, `sig1` и JSON-массивом `placements` |
| `pdf-to-text` | PDF в текст | - |
| `pdf-to-excel` | PDF в Excel | `mode` (tables/text), `output` (xlsx/csv), `pages` |
| `pdf-to-word` | PDF в Word | - |
| `extract-pdf-images` | Извлечь изображения из PDF | `pages` (all/range), `minSize`, `format` (original/png/jpg) |
| `pdf-to-markdown` | PDF в Markdown | - (возвращает файл `.md`) |
| `pdf-metadata` | Метаданные PDF | `title`, `author`, `subject`, `keywords`, `stripAll` |
| `convert-document` | Конвертация документа | `format` (docx/odt/rtf/txt) |
| `convert-presentation` | Конвертация презентации | `format` (pptx/odp) |
| `convert-spreadsheet` | Конвертация таблицы | `format` (xlsx/ods/csv) |
| `excel-to-pdf` | Excel в PDF | - |
| `word-to-pdf` | Word в PDF | - |
| `unlock-office` | Разблокировать файл Office | `password` (необязательно) |
| `powerpoint-to-pdf` | PowerPoint в PDF | - |
| `html-to-pdf` | HTML в PDF | - (удалённые ресурсы отключены) |
| `docx-to-markdown` | Word в Markdown | - (ZIP, если в документе есть изображения) |
| `markdown-to-docx` | Markdown в Word | - |
| `markdown-to-html` | Markdown в HTML | - |
| `markdown-to-pdf` | Markdown в PDF | - (удалённые ресурсы отключены) |
| `epub-convert` | Конвертация EPUB | `format` (pdf/docx/html/md) |
| `to-epub` | Конвертация в EPUB | - (принимает .docx, .md, .html, .txt) |
| `ocr-pdf` | PDF OCR (AI) | `quality` (fast/balanced/best), `language` (auto/en/de/fr/es/zh/ja/ko), `pages` |
| `pdf-to-image` | PDF в изображение | `pages` (all/range), `format`, `dpi`, `quality` |
| `pdf-to-jpg` | PDF в JPG | `pages`, `dpi`, `quality`, `colorMode` |
| `pdf-to-png` | PDF в PNG | `pages`, `dpi`, `quality`, `colorMode` |
| `pdf-to-tiff` | PDF в TIFF | `pages`, `dpi`, `quality`, `colorMode` |

### Инструменты для файлов {#file-tools}

| ID инструмента | Название | Ключевые настройки |
|---------|------|-------------|
| `chart-maker` | Конструктор диаграмм | `kind` (bar/line/pie), `title`, `width`, `height` |
| `csv-excel` | CSV в Excel | `sheet` (номер листа для входа XLSX) - двунаправленный |
| `csv-json` | CSV в JSON | `pretty` (bool) - двунаправленный |
| `csv-to-sql` | CSV / Excel в SQL | `tableName`, `dialect` (postgres/mysql/sqlite), `createTable` (bool), `rowsPerInsert` (1-1000), `sheet` (лист XLSX) |
| `json-xml` | JSON в XML | `pretty` (bool) - двунаправленный |
| `split-csv` | Разделение CSV | `rowsPerFile` (1-1000000), `keepHeader` (bool) |
| `merge-csvs` | Объединение CSV | - (несколько файлов, совпадающие столбцы) |
| `merge-text` | Объединение текстовых файлов | `separator` (blank-line/rule/filename-heading) - несколько файлов, 2-50 файлов |
| `yaml-json` | YAML / JSON | - (двунаправленный) |
| `xml-to-csv` | XML в CSV | - (автоматически находит повторяющиеся элементы) |
| `convert-font` | Конвертация шрифтов | `format` (ttf, otf, woff, woff2) |
| `convert-case` | Изменить регистр | `text`, `mode` (upper/lower/sentence/title/capitalized/inverse/alternating/camel/pascal/snake/kebab), `locale` (тег BCP 47). Тело JSON, без загрузки файла; возвращает преобразованный текст. |
| `proportion-calculator` | Калькулятор пропорций | `a`, `b`, `c`, `mode` (direct/inverse). Тело JSON, без загрузки файла; возвращает недостающее значение. |
| `base64` | Кодирование / декодирование Base64 | `text`, `mode` (encode/decode), `urlSafe` (bool). Тело JSON, без загрузки файла; возвращает преобразованный текст. |
| `excel-to-csv` | Excel в CSV | специальный пресет конвертации на основе `convert-spreadsheet` |
| `otf-to-ttf` | OTF в TTF | специальный пресет конвертации на основе `convert-font` |
| `woff-to-ttf` | WOFF в TTF | специальный пресет конвертации на основе `convert-font` |
| `woff2-to-ttf` | WOFF2 в TTF | специальный пресет конвертации на основе `convert-font` |
| `ttf-to-woff2` | TTF в WOFF2 | специальный пресет конвертации на основе `convert-font` |
| `create-zip` | Создание ZIP | - (несколько файлов, 2-50 файлов) |
| `extract-zip` | Извлечение ZIP | - (защита от zip-бомб) |

### HTML в изображение {#html-to-image}

Снимок веб-страницы в виде изображения. В отличие от других инструментов, этот эндпоинт принимает `application/json` вместо multipart-формы (загрузка файла не требуется).

**Эндпоинт:** `POST /api/v1/tools/image/html-to-image`

**Content-Type:** `application/json`

| Параметр | Тип | По умолчанию | Описание |
|-----------|------|---------|-------------|
| `url` | string | (обязательно) | URL для захвата (только http/https) |
| `format` | string | `"png"` | Выходной формат: `jpg`, `png`, `webp` |
| `quality` | number | `90` | Качество 1-100 (только JPG/WebP) |
| `fullPage` | boolean | `false` | Захват всей прокручиваемой страницы |
| `devicePreset` | string | `"desktop"` | `desktop`, `tablet`, `mobile`, `custom` |
| `viewportWidth` | number | `1280` | Пользовательская ширина области просмотра 320-3840 |
| `viewportHeight` | number | `720` | Пользовательская высота области просмотра 320-2160 |
| `clientJobId` | string | (генерируется) | Собственный идентификатор задания, чтобы открыть поток прогресса до прихода ответа |

**Пример:**

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/html-to-image \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"url": "https://snapotter.com", "format": "png", "devicePreset": "desktop"}'
```

**Ответ:**

```json
{
  "jobId": "uuid",
  "downloadUrl": "/api/v1/download/{jobId}/screenshot.png",
  "originalSize": 0,
  "processedSize": 54321
}
```

Захват выполняется как задание в очереди. Если он завершается в пределах окна синхронного ожидания, вы получаете результат выше с кодом `200`. Более медленный захват отвечает `202` с `{"jobId":"...","async":true}`; отслеживайте его, как описано в разделе [Отслеживание прогресса](#progress-tracking). До версии 2.3.0 этот эндпоинт всегда ждал и отвечал `200`, поэтому скрипты, которые обрабатывают только `200`, должны обрабатывать и `202`.

### Подмаршруты инструментов {#tool-sub-routes}

Некоторые инструменты предоставляют дополнительные эндпоинты помимо стандартного `POST /api/v1/tools/<section>/<toolId>`:

| Метод | Путь | Описание |
|--------|------|-------------|
| `GET` | `/api/v1/tools/popular` | Возвращает популярные ID инструментов, откатываясь к кураторскому списку по умолчанию, когда данных об использовании мало |
| `POST` | `/api/v1/tools/image/remove-background/effects` | Применяет фоновые эффекты (color/gradient/blur/shadow) без повторного запуска AI. Использует кешированную маску от исходного удаления. |
| `POST` | `/api/v1/tools/image/edit-metadata/inspect` | Читает существующие метаданные EXIF/IPTC/XMP из изображения |
| `POST` | `/api/v1/tools/image/strip-metadata/inspect` | Проверка полей метаданных перед удалением |
| `POST` | `/api/v1/tools/image/passport-photo/analyze` | Фаза 1: AI-детекция лиц + удаление фона. Возвращает ориентиры лица и кешированные данные. |
| `POST` | `/api/v1/tools/image/passport-photo/generate` | Фаза 2: Обрезка, изменение размера и разбиение на плитки с использованием кешированного анализа. Без повторного запуска AI. |
| `POST` | `/api/v1/tools/image/gif-tools/info` | Получение метаданных GIF (количество кадров, размеры, длительность) |
| `POST` | `/api/v1/tools/pdf/pdf-to-image/info` | Получение метаданных PDF (количество страниц, размеры) |
| `POST` | `/api/v1/tools/pdf/pdf-to-image/preview` | Генерация превью конкретной страницы PDF |
| `POST` | `/api/v1/tools/pdf/pdf-to-jpg/info` | Получение метаданных PDF для специального пресета JPG |
| `POST` | `/api/v1/tools/pdf/pdf-to-jpg/preview` | Генерация превью страницы PDF для пресета JPG |
| `POST` | `/api/v1/tools/pdf/pdf-to-png/info` | Получение метаданных PDF для специального пресета PNG |
| `POST` | `/api/v1/tools/pdf/pdf-to-png/preview` | Генерация превью страницы PDF для пресета PNG |
| `POST` | `/api/v1/tools/pdf/pdf-to-tiff/info` | Получение метаданных PDF для специального пресета TIFF |
| `POST` | `/api/v1/tools/pdf/pdf-to-tiff/preview` | Генерация превью страницы PDF для пресета TIFF |
| `POST` | `/api/v1/tools/image/svg-to-raster/batch` | Пакетная конвертация нескольких SVG в растр |
| `POST` | `/api/v1/tools/image/image-enhancement/analyze` | Анализ качества изображения и возврат рекомендаций по улучшению |
| `POST` | `/api/v1/tools/image/optimize-for-web/preview` | Лёгкое превью для настройки параметров в реальном времени. Возвращает оптимизированное изображение с заголовками размера. |

## Пакетная обработка {#batch-processing}

Применение общего инструмента с поддержкой пакетной обработки к нескольким файлам сразу. Возвращает ZIP-архив. Пользовательские многофайловые или многошаговые маршруты, такие как подписание PDF и маршруты пресетов PDF-в-изображение, используют собственный контракт эндпоинта вместо общего маршрута `/batch`.

Инструмент `ocr-pdf` поддерживает этот общий маршрут `/batch`.

```bash example
curl -X POST http://localhost:1349/api/v1/tools/image/compress/batch \
  -H "Authorization: Bearer <token>" \
  -F "files=@a.jpg" \
  -F "files=@b.jpg" \
  -F "files=@c.jpg" \
  -F 'settings={"quality":80}'
```

Параллелизм контролируется через `CONCURRENT_JOBS` (по умолчанию: автоопределение по ядрам CPU). `MAX_BATCH_SIZE` ограничивает количество файлов на пакет (по умолчанию: 100; установите 0 для снятия ограничения).

## Конвейеры {#pipelines}

### Выполнение конвейера {#execute-a-pipeline}

```bash example
# Single file
curl -X POST http://localhost:1349/api/v1/pipeline/execute \
  -H "Authorization: Bearer <token>" \
  -F "file=@input.jpg" \
  -F 'pipeline={"steps":[
    {"toolId":"resize","settings":{"width":1200}},
    {"toolId":"compress","settings":{"quality":80}},
    {"toolId":"watermark-text","settings":{"text":"© 2025"}}
  ]}'

# Batch (multiple files → ZIP)
curl -X POST http://localhost:1349/api/v1/pipeline/batch \
  -H "Authorization: Bearer <token>" \
  -F "files=@a.jpg" \
  -F "files=@b.jpg" \
  -F 'pipeline={"steps":[{"toolId":"resize","settings":{"width":800}}]}'
```

Выход каждого шага является входом следующего шага. Конвейеры по умолчанию допускают 20 шагов, настраивается через `MAX_PIPELINE_STEPS`. Установите `MAX_PIPELINE_STEPS=0` для снятия ограничения.

### Сохранение и управление конвейерами {#save-and-manage-pipelines}

| Метод | Путь | Описание |
|--------|------|-------------|
| `POST` | `/api/v1/pipeline/save` | Сохранить именованный конвейер (`name`, `description`, `steps[]`) |
| `GET` | `/api/v1/pipeline/list` | Список сохранённых конвейеров (администраторы видят все; пользователи видят свои) |
| `GET` | `/api/v1/pipeline/:id` | Прочитать сохранённый конвейер (владелец, администратор или устаревший конвейер без владельца) |
| `PUT` | `/api/v1/pipeline/:id` | Обновить имя, описание и шаги конвейера (владелец или администратор) |
| `DELETE` | `/api/v1/pipeline/:id` | Удалить (владелец или администратор) |
| `GET` | `/api/v1/pipeline/tools` | Список ID инструментов, допустимых для шагов конвейера, с именем, модальностью и допустимыми входными данными, если у инструмента есть метаданные каталога |

## Отслеживание прогресса {#progress-tracking}

Долго выполняющиеся задания, поставленные в очередь инструменты, пакетные задания и конвейеры передают прогресс в реальном времени через Server-Sent Events. Поток требует аутентификации, как и любой другой эндпоинт: передайте токен сессии или API-ключ в заголовке `Authorization` (браузер может использовать cookie сессии). Читать его могут только владелец задания, пользователь с `files:all` или, для задания установки функции, пользователь с `features:manage`. Все остальные получают `404`.

```bash
# Connect to the SSE stream (jobId is in the JSON response body from the tool endpoint)
curl -N http://localhost:1349/api/v1/jobs/<jobId>/progress \
  -H "Authorization: Bearer <token>"
```

Формат события:
```
data: {"jobId":"...","type":"single","phase":"processing","stage":"Upscaling","percent":42}
data: {"jobId":"...","type":"single","phase":"complete","percent":100,"result":{"downloadUrl":"/api/v1/download/..."}}
data: {"jobId":"...","type":"batch","status":"processing","completedFiles":2,"totalFiles":5,"failedFiles":0,"errors":[]}
data: {"jobId":"...","type":"batch","status":"failed","completedFiles":0,"totalFiles":5,"failedFiles":5,"errors":[{"filename":"","error":"FFmpeg is not available: Check FFMPEG_PATH"}],"code":"ENGINE_UNAVAILABLE","details":"Check FFMPEG_PATH"}
data: {"jobId":"...","type":"batch","status":"completed","completedFiles":5,"totalFiles":5,"failedFiles":0,"errors":[],"result":{"downloadUrl":"/api/v1/download/...","fileResults":{}}}
```

Когда пакетное задание отменяется после завершения части файлов, воркер упаковывает готовые файлы и закрывает поток терминальным кадром `status: "completed"`, который несёт частичный ZIP в `result`. То же задание читается как `status: "canceled"` через `GET /api/v1/jobs/:jobId`. Это расхождение намеренное: поток повторно использует лексику completed, чтобы клиенты, ожидающие терминального результата, всё равно скачали то, что уже произведено, а эндпоинт заданий остаётся единственным местом, где отменённый пакет отличается от полностью выполненного. Считайте кадр `completed` означающим «готово, скачайте `result`, если он есть», а не «все файлы завершены».

Вы можете запросить отмену поставленного в очередь или выполняющегося задания через `POST /api/v1/jobs/:jobId/cancel`. Ответом будет `{"canceled":true|false}`.

### Статус задания {#job-status}

`GET /api/v1/jobs/:jobId` возвращает сохранённое состояние задания, не удерживая соединение открытым. Опрашивайте его после ответа `202` или используйте как запасной вариант, когда поток обрывается. Правила доступа те же, что и у потока прогресса.

On a restricted no-login instance, job history (`GET /api/v1/jobs`), job status, cancellation, restore, input download, and the progress stream (`GET /api/v1/jobs/:jobId/progress`) return `403` with code `JOB_CONTROL_DISABLED`. A `202` answer carries a per-job token in its `progressUrl`; following that URL keeps the visitor's own run streaming without sharing another visitor's job. The output download (`GET /api/v1/download/:jobId/:filename`) stays open by its unguessable job id.

```bash
curl http://localhost:1349/api/v1/jobs/<jobId> \
  -H "Authorization: Bearer <token>"
# Returns: {"jobId":"...","status":"completed","createdAt":"...","progress":{"percent":100},"result":{"downloadUrl":"/api/v1/download/..."},"progressUrl":"/api/v1/jobs/.../progress"}
```

`status` принимает одно из значений `queued`, `processing`, `completed`, `failed` или `canceled`. Неудачное задание содержит `error.message` и, если он есть, `error.code`. Отменённое задание всё равно может содержать частичный `result`, например ZIP с завершёнными файлами, поэтому читайте `result` всякий раз, когда он присутствует. Поток прогресса сообщает о том же задании как `status: "completed"` с тем же `result` (см. [Отслеживание прогресса](#progress-tracking)), поэтому читайте `status` здесь, а не из потока, когда нужно узнать, было ли пакетное задание отменено.

## Передача подписи {#signature-handoff}

Инструмент `sign-pdf` может брать подпись с телефона. Создайте сеанс передачи обслуживания для задания подписи, визуализируйте `/sign/<token>` как QR-код и опрашивайте, пока телефон не загрузит PNG. Маршрутам рабочего стола нужен токен сеанса; два общедоступных маршрута принимают только токен передачи обслуживания.

| Метод | Путь | Доступ | Описание |
|--------|------|--------|-------------|
| `POST` | `/api/v1/tools/pdf/sign-pdf/handoff` | Auth | Создайте сеанс из `jobId`. Возвращает идентификатор сеанса, токен, мобильный путь и срок действия с помощью `201`. |
| `GET` | `/api/v1/tools/pdf/sign-pdf/handoff/:sessionId?jobId=...` | Auth | Проверьте сессию. Возвращает статус pending или ready с подписью. Только создатель, проверяющий ту же работу, может ее прочитать. |
| `GET` | `/api/v1/sign-pdf-handoff/:token` | Публичный | Телефон проверяет ссылку. Возвращает статус pending или used и срок действия. |
| `POST` | `/api/v1/sign-pdf-handoff/:token/signature` | Публичный | Загрузите одну подпись в формате PNG размером до 1 МБ. Возвращает `{"ok":true}`. |

Токен это все возможности, которые получает телефон. Он действителен один раз, истекает через пять минут и не достигает ни одного документа, строки задания или пользовательских данных. Ссылка принимает одну загрузку; первый опрос, обнаруживший подпись, потребляет ее. `404` означает, что ссылка никогда не существовала, `409` означает, что она уже использовалась, а `410` означает, что срок ее действия истек. Загрузка в формате, отличном от PNG, получает `415`, отсутствующее или недопустимое изображение получает `400`, а загрузка размером более 1 МБ получает `413`. Эти маршруты не устанавливают ограничения скорости для каждого маршрута; глобальный ограничитель по-прежнему применяется.

```bash
# Desktop: create the session, then poll it
curl -X POST http://localhost:1349/api/v1/tools/pdf/sign-pdf/handoff \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"jobId":"<signing-job-id>"}'

curl "http://localhost:1349/api/v1/tools/pdf/sign-pdf/handoff/<sessionId>?jobId=<signing-job-id>" \
  -H "Authorization: Bearer <token>"

# Phone: upload the captured signature to the public link
curl -X POST http://localhost:1349/api/v1/sign-pdf-handoff/<token>/signature \
  -F "file=@signature.png"
```


## PDF Editor {#pdf-editor}

[PDF Editor](/ru/guide/pdf-editor) работает с документом правок: одним JSON-объектом, в котором перечислены порядок страниц и каждое изменение. Сервер применяет его к PDF и возвращает результат. Можно использовать те же маршруты, что и веб-редактор. Каждому маршруту нужна та же аутентификация, что и остальным инструментам, и все они находятся в `/api/v1/tools/pdf/edit-pdf`.

Для разовой правки без изображений, вставляемых PDF и сертификатов обойдитесь без сеанса и отправьте `file` и `ops` в `POST /api/v1/tools/pdf/edit-pdf` одним запросом.

### Порядок работы с сеансом {#pdf-editor-session-flow}

Пути ниже указаны относительно `/api/v1/tools/pdf/edit-pdf`.

| Метод | Путь | Описание |
|-------|------|----------|
| `POST` | `/session` | Multipart с `file`, необязательными `password` и `fileId` (файл библиотеки). Возвращает `{"sessionId", "inspect"}` со страницами документа, текстовыми фрагментами, аннотациями, полями форм и оглавлением для первых страниц. Большой файл возвращает `202` с `jobId`; когда задание завершится, прочитайте то же тело из `/session/:id/inspect-result/:jobId`. |
| `GET` | `/session/:id/inspect?from=0&to=19` | Сведения о страницах для диапазона с нулевой нумерацией, не более 20 страниц за вызов. |
| `POST` | `/session/:id/assets` | Multipart: сначала `kind`, затем `file`. `kind` равен `image`, `pdf` (страницы для вставки), `cert` (`.p12` или `.pfx`, не более 100 КБ) или `attachment`. Возвращает `{"assetId"}`; для `pdf` также возвращает его `inspect`. Ссылайтесь на этот идентификатор из документа правок. |
| `GET` | `/session/:id/signatures` | Цифровые подписи, уже имеющиеся в файле: подписавший, время, `intact`, `modifiedAfter`, `coversWholeDocument`. `trusted` всегда равно `false`; ничего не проверяется онлайн. |
| `POST` | `/session/:id/ocr` | JSON `{"language":"eng"}`. Запускает OCR, заменяет PDF сеанса результатом с возможностью поиска и возвращает `{"ocr", "inspect"}`. |
| `GET` | `/session/:id/source` | Текущий PDF сеанса (расшифрованный, если вы передали пароль). |
| `GET` | `/fonts/:fontId/:style` | Файл встроенного шрифта редактора. |
| `POST` | `/` | Сохранение: `sessionId` (или `file` и `password`), `ops` и при желании `clientJobId`, `fileId` и `saveMode`. Возвращает обычную полезную нагрузку инструмента плюс `warnings`, `replaceSkipped` и `readOnlyFilled`; более долгое сохранение возвращает `202`, а те же поля приходят в `result` завершения задания. |
| `DELETE` | `/session/:id` | Завершить сеанс и удалить его файлы. |

Сеансы принадлежат создавшему их пользователю и истекают после `PDF_EDITOR_SESSION_TTL_HOURS` бездействия. Вызовы сеанса, inspect, OCR и подписей учитываются в `MAX_AI_JOBS_PER_USER`, поэтому выполняйте их по одному. Что возвращают маршруты при ошибке, смотрите в разделе [Коды ошибок редактора PDF](/ru/api/errors#pdf-editor-codes).

```bash
# 1. Open a session
curl -X POST http://localhost:1349/api/v1/tools/pdf/edit-pdf/session \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf"
# {"sessionId":"<id>","inspect":{...}}

# 2. Save edits
curl -X POST http://localhost:1349/api/v1/tools/pdf/edit-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "sessionId=<id>" \
  -F "ops=<edit.json"

# 3. Close the session
curl -X DELETE http://localhost:1349/api/v1/tools/pdf/edit-pdf/session/<id> \
  -H "Authorization: Bearer si_your-api-key"
```

### Документ правок {#pdf-editor-ops}

Сервер проверяет `ops` по схеме из `packages/shared/src/pdf-editor/ops.ts` (`editDocumentSchema`) и отвечает `400` с кодом `INVALID_OPS` и строкой `details`, называющей первые проблемы. Необязательные поля принимают значения по умолчанию.

| Поле | Содержимое |
|------|------------|
| `version` | Всегда `1`. |
| `pages` | Список страниц результата по порядку. У каждой записи есть уникальный `id` и `rotate` со значением `0`, `90`, `180` или `270`, и она имеет один из видов: `{"kind":"source","source":"base","index":N}` (страница N с нулевой нумерацией из PDF сеанса, либо `source` с идентификатором ресурса вставленного PDF), `{"kind":"blank","width","height"}` (в пунктах) или `{"kind":"image","assetId","width","height"}`. Необязательный `cropBox` задаёт обрезку. Исходная страница, не вошедшая в список, удаляется. |
| `objects` | Всё, что добавлено или изменено. У каждого есть уникальный `id`, `pageId` из `pages` и `type`. |
| `document` | `formValues` (по имени поля), `deleteFields`, `redactSearch`, `replaceAll`, `bookmarks`, `metadata`, `pageLabels`, `headerFooter`, `bates`, `watermark` и `attachments`. |
| `export` | `flatten`, `scrubMetadata`, `linearize`, `encrypt` (пароли и разрешения) и `digitalSignature` (ресурс `cert`, его пароль, поле и необязательные причина, место и контакт). |

Геометрия задаётся в пунктах PDF в неповёрнутом пространстве страницы с началом координат в левом верхнем углу. Цвета записываются как `#rrggbb`. Ответ `inspect` даёт фрагменты, рамки и xref, на которые можно опираться.

Значения `type` объектов:

| `type` | Назначение |
|--------|------------|
| `textEdit` | Замена одного существующего текстового фрагмента: `bbox`, `origin`, `dir`, `originalText`, `text`, `font`, `originalFont`, `size`, `color`. |
| `textBox` | Новый текст: `rect`, `text`, `font`, `size`, `color`, а также выравнивание, фон, рамка, поворот и непрозрачность. `mode` равен `content` или `annotation`. |
| `image` | Размещённое изображение: `rect`, `assetId`, поворот, непрозрачность, обрезка. |
| `whiteout` | Закрашенный прямоугольник. Закрывает содержимое, но не удаляет его. |
| `link` | Кликабельный `rect` с `url` (`http`, `https`, `mailto`) или целью `page`. |
| `markup` | `highlight`, `underline`, `strikeout` или `squiggly` поверх `quads`. |
| `note`, `ink`, `shape`, `stamp`, `measure` | Встроенные аннотации: стикер-заметка, рисование от руки, фигуры (rect, ellipse, line, arrow, polyline, polygon, cloud), штампы и измерения. Аннотации принимают необязательный `meta` с текстом комментария, ответами и статусом проверки. |
| `redaction` | Безвозвратное удаление под `rects` с `fill` и необязательным `overlayText`. |
| `formField` | Новое или заменённое поле формы: text, checkbox, radio, combo, list, signature или button. |
| `annotPatch`, `annotDelete`, `widgetDelete` | Изменение или удаление существующей аннотации или виджета по `xref`. |

Шрифты выбираются по `family`: идентификатор из каталога, например `noto-sans`, `noto-serif`, `noto-sans-mono`, `helvetica`, `times` или `courier`, семейство для CJK или другого письма, либо `original`, чтобы использовать встроенный шрифт фрагмента, если он покрывает текст. Действуют лимиты на страницы, объекты, размер документа правок и добавленные файлы; см. переменные `PDF_EDITOR_*` в разделе [Конфигурация](/ru/guide/configuration#processing-limits).

Этот документ добавляет текстовый блок, выделяет строку, скрывает прямоугольник и заполняет поле формы на странице 1:

```json
{
  "version": 1,
  "pages": [{ "id": "p1", "kind": "source", "source": "base", "index": 0, "rotate": 0 }],
  "objects": [
    {
      "id": "t1",
      "pageId": "p1",
      "type": "textBox",
      "rect": { "x0": 72, "y0": 72, "x1": 300, "y1": 100 },
      "text": "Reviewed",
      "font": { "family": "noto-sans" },
      "size": 14,
      "color": "#1f2937"
    },
    {
      "id": "h1",
      "pageId": "p1",
      "type": "markup",
      "subtype": "highlight",
      "quads": [[{ "x": 72, "y": 200 }, { "x": 300, "y": 200 }, { "x": 72, "y": 214 }, { "x": 300, "y": 214 }]],
      "color": "#ffd400",
      "opacity": 0.5
    },
    {
      "id": "r1",
      "pageId": "p1",
      "type": "redaction",
      "rects": [{ "x0": 72, "y0": 300, "x1": 240, "y1": 320 }]
    }
  ],
  "document": { "formValues": { "fullName": "Ada Lovelace" } },
  "export": { "scrubMetadata": true }
}
```

Результаты сохранения могут включать `warnings`: объекты с `code` (например, `FONT_FALLBACK`, `TEXT_OVERFLOW`, `SIGNATURE_INVALIDATED`, `REDACT_NO_MATCH`), `objectId`, к которому он относится, и сообщением. Предупреждение не приводит к сбою сохранения. `replaceSkipped` считает совпадения при поиске и замене, пересёкшие текст с разным стилем, а `readOnlyFilled` называет поля только для чтения, которые всё равно были заполнены.

## Файловая библиотека {#file-library}

Постоянное хранилище файлов с историей версий.

| Метод | Путь | Описание |
|--------|------|-------------|
| `POST` | `/api/v1/upload` | Загрузка файлов в рабочую область (временная обработка) |
| `POST` | `/api/v1/files/upload` | Загрузка файлов в постоянную файловую библиотеку |
| `POST` | `/api/v1/files/save-result` | Сохранение результата обработки инструмента как новой версии файла |
| `GET` | `/api/v1/files` | Список сохранённых файлов (с пагинацией и поиском) |
| `GET` | `/api/v1/files/:id` | Получение метаданных файла + цепочки версий |
| `GET` | `/api/v1/files/:id/download` | Загрузка файла |
| `GET` | `/api/v1/files/:id/thumbnail` | Получение JPEG-миниатюры 300px |
| `DELETE` | `/api/v1/files` | Массовое удаление файлов и их цепочек версий (тело: `{ ids: [...] }`) |
| `POST` | `/api/v1/files/download` | Скачивание нескольких файлов одним ZIP (тело: `{ ids: [...] }`) |
| `POST` | `/api/v1/files/restore` | Восстановление удалённых файлов и их цепочек версий в течение часа после удаления (тело: `{ ids: [...] }`) |
| `POST` | `/api/v1/fetch-urls` | Загрузка удалённых URL в рабочую область для импорта по URL |
| `POST` | `/api/v1/preview` | Генерация совместимого с браузером WebP-превью (для форматов HEIC/HEIF/RAW) |
| `GET` | `/api/v1/files/:id/preview` | Потоковая передача кешированного или сгенерированного совместимого с браузером превью для сохранённого PDF, офисного документа, видео- или аудиофайла |
| `POST` | `/api/v1/preview/generate` | Генерация MP4- или MP3-превью по запросу для загруженного медиафайла без предварительного сохранения |
| `GET` | `/api/v1/download/:jobId/:filename` | Загрузка обработанного файла из рабочей области |

Чтобы автоматически сохранить результат инструмента в библиотеку, включите `fileId` как поле multipart-формы, ссылающееся на существующий файл библиотеки. Обработанный результат будет сохранён как новая версия.

## Обмен результатами {#result-sharing}

Готовым результатом инструмента можно поделиться с помощью общедоступной ссылки. Ссылка открывает страницу `/s/<token>`, которая не имеет оболочки приложения и не требует учетной записи: единственными учетными данными является токен в URL-адресе. Токены представляют собой 43-значные значения base64url, возвращаемые один раз при создании и сохраняемые в виде дайджестов SHA-256, поэтому при чтении базы данных невозможно воспроизвести ссылку.

| Метод | Путь | Доступ | Описание |
|--------|------|--------|-------------|
| `POST` | `/api/v1/result-shares` | Auth | Создайте ссылку для одного готового вывода, которым владеет вызывающий объект. Тело `{jobId,filename,expiresIn,password?}`; `201` возвращает `{id,token,path,expiresAt,passwordProtected,clamped}` |
| `DELETE` | `/api/v1/result-shares/:id` | Auth | Отозвать ссылку. Отозванная ссылка немедленно перестает разрешаться |
| `GET` | `/api/v1/shares/:token` | Публичный | Разрешите метаданные или `{requiresPassword,expiresAt}`, пока ссылка не будет разблокирована. |
| `POST` | `/api/v1/shares/:token/unlock` | Публичный | Проверьте пароль и установите почасовое разрешение браузера |
| `GET` | `/api/v1/shares/:token/content` | Публичный | Поток байтов для предварительного просмотра. Растровые изображения встроены, другие типы принудительно прикрепляются к вложению. |
| `GET` | `/api/v1/shares/:token/download` | Публичный | Потоковая передача байтов как вложение |

`expiresIn`, это `1h`, `24h` или `7d`. Срок действия никогда не превышает срок хранения результата, и `clamped: true` сообщает, что этот срок сократил его. Дополнительный пароль имеет длину от 4 до 128 символов. Пять неправильных попыток блокируют ссылку на пятнадцать минут и отвечают на `429` с помощью `Retry-After`; правильный пароль устанавливает почасовое предоставление, ограниченное истечением срока действия ссылки.

Create отвечает `404`, когда задание, выходные данные или оставшееся время хранения исчезло, и `403`, когда общий доступ отключен. Это происходит в экземпляре, каждый посетитель которого является одним и тем же анонимным пользователем с ограниченными правами (#778), а также в экземплярах с необязательной аутентификацией, пока кто-нибудь не войдет в систему (#132). Неизвестные, отозванные, просроченные и удаленные ссылки отвечают `404`, а не другим статусом, подтверждающим существование токена. Защищенная паролем ссылка отвечает `401` из содержимого и маршрутов загрузки до тех пор, пока `unlock` не завершится успешно. `unlock` отвечает `401` в случае неправильного пароля, `400` в случае неправильного тела и `404` в случае неработающей ссылки. Revoke отвечает `404` за отсутствующую или постороннюю ссылку.

Маршруты метаданных, контента и загрузки отправляют `Cache-Control: private, no-store`, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff` и `X-Robots-Tag: noindex, nofollow`. На странице `/s/<token>` также устанавливаются метатеги `robots` и `referrer`. Ограничение скорости для каждого маршрута не установлено, поэтому применяется глобальный ограничитель.


## Управление API-ключами {#api-key-management}

| Метод | Путь | Доступ | Описание |
|--------|------|--------|-------------|
| `POST` | `/api/v1/api-keys` | Auth | Генерация нового ключа - показывается один раз |
| `GET` | `/api/v1/api-keys` | Auth | Список ключей (name, id, lastUsedAt - не необработанный ключ) |
| `DELETE` | `/api/v1/api-keys/:id` | Auth | Удаление ключа |

## Команды {#teams}

| Метод | Путь | Доступ | Описание |
|--------|------|--------|-------------|
| `GET` | `/api/v1/teams` | Admin (`teams:manage`) | Список команд |
| `POST` | `/api/v1/teams` | Admin (`teams:manage`) | Создание команды |
| `PUT` | `/api/v1/teams/:id` | Admin (`teams:manage`) | Обновление команды (требуется хотя бы одно поле) |
| `DELETE` | `/api/v1/teams/:id` | Admin (`teams:manage`) | Удаление команды (нельзя удалить команду по умолчанию или команды с участниками) |

## Настройки {#settings}

Конфигурация среды выполнения использует закрытый набор распознаваемых ключей. Для чтения требуется `settings:read`, а для записи, `settings:write`; для ключей безопасности и соответствия дополнительно требуются `security:manage` или `compliance:manage`. Секретные настройки требуют полномочий администратора в полном объёме, а учётные данные и состояние, управляемые специализированными конечными точками, здесь доступны только для чтения. Пакетные обновления проверяются до записи любого значения.

| Метод | Путь | Описание |
|--------|------|-------------|
| `GET` | `/api/v1/settings` | Получить все настройки |
| `PUT` | `/api/v1/settings` | Массовое обновление настроек (тело JSON с парами «ключ-значение») |
| `GET` | `/api/v1/settings/:key` | Получить конкретную настройку по ключу |

Примеры ключей: `disabledTools` (JSON-массив идентификаторов инструментов), `enableExperimentalTools` (логическое значение), `loginAttemptLimit` (политика безопасности) и `auditRetentionDays` (политика соответствия). Неизвестные ключи отклоняются.

## Предпочтения {#preferences}

Пользовательские предпочтения отделены от настроек экземпляра. Любой аутентифицированный пользователь может читать и обновлять собственную карту предпочтений.

| Метод | Путь | Описание |
|--------|------|-------------|
| `GET` | `/api/v1/preferences` | Получить предпочтения текущего пользователя как `{ "preferences": { ... } }` |
| `PUT` | `/api/v1/preferences` | Вставить или обновить один или несколько ключей предпочтений для текущего пользователя |

## Сохраненные настройки инструмента {#saved-tool-presets}

Предустановка, это один именованный объект настроек для одного инструмента, имеющий область действия, подобную библиотеке файлов: пользователи видят и изменяют свои собственные строки, а `files:all` достигает каждого владельца. Страница инструмента сохраняет имеющиеся у нее настройки и загружает их обратно в ту же форму, поэтому `settings`, это тот же объект JSON, который принимает запрос инструмента. Он ограничен 16 КБ.

| Метод | Путь | Доступ | Описание |
|--------|------|--------|-------------|
| `GET` | `/api/v1/tool-presets?toolId=<id>` | Auth | Перечислите пользовательские настройки для одного инструмента (сначала самые новые). |
| `POST` | `/api/v1/tool-presets` | Auth | Сохраните `{toolId,name,settings}` и верните `{preset}` с помощью `201`. |
| `PATCH` | `/api/v1/tool-presets/:id` | Auth | Переименуйте пресет, замените его настройки или и то, и другое. |
| `DELETE` | `/api/v1/tool-presets/:id` | Auth | Удалите пресет и верните `{ok:true}`. |

Имена уникальны для каждого пользователя и инструмента; дубликат отвечает на `409` с помощью `CONFLICT`. Отсутствующая, посторонняя или уже удаленная предустановка отвечает на `404` `NOT_FOUND`, а не `403`. При проверке отклоняется неизвестный идентификатор инструмента, пустое имя или имя длиной более 80 символов, а также полезная нагрузка настроек, не являющаяся объектом, или размером более 16 КБ с `400` и `VALIDATION_ERROR`. Эти маршруты используют глобальный ограничитель и не устанавливают ограничений для каждого маршрута.


## Роли {#roles}

Управление пользовательскими ролями с гранулярными разрешениями.

Создание и изменение ролей ограничены правилом вложенности полномочий: предлагаемая или текущая роль не может быть выше субъекта по рангу, превышать его действующие разрешения или расширять его область доступа к инструментам. Области действия ключей API учитываются при этой проверке. Удаление пользовательской роли также требует полномочий на назначение встроенной резервной роли `user`, используемой для её участников.

| Метод | Путь | Доступ | Описание |
|--------|------|--------|-------------|
| `GET` | `/api/v1/roles` | Admin (`audit:read`) | Список всех ролей с количеством пользователей |
| `POST` | `/api/v1/roles` | Admin (`security:manage`) | Создание пользовательской роли (`name`, `description`, `permissions`) |
| `PUT` | `/api/v1/roles/:id` | Admin (`security:manage`) | Обновление пользовательской роли (нельзя изменять встроенные роли) |
| `DELETE` | `/api/v1/roles/:id` | Admin (`security:manage`) | Удаление пользовательской роли (нельзя удалять встроенные роли; затронутые пользователи возвращаются к роли `user`) |

Доступные разрешения (17): `tools:use`, `files:own`, `files:all`, `apikeys:own`, `apikeys:all`, `pipelines:own`, `pipelines:all`, `settings:read`, `settings:write`, `users:manage`, `teams:manage`, `features:manage`, `system:health`, `audit:read`, `compliance:manage`, `webhooks:manage`, `security:manage`.

## Журнал аудита {#audit-log}

Эндпоинт только для администраторов для просмотра действий, связанных с безопасностью.

| Метод | Путь | Доступ | Описание |
|--------|------|--------|-------------|
| `GET` | `/api/v1/audit-log` | Admin (`audit:read`) | Журнал аудита с пагинацией и необязательными фильтрами |

Параметры запроса:

| Параметр | Описание |
|-----------|-------------|
| `page` | Номер страницы (по умолчанию: 1) |
| `limit` | Записей на страницу (по умолчанию: 50, макс.: 100) |
| `action` | Фильтр по типу действия (напр. `ROLE_CREATED`, `ROLE_DELETED`) |
| `ip` | Фильтр по исходному IP-адресу |
| `from` | Фильтр записей после этой даты в формате ISO 8601 |
| `to` | Фильтр записей до этой даты в формате ISO 8601 |

## Аналитика {#analytics}

| Метод | Путь | Доступ | Описание |
|--------|------|--------|-------------|
| `GET` | `/api/v1/config/analytics` | Публичный | Получить действующую конфигурацию аналитики (ключ PostHog, Sentry DSN, частота выборки). Ключи, DSN и идентификатор экземпляра пусты, когда аналитика выключена, будь то из-за настройки на этапе компиляции или настройки экземпляра `analyticsEnabled`. |
| `POST` | `/api/v1/feedback` | Auth | Отправить явную обратную связь пользователя в настроенный проект PostHog как `feedback_submitted`. Маршрут учитывает шлюз аналитики, ограничивает частоту отправок, удаляет контактные поля, если `contactOk` не равно true, и никогда не принимает содержимое файлов, имена файлов, пути загрузки или необработанный текст приватных ошибок. Когда аналитика отключена, он возвращает `{ "ok": true, "accepted": false }`. |
| `PUT` | `/api/v1/settings` | Admin (`settings:write`) | Установить отказ на уровне всего экземпляра. Отправьте тело JSON `{ "analyticsEnabled": "false" }`, чтобы отключить аналитику для всех, или `"true"`, чтобы снова включить её. |

## Функции / AI-бандлы {#features-ai-bundles}

Управление бандлами AI-функций (установка/удаление пакетов AI-моделей в среде Docker). Предпочтительнее использовать эндпоинт установки на уровне инструмента при включении инструмента из пользовательской автоматизации: некоторым AI-инструментам нужно более одного общего бандла, и этот эндпоинт пропускает уже установленные бандлы, ставя в очередь только недостающие.

OCR это необязательное расширение, а не жесткая зависимость. Его уровень `fast` Tesseract работает без пакета; `POST /api/v1/admin/features/ocr/install` устанавливает подписанный пакет RapidOCR для `balanced` и `best` на Linux amd64 или arm64. Точная среда выполнения OCR использует CPU на хостах только с ЦП и NVIDIA и требует не менее 4 GiB эффективной памяти (настроенный предел cgroup контейнера, в противном случае память хоста). SnapOtter сообщает о `requiredMemoryBytes`, `effectiveMemoryBytes` и причине совместимости `insufficient-memory` и отклоняет несовместимую установку перед загрузкой. Это требование к памяти не применяется к `fast`. Пакет составляет около 208-234 MiB для загрузки и 409-488 MiB для установки, в зависимости от цели; подписанный индекс связывает точные размеры, применяемые во время установки.

| Метод | Путь | Доступ | Описание |
|--------|------|--------|-------------|
| `GET` | `/api/v1/features` | Auth | Список всех бандлов функций и их статуса установки |
| `POST` | `/api/v1/admin/features/:bundleId/install` | Admin (`features:manage`) | Установить бандл функции (асинхронно, возвращает `jobId` для отслеживания прогресса) |
| `POST` | `/api/v1/admin/tools/:toolId/features/install` | Admin (`features:manage`) | Установить каждый бандл, который требуется инструменту; возвращает статус queued/skipped по каждому бандлу |
| `POST` | `/api/v1/admin/features/:bundleId/uninstall` | Admin (`features:manage`) | Удалить бандл функции и очистить файлы моделей |
| `GET` | `/api/v1/admin/features/disk-usage` | Admin (`features:manage`) | Получить общее использование диска AI-моделями |
| `POST` | `/api/v1/admin/features/import` | Администратор (`features:manage`) | Импортируйте устаревший пакет AI (`file`) или подписанный оффлайн OCR выпускать (`index` плюс `archive`) |

Импорт OCR с воздушным зазором должен включать подписанный `ocr-runtime-index.json` выпуска и соответствующий архив платформы. SnapOtter применяет ту же подпись Ed25519, хэш артефакта, совместимость, извлечение и дымовые тесты, которые используются при онлайн-установке:

```bash
curl -X POST http://localhost:1349/api/v1/admin/features/import \
  -H "Authorization: Bearer <admin-token>" \
  -F "index=@ocr-runtime-index.json" \
  -F "archive=@ocr-linux-amd64-cpu-py312.tar.gz"
```

Используйте архив `linux-arm64-cpu-py312` на arm64. Подписанный артефакт для другой цели скорее отклоняется, чем устанавливается.

## Административные операции {#admin-operations}

Операционные эндпоинты для наблюдаемости, поддержки, отчётности об использовании и статуса резервного копирования.

| Метод | Путь | Доступ | Описание |
|--------|------|--------|-------------|
| `GET` | `/api/v1/admin/log-level` | Admin (`settings:write`) | Прочитать текущий уровень логирования во время выполнения |
| `POST` | `/api/v1/admin/log-level` | Admin (`settings:write`) | Изменить уровень логирования во время выполнения (`fatal`, `error`, `warn`, `info`, `debug`, `trace` или `silent`) |
| `GET` | `/api/v1/metrics` | Admin (`system:health`) | Метрики Prometheus в текстовом формате |
| `GET` | `/api/v1/admin/support-bundle` | Admin (`system:health`) | Загрузить отредактированный диагностический ZIP-бандл поддержки |
| `GET` | `/api/v1/admin/usage` | Admin (`audit:read`) | Данные панели использования, с необязательным параметром запроса `days` |
| `GET` | `/api/v1/admin/backup-status` | Admin (`system:health`) | Прочитать метаданные последнего резервного копирования и статус актуальности |
| `POST` | `/api/v1/admin/backup-status` | Admin (`system:health`) | Записать завершённое резервное копирование (`type`, необязательно `sizeBytes`, необязательно `notes`) |

## Enterprise API {#enterprise-apis}

Эти маршруты ограничены лицензией через связанную с ними enterprise-функцию. Они по-прежнему требуют указанного разрешения SnapOtter.

**Встроенный администратор с полными правами** это прошедший аутентификацию субъект с ролью `admin` и полным набором действующих разрешений администратора. Область действия ключа API, в которой отсутствует хотя бы одно разрешение администратора, не соответствует этому требованию.

| Метод | Путь | Доступ | Описание |
|--------|------|--------|-------------|
| `GET` | `/api/v1/enterprise/audit/export` | Admin (`audit:read`) | Экспорт записей аудита в JSON или CSV с фильтрами |
| `GET` | `/api/v1/enterprise/config/export` | Встроенный администратор с полными правами | Экспорт отредактированной конфигурации экземпляра, пользовательских ролей и команд |
| `POST` | `/api/v1/enterprise/config/import` | Встроенный администратор с полными правами | Импорт конфигурации, с необязательным пробным запуском |
| `GET` | `/api/v1/enterprise/ip-allowlist` | Admin (`security:manage`) | Прочитать настроенный список разрешённых CIDR |
| `PUT` | `/api/v1/enterprise/ip-allowlist` | Admin (`security:manage`) | Обновить список разрешённых CIDR с предотвращением самоблокировки |
| `GET` | `/api/v1/enterprise/legal-hold` | Admin (`compliance:manage`) | Список правовых блокировок пользователей и команд |
| `PUT` | `/api/v1/enterprise/legal-hold` | Admin (`compliance:manage`) | Применить или снять правовую блокировку с пользователя или команды |
| `POST` | `/api/v1/enterprise/scim/token` | Встроенный администратор с полными правами | Сгенерировать bearer-токен SCIM, возвращается один раз |
| `DELETE` | `/api/v1/enterprise/scim/token` | Встроенный администратор с полными правами | Отозвать текущий bearer-токен SCIM |
| `GET` | `/api/v1/enterprise/siem/config` | Admin (`webhooks:manage`) | Прочитать конфигурацию пересылки SIEM |
| `PUT` | `/api/v1/enterprise/siem/config` | Admin (`webhooks:manage`) | Обновить конфигурацию пересылки SIEM |
| `GET` | `/api/v1/enterprise/webhooks` | Admin (`webhooks:manage`) | Список назначений вебхуков |
| `POST` | `/api/v1/enterprise/webhooks` | Admin (`webhooks:manage`) | Создать назначение вебхука |
| `PUT` | `/api/v1/enterprise/webhooks/:index` | Admin (`webhooks:manage`) | Обновить назначение вебхука |
| `DELETE` | `/api/v1/enterprise/webhooks/:index` | Admin (`webhooks:manage`) | Удалить назначение вебхука |
| `POST` | `/api/v1/enterprise/webhooks/:index/test` | Admin (`webhooks:manage`) | Отправить тестовую полезную нагрузку вебхука |
| `POST` | `/api/v1/enterprise/users/:id/export` | Admin (`compliance:manage`) | Запустить задание экспорта пользователя по GDPR |
| `GET` | `/api/v1/enterprise/users/:id/export/:jobId` | Admin (`compliance:manage`) | Прочитать статус экспорта GDPR и URL для загрузки |
| `DELETE` | `/api/v1/enterprise/users/:id/purge` | Admin (`compliance:manage`; полномочия в отношении цели) | Безвозвратно очистить данные пользователя после подтверждения |
| `DELETE` | `/api/v1/enterprise/teams/:id/purge` | Admin (`compliance:manage`; полномочия в отношении всех участников) | Безвозвратно очистить данные команды после подтверждения |
| `GET` | `/api/v1/admin/version` | Admin (`system:health`) | Прочитать метаданные версии приложения, сборки, Node и схемы |
| `GET` | `/api/v1/admin/migrations/pending` | Admin (`system:health`) | Сравнить упакованные миграции с применёнными миграциями |
| `GET` | `/api/v1/admin/upgrade-check` | Admin (`system:health`) | Запустить проверки готовности к обновлению |

### SCIM 2.0 {#scim-2-0}

Эндпоинты обнаружения SCIM публичны. Эндпоинты пользователей и групп требуют bearer-токена SCIM, сгенерированного выше. Устаревшие токены без версии недействительны и должны быть перевыпущены в виде токенов `so_scim_v2_...` встроенным администратором с полными правами.

| Метод | Путь | Доступ | Описание |
|--------|------|--------|-------------|
| `GET` | `/api/v1/scim/v2/ServiceProviderConfig` | Публичный | Возможности сервера SCIM |
| `GET` | `/api/v1/scim/v2/Schemas` | Публичный | Обнаружение схемы SCIM |
| `GET` | `/api/v1/scim/v2/ResourceTypes` | Публичный | Обнаружение типов ресурсов SCIM |
| `GET` | `/api/v1/scim/v2/Users` | Токен SCIM | Список пользователей, с необязательным фильтром SCIM |
| `POST` | `/api/v1/scim/v2/Users` | Токен SCIM | Создать пользователя |
| `GET` | `/api/v1/scim/v2/Users/:id` | Токен SCIM | Получить пользователя |
| `PUT` | `/api/v1/scim/v2/Users/:id` | Токен SCIM | Заменить пользователя |
| `DELETE` | `/api/v1/scim/v2/Users/:id` | Токен SCIM | Мягкая деактивация пользователя |
| `GET` | `/api/v1/scim/v2/Groups` | Токен SCIM | Список команд как групп SCIM |
| `POST` | `/api/v1/scim/v2/Groups` | Токен SCIM | Создать команду |
| `GET` | `/api/v1/scim/v2/Groups/:id` | Токен SCIM | Получить команду |
| `PUT` | `/api/v1/scim/v2/Groups/:id` | Токен SCIM | Заменить команду и членство в группе |
| `DELETE` | `/api/v1/scim/v2/Groups/:id` | Токен SCIM | Удалить команду |

## Шаблоны мемов {#meme-templates}

Вспомогательный API для инструмента генератора мемов.

| Метод | Путь | Доступ | Описание |
|--------|------|--------|-------------|
| `GET` | `/api/v1/meme-templates` | Auth | Список всех доступных шаблонов мемов с позициями текстовых полей |
| `GET` | `/api/v1/meme-templates/full/:filename` | Auth | Отдать полноразмерное изображение шаблона |
| `GET` | `/api/v1/meme-templates/thumbs/:filename` | Auth | Отдать миниатюру шаблона |
| `GET` | `/api/v1/meme-templates/fonts/:filename` | Auth | Отдать файл шрифта, используемый для отрисовки текста мема |

## Ответы с ошибками {#error-responses}

Все ошибки возвращают JSON:

```json
{
  "error": "Human-readable message",
  "code": "MACHINE_READABLE_CODE"
}
```

| Статус | Значение |
|--------|---------|
| 400 | Недопустимый запрос / ошибка валидации |
| 401 | Не аутентифицирован |
| 403 | Недостаточно разрешений |
| 404 | Ресурс не найден |
| 413 | Файл слишком большой (см. `MAX_UPLOAD_SIZE_MB`) |
| 422 | Обработка не удалась после валидации |
| 429 | Ограничение частоты запросов (см. `RATE_LIMIT_PER_MIN`) |
| 409 | Требуемый AI-бандл функции не установлен (`FEATURE_NOT_INSTALLED`) |
| 500 | Внутренняя ошибка сервера |
| 503 | Сервер не может сохранить загрузку или результат либо не может запустить нужный движок. `code` указывает, что именно. Сбой хранилища это один из кодов `workspace-cap` (загрузка не помещается в оставшееся пространство рабочей области), `disk-free-floor` (на диске меньше свободного места, чем задаёт порог), `storage-full`, `storage-not-writable`, `storage-write-failed` или `storage-unavailable` (локальная файловая система или служба S3 недоступна). `ENGINE_UNAVAILABLE` означает, что декодер, ffprobe или qpdf не смог запуститься. Повторите попытку через короткое время. Сбой хранилища исчезает, когда освобождается место или служба хранилища восстанавливается; `ENGINE_UNAVAILABLE` исчезает, когда администратор исправляет или переустанавливает движок. |
