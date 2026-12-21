---
i18n_source_hash: cc8f8eae40bc
i18n_provenance: machine
i18n_output_hash: 767b88a30345
i18n_hash_version: 2
---
# SnapOtter для Linux {#snapotter-for-linux}

Настольное приложение SnapOtter запускает те же инструменты, что и образ Docker, на вашем компьютере и без Docker. Оно собрано для 64-разрядных Linux на Intel и AMD и протестировано на Ubuntu 24.04.

## Установка {#install}

Установить можно тремя способами, и во всех случаях это одно и то же приложение. `.deb` и AppImage скачиваются со [страницы загрузки](https://snapotter.com/download), а прямые ссылки: `https://dl.snapotter.com/latest/snapotter_amd64.deb` и `https://dl.snapotter.com/latest/SnapOtter.AppImage`. В примерах ниже встречаются номера версий; подставляйте имя сохранённого файла.

- **`.deb` (рекомендуется)** для Ubuntu, Debian и родственных дистрибутивов:

  ```bash
  sudo apt install ./snapotter_<version>_amd64.deb
  ```

- **Репозиторий apt**, если вы хотите, чтобы `apt upgrade` поддерживал SnapOtter в актуальном состоянии. Он подключается по желанию: при установке `.deb` репозиторий не добавляется. Для Ubuntu 24.04, Debian 12 и новее:

  ```bash
  sudo install -d -m 0755 /etc/apt/keyrings
  sudo curl -fsSL https://dl.snapotter.com/apt/snapotter.asc -o /etc/apt/keyrings/snapotter.asc
  sudo tee /etc/apt/sources.list.d/snapotter.sources >/dev/null <<'EOF'
  Types: deb
  URIs: https://dl.snapotter.com/apt
  Suites: stable
  Components: main
  Architectures: amd64
  Signed-By: /etc/apt/keyrings/snapotter.asc
  EOF
  sudo apt update
  sudo apt install snapotter
  ```

  Ключ ручается только за этот репозиторий, потому что `Signed-By` привязывает его к этому единственному источнику. Чтобы перестать использовать репозиторий, удалите `/etc/apt/sources.list.d/snapotter.sources` и `/etc/apt/keyrings/snapotter.asc`.

- **AppImage** для остальных дистрибутивов. Сделайте файл исполняемым и запустите его:

  ```bash
  chmod +x SnapOtter-<version>.AppImage
  ./SnapOtter-<version>.AppImage
  ```

  Если появится сообщение `No suitable fusermount binary found`, установите FUSE 3 (`sudo apt install fuse3` в Ubuntu). Или запустите файл с `--appimage-extract-and-run`: при каждом запуске он распаковывает около 270 МБ в `/tmp`.

## Первый запуск {#first-run}

При первом запуске загружается среда выполнения SnapOtter (около 2,5 ГБ), проверяются её подпись и контрольная сумма, после чего она распаковывается примерно до 7,5 ГБ. Оставьте около 15 ГБ свободного места. Последующие запуски занимают несколько секунд и не требуют сети.

Приложение проверяет наличие новых версий. Это можно отключить в меню SnapOtter (см. [Обновления](#updates)).

На экране настройки есть флажок **Share anonymous usage and crash reports**. Он не отправляет имена файлов, их содержимое и личные данные, и позже его можно изменить в Settings.

### Однократное разрешение (AppImage в Ubuntu 24.04 и новее) {#sandbox-permission}

SnapOtter обрабатывает ваши файлы внутри песочницы (`bwrap` из проекта bubblewrap). Ubuntu 24.04 и новее ограничивают тот тип песочницы, который нужен, поэтому разрешение кто-то должен выдать.

- `.deb` содержит собственную копию `bwrap` в `/usr/lib/snapotter/bwrap` и профиль AppArmor в `/usr/share/snapotter/snapotter-bwrap.apparmor`. В системах, где песочница ограничена (Ubuntu 24.04 и новее), пакет копирует профиль в `/etc/apparmor.d/snapotter-bwrap` и загружает его за вас.
- AppImage не может сам установить файлы на уровне системы, поэтому один раз спрашивает разрешение. Нажмите **Add the permission** и введите пароль. Из терминала то же самое делается так:

  ```bash
  ./SnapOtter-<version>.AppImage --install-sandbox-helper
  ```

  Команда использует `pkexec`, чтобы поместить копию `bwrap` в `/usr/local/lib/snapotter/bwrap`, и, если AppArmor системы принимает профиль, устанавливает его в `/etc/apparmor.d/snapotter-bwrap-local`. Профиль указывает именно на этот файл, поэтому `/usr/bin/bwrap` остаётся таким же ограниченным, как и был.

В дистрибутивах, которые не ограничивают песочницу, ни один из этих шагов не нужен.

## Открытие файлов {#open-files}

SnapOtter появляется в меню **Open With** файлового менеджера для типов файлов, которые поддерживают его инструменты. Если открыть поддерживаемый файл этим способом или передать его в командной строке с помощью `snapotter <file>` или `./SnapOtter-<version>.AppImage <file>`, работающее окно выходит на передний план, а файл загружается в подходящий инструмент. При перетаскивании файла на окно SnapOtter он попадает в область загрузки открытого инструмента.

## Проверка загруженного файла {#verify}

Рядом с установщиками в каждом выпуске лежит файл `SHA256SUMS`, а у `.deb` и AppImage есть подписи minisign. Используйте ссылки с номером версии со [страницы загрузки](https://snapotter.com/download), потому что в файле контрольных сумм указаны имена файлов с версией (`snapotter_<version>_amd64.deb`, а не псевдоним `latest/`).

```bash
sha256sum -c --ignore-missing SHA256SUMS
```

Чтобы проверить сам файл контрольных сумм, установите [minisign](https://jedisct1.github.io/minisign/) и выполните:

```bash
minisign -Vm SHA256SUMS -x SHA256SUMS.minisig -P <public key>
```

Открытый ключ находится в `current` в файле [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) репозитория. Приложение использует тот же ключ для проверки своей среды выполнения и обновлений. `.deb` или AppImage можно проверить напрямую тем же способом, используя `<file>.minisig`.

## Обновления {#updates}

SnapOtter проверяет `dl.snapotter.com` на наличие новой версии через минуту после запуска, а затем раз в сутки. Запрос не содержит идентификатора и не связан с аналитикой: отключите его через **Check for Updates Automatically** в меню SnapOtter и проверяйте вручную через **Check for Updates…** в любое время. Когда появляется новая версия, SnapOtter спрашивает разрешения, прежде чем что-либо загружать. AppImage обновляется сам: SnapOtter проверяет подпись загруженного файла, заменяет файл AppImage и перезапускается, а если что-то ещё выполняется, сначала снова спрашивает. Установка через `.deb` не может заменить сама себя без root, поэтому SnapOtter сообщает о новой версии и открывает страницу загрузки.

## Где что хранится {#where-things-live}

| Что | Где |
|---|---|
| Среда выполнения, ваши файлы, настройки | `~/.local/share/snapotter/` (ваши файлы и база данных лежат в подпапке `data/`) |
| Журналы | `~/.local/share/snapotter/logs/` |
| Файлы, которые вы скачиваете из приложения | ваша папка «Загрузки» |

Если задана `XDG_DATA_HOME`, используется папка `$XDG_DATA_HOME/snapotter/`.

## Мало места на диске {#low-disk}

SnapOtter следит за свободным местом там, где лежат ваши данные. Если его меньше 5 ГБ, показывается предупреждение. Если меньше 2 ГБ, среда выполнения останавливается до того, как запись начнёт давать сбои, и запускается снова, когда вы освободите место и выберете **Try again**.

## GPU {#gpu}

Использование GPU включено по умолчанию. Если установлен драйвер NVIDIA, SnapOtter автоматически передаёт GPU своим инструментам ИИ, а без драйвера запускает их на CPU. Чтобы принудительно использовать CPU, закройте SnapOtter, задайте `"gpu": "off"` в `~/.local/share/snapotter/shell.json` и запустите его снова.

## От чего защищает песочница, а от чего нет {#sandbox-limits}

- Пользоваться приложением может только собственное окно SnapOtter. Оно слушает только `127.0.0.1`, отклоняет запросы с веб-страниц в вашем браузере и получает новый ключ сеанса при каждом запуске.
- Среда выполнения внутри песочницы доступна только для чтения, поэтому вредоносный файл не может изменить программы, которые открывают последующие файлы.
- Она не защищает от других программ, которые вы запускаете от своего имени. Они и так могут читать ваши файлы. Кроме того, они могут прочитать ключ сеанса работающего приложения (из `/proc/<pid>/environ`) и пароли баз данных в `~/.local/share/snapotter/data/.embedded-db-secrets`.
- Процессы песочницы сохраняют членство вашего пользователя в группах. Это важно только для представлений `/sys` и `resolv.conf` только для чтения, которые песочница делит с хостом.

## Устранение неполадок {#troubleshooting}

- **"The sandbox permission is missing"** (`.deb`): выполните `sudo install -m 0644 /usr/share/snapotter/snapotter-bwrap.apparmor /etc/apparmor.d/snapotter-bwrap && sudo apparmor_parser -r /etc/apparmor.d/snapotter-bwrap` или переустановите пакет.
- **"The permission couldn't be added"** (AppImage): повторите попытку и проверьте, что запущен агент аутентификации polkit. Без него `pkexec` не может запросить пароль.
- **"Port 1349 is in use"**: закройте программу, которая его занимает, и нажмите **Try again**, или нажмите **Use a different port**. Новый порт сбрасывает настройки, которые хранит окно: тему, язык, сохранённые подписи и автосохранение редактора.
- **Всё остальное**: на карточке ошибки есть **Copy diagnostics**, которая не включает ваше имя пользователя и домашнюю папку, и **Repair runtime**, которая заново загружает среду выполнения и сохраняет ваши файлы.

## Удаление {#uninstall}

Чтобы удалить среду выполнения, ваши файлы и настройки из приложения, выберите **Удалить данные SnapOtter…** в меню SnapOtter. Он запросит подтверждение, остановит SnapOtter, удалит его данные и хранилище окна и снова откроет экран настройки.

При удалении приложения любым из двух способов ниже ваши файлы остаются в `~/.local/share/snapotter/`. Удалите эту папку, если они вам не нужны.

- **`.deb`:** пакет называется `snap-otter` (загруженный файл называется `snapotter_<version>_amd64.deb`). Выполните:

  ```bash
  sudo apt remove snap-otter
  ```

  Это удалит приложение, его копию `bwrap` и профиль AppArmor.
- **AppImage:** запустите его один раз с `--remove-sandbox-helper`. Он запросит пароль, а затем удалит `/usr/local/lib/snapotter/bwrap` и `/etc/apparmor.d/snapotter-bwrap-local`. После этого удалите файл AppImage. Если удалить файл раньше, оба объекта останутся, потому что больше их никто не удаляет.

  ```bash
  ./SnapOtter-<version>.AppImage --remove-sandbox-helper
  ```
