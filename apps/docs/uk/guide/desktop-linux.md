---
i18n_source_hash: 7c9891aa3509
i18n_provenance: human
i18n_output_hash: 0bb4be0f5eb0
i18n_hash_version: 2
---
# SnapOtter для Linux {#snapotter-for-linux}

Застосунок SnapOtter для комп'ютера запускає на вашому пристрої ті самі інструменти, що й образ Docker, але без Docker. Він зібраний для 64-бітних систем Linux на процесорах Intel і AMD та протестований на Ubuntu 24.04.

## Встановлення {#install}

Є три способи встановлення, і в усіх випадках ви отримуєте той самий застосунок. Пакет `.deb` і AppImage можна завантажити зі [сторінки завантаження](https://snapotter.com/download), а прямі посилання: `https://dl.snapotter.com/latest/snapotter_amd64.deb` і `https://dl.snapotter.com/latest/SnapOtter.AppImage`. У прикладах нижче вказано номери версій; використовуйте назву збереженого файлу.

- **`.deb` (рекомендовано)** для Ubuntu, Debian та споріднених дистрибутивів:

  ```bash
  sudo apt install ./snapotter_<version>_amd64.deb
  ```

- **репозиторій apt**, якщо хочете, щоб `apt upgrade` підтримував SnapOtter актуальним. Це необов'язково: встановлення пакета `.deb` його не додає. В Ubuntu 24.04, Debian 12 і новіших:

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

  Ключ засвідчує лише цей репозиторій, бо `Signed-By` прив'язує його до цього одного джерела. Щоб припинити користуватися репозиторієм, видаліть `/etc/apt/sources.list.d/snapotter.sources` і `/etc/apt/keyrings/snapotter.asc`.

- **AppImage** для інших дистрибутивів. Зробіть його виконуваним і запустіть:

  ```bash
  chmod +x SnapOtter-<version>.AppImage
  ./SnapOtter-<version>.AppImage
  ```

  Якщо з'явиться повідомлення `No suitable fusermount binary found`, встановіть FUSE 3 (`sudo apt install fuse3` в Ubuntu). Або запустіть файл з `--appimage-extract-and-run`: при кожному запуску він розпаковує близько 270 МБ у `/tmp`.

## Перший запуск {#first-run}

Під час першого запуску SnapOtter завантажує своє середовище виконання (близько 2,5 ГБ), перевіряє його підпис і контрольну суму та розпаковує до приблизно 7,5 ГБ. Залиште близько 15 ГБ вільного місця. Наступні запуски тривають кілька секунд і не потребують мережі.

Застосунок перевіряє наявність нових версій. Це можна вимкнути в меню SnapOtter (див. [Оновлення](#updates)).

На екрані налаштування є прапорець **Share anonymous usage and crash reports**. Він не надсилає імен файлів, їхнього вмісту чи особистих даних, і пізніше його можна змінити в налаштуваннях.

### Одноразовий дозвіл (AppImage в Ubuntu 24.04 і новіших) {#sandbox-permission}

SnapOtter обробляє ваші файли в пісочниці (`bwrap`, з проєкту bubblewrap). Ubuntu 24.04 і новіші обмежують тип пісочниці, який їй потрібен, тож хтось має його дозволити.

- Пакет `.deb` містить власну копію `bwrap` у `/usr/lib/snapotter/bwrap` і профіль AppArmor у `/usr/share/snapotter/snapotter-bwrap.apparmor`. У системах, що обмежують пісочницю (Ubuntu 24.04 і новіші), пакет копіює профіль до `/etc/apparmor.d/snapotter-bwrap` і завантажує його за вас.
- AppImage не може самостійно встановити файли для всієї системи, тому питає один раз. Натисніть **Add the permission** і введіть пароль. У терміналі те саме можна зробити так:

  ```bash
  ./SnapOtter-<version>.AppImage --install-sandbox-helper
  ```

  Команда використовує `pkexec`, щоб помістити копію `bwrap` у `/usr/local/lib/snapotter/bwrap`, і, якщо AppArmor системи приймає профіль, встановлює його в `/etc/apparmor.d/snapotter-bwrap-local`. Профіль вказує саме на цей файл, тож `/usr/bin/bwrap` лишається таким самим обмеженим, як і був.

У дистрибутивах, які не обмежують пісочницю, жоден із цих кроків не потрібен.

## Відкриття файлів {#open-files}

SnapOtter з’являється в меню **Open With** файлового менеджера для типів файлів, які підтримують його інструменти. Якщо відкрити підтримуваний файл у такий спосіб або передати його в командному рядку за допомогою `snapotter <file>` чи `./SnapOtter-<version>.AppImage <file>`, запущене вікно виходить на передній план, а файл завантажується в відповідний інструмент. Перетягування файлу на вікно SnapOtter додає його в область вивантаження відкритого інструменту.

## Перевірка завантаженого файлу {#verify}

Кожен випуск має файл `SHA256SUMS` поруч з інсталяторами, а пакет `.deb` і AppImage мають підписи minisign. Використовуйте посилання з номером версії зі [сторінки завантаження](https://snapotter.com/download), адже файл контрольних сум містить назви файлів з версіями (`snapotter_<version>_amd64.deb`, а не псевдонім `latest/`).

```bash
sha256sum -c --ignore-missing SHA256SUMS
```

Щоб перевірити сам файл контрольних сум, встановіть [minisign](https://jedisct1.github.io/minisign/) і виконайте:

```bash
minisign -Vm SHA256SUMS -x SHA256SUMS.minisig -P <public key>
```

Відкритий ключ: другий рядок значення `current`, декодованого з base64, у [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) у репозиторії. Застосунок використовує той самий ключ, щоб перевіряти своє середовище виконання й оновлення. Пакет `.deb` або AppImage можна перевірити напряму так само, використавши `<file>.minisig`.

## Оновлення {#updates}

SnapOtter перевіряє `dl.snapotter.com` на наявність нової версії через хвилину після запуску, а потім раз на добу. Запит не містить жодного ідентифікатора й не залежить від аналітики: вимкнути його можна параметром **Check for Updates Automatically** у меню SnapOtter, а **Check for Updates…** можна вибрати будь-коли. Коли з'являється нова версія, SnapOtter питає дозволу, перш ніж щось завантажувати. AppImage оновлюється сам: SnapOtter перевіряє підпис завантаженого файлу, замінює файл AppImage і перезапускається, а якщо щось ще працює, спершу питає знову. Установлення з пакета `.deb` не може замінити себе без прав root, тому SnapOtter повідомляє про нову версію й відкриває сторінку завантаження.

## Де що лежить {#where-things-live}

| Що | Де |
|---|---|
| Середовище виконання, ваші файли, налаштування | `~/.local/share/snapotter/` (ваші файли й база даних лежать у його теці `data/`) |
| Журнали | `~/.local/share/snapotter/logs/` |
| Файли, які ви завантажуєте із застосунку | ваша тека «Завантаження» |

Якщо задано `XDG_DATA_HOME`, то замість цього використовується тека `$XDG_DATA_HOME/snapotter/`.

## Мало місця на диску {#low-disk}

SnapOtter стежить за вільним місцем там, де лежать ваші дані. Коли лишається менше 5 ГБ, він показує попередження. Коли менше 2 ГБ, він зупиняє середовище виконання, перш ніж запис почне давати збої, і запускає його знову, щойно ви звільните місце й виберете **Try again**.

## GPU {#gpu}

Використання GPU увімкнене за замовчуванням. Якщо встановлено драйвер NVIDIA, SnapOtter автоматично віддає GPU своїм AI-інструментам, а без нього запускає їх на CPU. Щоб примусово використовувати CPU, закрийте SnapOtter, задайте `"gpu": "off"` у `~/.local/share/snapotter/shell.json` і запустіть його знову.

## Що пісочниця захищає, а що ні {#sandbox-limits}

- Користуватися застосунком може лише власне вікно SnapOtter. Він слухає тільки `127.0.0.1`, відхиляє запити з веб-сторінок у вашому браузері й отримує новий ключ сеансу при кожному запуску.
- Середовище виконання в пісочниці доступне лише для читання, тож шкідливий файл не може змінити програми, які пізніше відкриватимуть інші файли.
- Вона не захищає від інших програм, які ви запускаєте від свого імені. Вони вже можуть читати ваші файли. Вони також можуть прочитати ключ сеансу запущеного застосунку (з `/proc/<pid>/environ`) і паролі до бази даних у `~/.local/share/snapotter/data/.embedded-db-secrets`.
- Процеси пісочниці зберігають членство вашого користувача в групах. Це має значення лише для представлень `/sys` і `resolv.conf` лише для читання, які пісочниця ділить з хостом.

## Усунення несправностей {#troubleshooting}

- **"The sandbox permission is missing"** (`.deb`): виконайте `sudo install -m 0644 /usr/share/snapotter/snapotter-bwrap.apparmor /etc/apparmor.d/snapotter-bwrap && sudo apparmor_parser -r /etc/apparmor.d/snapotter-bwrap` або перевстановіть пакет.
- **"The permission couldn't be added"** (AppImage): спробуйте ще раз і перевірте, чи працює агент автентифікації polkit. Без нього `pkexec` не може запитати пароль.
- **"Port 1349 is in use"**: закрийте програму, що його займає, і натисніть **Try again**, або натисніть **Use a different port**. Новий порт скидає налаштування, які зберігає вікно, як-от тему, мову, збережені підписи й автозбереження редактора.
- **Усе інше**: на картці помилки є **Copy diagnostics**, яка не містить вашого імені користувача й домашньої теки, та **Repair runtime**, яка завантажує середовище виконання заново й зберігає ваші файли.

## Видалення {#uninstall}

Щоб видалити середовище виконання, ваші файли та налаштування з застосунку, виберіть **Видалити дані SnapOtter…** у меню SnapOtter. Він попросить підтвердження, зупинить SnapOtter, видалить його дані та сховище вікна й знову відкриє екран налаштування.

Видалення застосунку будь-яким із двох способів нижче залишає ваші файли в `~/.local/share/snapotter/`. Видаліть цю теку, якщо вони вам не потрібні.

- **`.deb`:** пакет називається `snapotter` (завантажений файл: `snapotter_<version>_amd64.deb`). Виконайте:

  ```bash
  sudo apt remove snapotter
  ```

  Це видаляє застосунок, його копію `bwrap` і профіль AppArmor.
- **AppImage:** запустіть його один раз з `--remove-sandbox-helper`. Він запитає пароль, а потім видалить `/usr/local/lib/snapotter/bwrap` і `/etc/apparmor.d/snapotter-bwrap-local`. Після цього видаліть файл AppImage. Якщо видалити файл першим, обидва ці об'єкти залишаться, бо більше нічого їх не прибирає.

  ```bash
  ./SnapOtter-<version>.AppImage --remove-sandbox-helper
  ```
