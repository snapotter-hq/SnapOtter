---
description: "Установите SnapOtter с Docker одной командой, войдите в систему и откройте свой первый инструмент. Описаны ускорение на GPU, небольшие машины, Docker Compose и сборка из исходников."
i18n_source_hash: fe1b76b26968
i18n_provenance: machine
i18n_output_hash: 83d9e3a04c6e
i18n_hash_version: 2
---

# Начало работы {#getting-started}

::: tip Попробуйте перед установкой
Изучите полный интерфейс на [demo.snapotter.com](https://demo.snapotter.com), регистрация и установка не нужны.
:::

## Быстрый старт {#quick-start}

Выполните одну команду:

```bash
docker run -d --name SnapOtter -p 1349:1349 -v SnapOtter-data:/data snapotter/snapotter:latest
```

Затем откройте [http://localhost:1349](http://localhost:1349) и войдите с данными `admin` / `admin`. При первом входе вам предложат сменить пароль.

Теперь откройте инструмент. Выберите любой на боковой панели или сразу перейдите к [Изменению размера](http://localhost:1349/image/resize), перетащите изображение и скачайте результат.

Вот и вся установка. Этот единственный контейнер запускает всё необходимое: если [`DATABASE_URL`](/ru/guide/configuration#env-database-url) не задан, он поднимает собственные PostgreSQL и Redis на loopback-интерфейсе (встроенный режим) и хранит все данные в томе `SnapOtter-data`. Это самый быстрый способ попробовать SnapOtter или развернуть его на домашнем сервере. Встроенный режим запускается от root (по умолчанию) и отключается автоматически, как только вы задаёте `DATABASE_URL`. Для продакшена используйте [стек Docker Compose](#docker-compose), в котором PostgreSQL и Redis работают в отдельных контейнерах.

Результаты задач не хранятся в томе данных, поэтому они пропадают при замене контейнера (например, при обновлении образа), а ссылки на их скачивание перестают работать. Как их сохранить, описано в разделе [Сохранение результатов задач](/ru/guide/deployment#keeping-job-output) руководства по развёртыванию.

::: tip Работа на 4 ГБ ОЗУ или меньше
На Raspberry Pi, старом ноутбуке или небольшом VPS запускайте по одной задаче за раз и ограничьте пул потоков обработки изображений, добавив `-e CONCURRENT_JOBS=1 -e MAX_WORKER_THREADS=2` к команде выше, а тяжёлые пакеты ИИ не устанавливайте. В разделе [Настройки для слабого оборудования](/ru/guide/low-resource#tuning-knobs) перечислены другие полезные ограничения и описано, чего ждать от ограниченного железа.
:::

::: tip Анонимная продуктовая аналитика
SnapOtter по умолчанию включает анонимную продуктовую аналитику. Чтобы отключить её, откройте **Настройки → Система → Конфиденциальность** и выключите **Анонимную продуктовую аналитику**. Она сразу прекращается для всего экземпляра.

Также можно задать переменную окружения `SNAPOTTER_TELEMETRY=0` (подходят и `false` с `off`), чтобы отключить всю телеметрию экземпляра без пересборки.

Мониторинг ошибок работает на [Sentry](https://sentry.io), который спонсирует SnapOtter через свою программу для открытого ПО.

Подробнее о том, что собирается, см. [Что собирает SnapOtter](/ru/guide/telemetry).
:::

## Ускорение на GPU {#gpu-acceleration}

GPU NVIDIA заметно ускоряет тяжёлые инструменты ИИ: увеличение (примерно в 47 раз), улучшение лиц (примерно в 12 раз), транскрибацию и удаление фона (примерно в 4 раза каждое). OCR, обнаружение лиц и восстановление фотографий по-прежнему упираются в CPU, поэтому GPU им не помогает. Один и тот же образ подходит для обоих случаев; добавьте `--gpus all`:

```bash
docker run -d --name SnapOtter -p 1349:1349 --gpus all -v SnapOtter-data:/data snapotter/snapotter:latest
```

Для этого на хосте нужен [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html). Без CUDA SnapOtter автоматически переходит на CPU. Ускорение на встроенных GPU Intel/AMD через VA-API, Quick Sync или OpenCL для ИИ-вывода сейчас не поддерживается.

- В разделе [Требования к оборудованию](/ru/guide/deployment#full-ai-tools-on-nvidia-cuda) приведены полные замеры на GPU и CPU, а в [тестах образа Docker](/ru/guide/docker-tags#benchmarks) показатели тёплого и холодного старта.
- Если инструменты ИИ всё равно работают на CPU, см. [Проверка ускорения GPU](/ru/guide/deployment#verify-gpu-acceleration).
- Для Compose используйте [быстрый старт с NVIDIA CUDA](/ru/guide/deployment#quick-start-nvidia-cuda) в руководстве по развёртыванию.

## Другие способы установки {#other-ways-to-install}

### Один контейнер через Compose {#single-container-compose}

Тот же контейнер во встроенном режиме, что и в быстром старте, но оформленный как файл Compose, чтобы им было проще управлять и менять его. Сохраните его как `docker-compose.yml` и выполните `docker compose up -d`:

```yaml
services:
  snapotter:
    image: snapotter/snapotter:latest
    container_name: SnapOtter
    ports:
      - "1349:1349"
    volumes:
      - SnapOtter-data:/data
      - SnapOtter-workspace:/tmp/workspace  # keeps job results across upgrades
    environment:
      - DEFAULT_USERNAME=admin
      - DEFAULT_PASSWORD=admin  # you're asked to change it on first login
    restart: unless-stopped
    # mem_limit: 4g
    # cpus: 2

volumes:
  SnapOtter-data:
  SnapOtter-workspace:
```

Как и команда `docker run`, он подходит для знакомства с SnapOtter и небольших установок. Все параметры из раздела [Конфигурация](/ru/guide/configuration) задаются в `environment`.

В Podman с SELinux см. [Podman и SELinux](/ru/guide/deployment#podman-selinux).

### Docker Compose (продакшен) {#docker-compose}

Используйте продакшен-файл, который сопровождается и тестируется с каждым выпуском, вместо копирования сокращённого примера Compose с этой страницы:

```bash
install -d -m 700 snapotter && cd snapotter
curl --proto '=https' --tlsv1.2 -fsSLo docker-compose.yml \
  https://raw.githubusercontent.com/snapotter-hq/SnapOtter/v2.4.0/docker/docker-compose.yml

# Keep generated service credentials out of shell history and world-readable files.
umask 077
POSTGRES_PASSWORD="$(openssl rand -hex 32)"
REDIS_PASSWORD="$(openssl rand -hex 32)"
printf 'POSTGRES_PASSWORD=%s\nREDIS_PASSWORD=%s\n' \
  "$POSTGRES_PASSWORD" "$REDIS_PASSWORD" > .env

docker compose -f docker-compose.yml pull
docker compose -f docker-compose.yml up -d --no-build
```

Откройте [http://localhost:1349](http://localhost:1349) и войдите с данными `admin` / `admin`.

Стандартный [`docker/docker-compose.yml`](https://github.com/snapotter-hq/SnapOtter/blob/v2.4.0/docker/docker-compose.yml) включает все четыре тома среды выполнения, проверки состояния, ограничения ресурсов, устойчивую конфигурацию Redis, зафиксированные образы базы данных и кэша и актуальное усиление защиты контейнеров. Сразу после первого входа смените пароль администратора по умолчанию. Для воспроизводимого развёртывания закрепите образ приложения SnapOtter на проверенном вами теге выпуска или дайджесте, а не следуйте за `latest`.

Все переменные окружения описаны в разделе [Конфигурация](/ru/guide/configuration), а рекомендации по секретам, сетевой политике и резервному копированию в разделе [Безопасность и усиление защиты](/ru/guide/security).

### GitHub Container Registry {#ghcr}

Docker Hub и GHCR публикуют один и тот же образ при каждом выпуске. Чтобы скачать образ из GHCR, замените имя образа:

```bash
docker run -d --name SnapOtter -p 1349:1349 -v SnapOtter-data:/data ghcr.io/snapotter-hq/snapotter:latest
```

### Сборка из исходников {#build-from-source}

**Требования:** Node.js 22.22+, pnpm 9+, Docker (для Postgres и Redis), Python 3.11+ (для функций ИИ), Git.

```bash
git clone https://github.com/snapotter-hq/SnapOtter.git
cd SnapOtter
docker compose -f docker-compose.dev.yml up -d   # start Postgres + Redis
pnpm install
pnpm dev
```

- Фронтенд: [http://localhost:1351](http://localhost:1351)
- Бэкенд: [http://localhost:13490](http://localhost:13490)

## Что можно делать {#what-you-can-do}

### Обработка файлов (200+ инструментов) {#file-processing-200-tools}

| Модальность | Количество | Примеры инструментов |
|----------|-------|---------------|
| **Изображения** | 114 | Изменение размера, обрезка, сжатие, конвертация, удаление фона, увеличение, OCR, водяной знак, коллаж, раскрашивание, инструменты GIF, пресеты форматов |
| **Видео** | 63 | Обрезка, кадрирование, сжатие, конвертация, объединение, извлечение аудио, автосубтитры, видео в GIF, изменение размера, стабилизация, пресеты форматов |
| **Аудио** | 57 | Обрезка, объединение, конвертация, нормализация, шумоподавление, транскрибация, сдвиг высоты тона, затухание, создание рингтонов, пресеты форматов |
| **PDF / документы** | 37 | Объединение, разделение, сжатие, OCR, водяной знак, редактирование (скрытие данных), Word в PDF, Excel в PDF, поворот, защита, восстановление |
| **Файлы** | 32 | CSV в JSON, JSON в XML, объединение CSV, разделение CSV, создание ZIP, извлечение ZIP, конструктор диаграмм, YAML/JSON, конвертация шрифтов, калькулятор пропорций, Base64, пресеты форматов |

### Конвейеры {#pipelines}

Объединяйте инструменты в многошаговые рабочие процессы и применяйте их к одному изображению или к целой пачке:

1. Откройте **Конвейеры** на боковой панели.
2. Добавьте шаги (любой инструмент с любыми настройками).
3. Запустите для одного файла или сразу для всей пачки.
4. Сохраните конвейер для повторного использования.

По умолчанию конвейер допускает 20 шагов. Задайте [`MAX_PIPELINE_STEPS=0`](/ru/guide/configuration#env-max-pipeline-steps), чтобы снять ограничение.

### Библиотека файлов {#file-library}

Каждый обработанный файл можно сохранить в библиотеку **Файлы**. SnapOtter ведёт полную историю версий, так что вы можете проследить каждый шаг обработки от исходной загрузки до итогового результата.

Сохранение выполняется явно: результаты, сохранённые в библиотеку, хранятся до тех пор, пока вы их не удалите, а обработанные и несохранённые результаты автоматически удаляются через 72 часа (настраивается через [`FILE_MAX_AGE_HOURS`](/ru/guide/configuration#env-file-max-age-hours)).

### REST API и ключи API {#rest-api-api-keys}

Каждый инструмент доступен по HTTP:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_<your-api-key>" \
  -F "file=@photo.jpg" \
  -F 'settings={"width":800,"height":600,"fit":"cover"}'
```

Создавайте ключи API в разделе **Настройки → Ключи API**. Все конечные точки описаны в [справочнике REST API](/ru/api/rest), а интерактивный справочник доступен по адресу [http://localhost:1349/api/docs](http://localhost:1349/api/docs).

### Несколько пользователей и команды {#multi-user-teams}

Включите работу нескольких пользователей с ролевым управлением доступом:

- **Администратор**: полный доступ, управление пользователями, командами, настройками, всеми файлами, конвейерами и ключами API
- **Пользователь**: работа с инструментами, управление собственными файлами, конвейерами и ключами API

Создавайте команды в разделе **Настройки → Команды**, чтобы группировать пользователей.

Задайте [`AUTH_ENABLED=true`](/ru/guide/configuration#env-auth-enabled) (или `false` для одного пользователя или личного использования без входа).

## Использование с телефона {#use-it-from-your-phone}

SnapOtter работает в мобильных браузерах, и его можно установить как приложение. Откройте свой экземпляр на телефоне, затем:

- **iPhone / iPad (Safari):** нажмите «Поделиться», затем **На экран «Домой»**.
- **Android (Chrome):** откройте меню браузера и нажмите **Установить приложение**.

Установленное приложение открывается в отдельном окне сразу на вашем экземпляре.

Есть одно ограничение: браузеры предлагают установку только по HTTPS. Обычный HTTP-адрес в вашей локальной сети по-прежнему отлично работает во вкладке браузера; для полноценной установки разместите экземпляр за обратным прокси с сертификатом (см. [руководство по развёртыванию](/ru/guide/deployment)).

На телефонах и планшетах инструменты для изображений показывают кнопку **Сделать фото** рядом с кнопкой загрузки. Сфотографируйте чек или доску, и снимок сразу попадёт в инструмент.
