---
i18n_source_hash: 7c9891aa3509
i18n_provenance: human
i18n_output_hash: 38502e73de30
i18n_hash_version: 2
---
# SnapOtter dla Linuksa {#snapotter-for-linux}

Aplikacja desktopowa SnapOtter uruchamia na Twoim komputerze te same narzędzia co obraz Dockera, ale bez Dockera. Jest zbudowana dla 64-bitowych systemów Linux na procesorach Intel i AMD i przetestowana na Ubuntu 24.04.

## Instalacja {#install}

Są trzy sposoby instalacji i we wszystkich dostajesz tę samą aplikację. Pakiet `.deb` i AppImage pobierzesz ze [strony pobierania](https://snapotter.com/download), a bezpośrednie linki to `https://dl.snapotter.com/latest/snapotter_amd64.deb` i `https://dl.snapotter.com/latest/SnapOtter.AppImage`. W poniższych przykładach pojawiają się numery wersji; użyj nazwy zapisanego pliku.

- **`.deb` (zalecane)** dla Ubuntu, Debiana i pokrewnych dystrybucji:

  ```bash
  sudo apt install ./snapotter_<version>_amd64.deb
  ```

- **repozytorium apt**, jeśli chcesz, żeby `apt upgrade` aktualizował SnapOtter. To opcja dobrowolna: instalacja pakietu `.deb` go nie dodaje. W Ubuntu 24.04, Debianie 12 i nowszych:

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

  Klucz poświadcza tylko to repozytorium, bo `Signed-By` wiąże go z tym jednym źródłem. Aby przestać używać repozytorium, usuń `/etc/apt/sources.list.d/snapotter.sources` i `/etc/apt/keyrings/snapotter.asc`.

- **AppImage** dla innych dystrybucji. Nadaj mu uprawnienie do wykonywania i uruchom:

  ```bash
  chmod +x SnapOtter-<version>.AppImage
  ./SnapOtter-<version>.AppImage
  ```

  Jeśli zobaczysz komunikat `No suitable fusermount binary found`, zainstaluj FUSE 3 (`sudo apt install fuse3` w Ubuntu). Możesz też uruchomić plik z opcją `--appimage-extract-and-run`, która przy każdym starcie rozpakowuje około 270 MB do `/tmp`.

## Pierwsze uruchomienie {#first-run}

Przy pierwszym starcie SnapOtter pobiera swoje środowisko uruchomieniowe (około 2,5 GB), sprawdza jego podpis i sumę kontrolną, po czym rozpakowuje je do około 7,5 GB. Przygotuj około 15 GB wolnego miejsca. Kolejne uruchomienia trwają kilka sekund i nie wymagają sieci.

Aplikacja sprawdza dostępność nowych wersji. Możesz to wyłączyć w menu SnapOtter (zobacz [Aktualizacje](#updates)).

Na ekranie konfiguracji jest pole wyboru **Share anonymous usage and crash reports**. Nie wysyła ono nazw plików, ich zawartości ani danych osobowych, a później możesz je zmienić w ustawieniach.

### Jednorazowe uprawnienie (AppImage w Ubuntu 24.04 i nowszych) {#sandbox-permission}

SnapOtter przetwarza Twoje pliki w piaskownicy (`bwrap`, z projektu bubblewrap). Ubuntu 24.04 i nowsze ograniczają rodzaj piaskownicy, którego potrzebuje, więc ktoś musi go zezwolić.

- Pakiet `.deb` zawiera własną kopię `bwrap` w `/usr/lib/snapotter/bwrap` oraz profil AppArmor w `/usr/share/snapotter/snapotter-bwrap.apparmor`. W systemach, które ograniczają piaskownicę (Ubuntu 24.04 i nowsze), pakiet kopiuje profil do `/etc/apparmor.d/snapotter-bwrap` i ładuje go za Ciebie.
- AppImage nie potrafi samodzielnie zainstalować plików w całym systemie, więc pyta o zgodę raz. Kliknij **Add the permission** i podaj hasło. W terminalu możesz zrobić to samo poleceniem:

  ```bash
  ./SnapOtter-<version>.AppImage --install-sandbox-helper
  ```

  Używa ono `pkexec`, żeby umieścić kopię `bwrap` w `/usr/local/lib/snapotter/bwrap`, a gdy AppArmor w systemie akceptuje profil, instaluje go w `/etc/apparmor.d/snapotter-bwrap-local`. Profil wskazuje wyłącznie ten jeden plik, więc `/usr/bin/bwrap` pozostaje tak ograniczony jak wcześniej.

W dystrybucjach, które nie ograniczają piaskownicy, żaden z tych kroków nie jest potrzebny.

## Otwieranie plików {#open-files}

SnapOtter pojawia się w menu **Open With** menedżera plików dla typów plików obsługiwanych przez jego narzędzia. Otwarcie obsługiwanego pliku w ten sposób lub podanie go w wierszu poleceń za pomocą `snapotter <file>` albo `./SnapOtter-<version>.AppImage <file>` przenosi uruchomione okno na wierzch i wczytuje plik do pasującego narzędzia. Przeciągnięcie pliku na okno SnapOtter umieszcza go w obszarze przesyłania otwartego narzędzia.

## Weryfikacja pobranego pliku {#verify}

Każde wydanie ma plik `SHA256SUMS` obok instalatorów, a pakiet `.deb` i AppImage mają podpisy minisign. Użyj linków z numerem wersji ze [strony pobierania](https://snapotter.com/download), ponieważ plik sum kontrolnych wymienia nazwy plików z wersją (`snapotter_<version>_amd64.deb`, a nie alias `latest/`).

```bash
sha256sum -c --ignore-missing SHA256SUMS
```

Aby sprawdzić sam plik sum kontrolnych, zainstaluj [minisign](https://jedisct1.github.io/minisign/) i uruchom:

```bash
minisign -Vm SHA256SUMS -x SHA256SUMS.minisig -P <public key>
```

Klucz publiczny to druga linia wartości `current` zdekodowanej z base64 w [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) w repozytorium. Aplikacja używa tego samego klucza do sprawdzania swojego środowiska uruchomieniowego i aktualizacji. Pakiet `.deb` lub AppImage możesz zweryfikować bezpośrednio w ten sam sposób, używając `<file>.minisig`.

## Aktualizacje {#updates}

SnapOtter sprawdza `dl.snapotter.com` pod kątem nowej wersji minutę po uruchomieniu, a potem raz dziennie. Zapytanie nie niesie żadnego identyfikatora i jest niezależne od analityki: wyłączysz je opcją **Check for Updates Automatically** w menu SnapOtter, a **Check for Updates…** możesz wybrać w dowolnej chwili. Gdy pojawi się nowa wersja, SnapOtter pyta o zgodę, zanim cokolwiek pobierze. AppImage aktualizuje się samodzielnie: SnapOtter sprawdza podpis pobranego pliku, podmienia plik AppImage i uruchamia się ponownie, a jeśli coś jeszcze działa, najpierw znów pyta. Instalacja z pakietu `.deb` nie może zastąpić się sama bez uprawnień roota, więc SnapOtter informuje o nowej wersji i otwiera stronę pobierania.

## Gdzie co się znajduje {#where-things-live}

| Co | Gdzie |
|---|---|
| Środowisko uruchomieniowe, Twoje pliki, ustawienia | `~/.local/share/snapotter/` (Twoje pliki i baza danych są w jego folderze `data/`) |
| Logi | `~/.local/share/snapotter/logs/` |
| Pliki pobierane z aplikacji | Twój folder Pobrane |

Jeśli ustawiono `XDG_DATA_HOME`, folderem jest zamiast tego `$XDG_DATA_HOME/snapotter/`.

## Mało miejsca na dysku {#low-disk}

SnapOtter pilnuje wolnego miejsca tam, gdzie leżą Twoje dane. Poniżej 5 GB pokazuje ostrzeżenie. Poniżej 2 GB zatrzymuje środowisko uruchomieniowe, zanim zapisy zaczną się nie udawać, i uruchamia je ponownie, gdy zwolnisz miejsce i wybierzesz **Try again**.

## GPU {#gpu}

Korzystanie z GPU jest domyślnie włączone. Gdy zainstalowany jest sterownik NVIDIA, SnapOtter automatycznie przekazuje GPU swoim narzędziom AI, a bez niego uruchamia je na CPU. Aby wymusić CPU, zamknij SnapOtter, ustaw `"gpu": "off"` w `~/.local/share/snapotter/shell.json` i uruchom go ponownie.

## Co chroni piaskownica, a czego nie {#sandbox-limits}

- Tylko własne okno SnapOtter może korzystać z aplikacji. Nasłuchuje wyłącznie na `127.0.0.1`, odrzuca żądania ze stron internetowych w Twojej przeglądarce i przy każdym uruchomieniu dostaje nowy klucz sesji.
- Środowisko uruchomieniowe jest w piaskownicy tylko do odczytu, więc złośliwy plik nie może zmienić programów, które później otwierają kolejne pliki.
- Nie chroni przed innymi programami uruchamianymi z Twojego konta. One już mogą czytać Twoje pliki. Mogą też odczytać klucz sesji działającej aplikacji (z `/proc/<pid>/environ`) oraz hasła do bazy danych w `~/.local/share/snapotter/data/.embedded-db-secrets`.
- Procesy piaskownicy zachowują członkostwo Twojego użytkownika w grupach. Ma to znaczenie tylko dla widoków tylko do odczytu `/sys` i `resolv.conf`, które piaskownica współdzieli z hostem.

## Rozwiązywanie problemów {#troubleshooting}

- **"The sandbox permission is missing"** (`.deb`): uruchom `sudo install -m 0644 /usr/share/snapotter/snapotter-bwrap.apparmor /etc/apparmor.d/snapotter-bwrap && sudo apparmor_parser -r /etc/apparmor.d/snapotter-bwrap` albo zainstaluj pakiet ponownie.
- **"The permission couldn't be added"** (AppImage): spróbuj jeszcze raz i sprawdź, czy działa agent uwierzytelniania polkit. Bez niego `pkexec` nie może poprosić o hasło.
- **"Port 1349 is in use"**: zamknij program, który go zajmuje, i kliknij **Try again**, albo kliknij **Use a different port**. Nowy port resetuje preferencje przechowywane przez okno, takie jak motyw, język, zapisane podpisy i autozapis edytora.
- **Cokolwiek innego**: na karcie błędu są **Copy diagnostics**, które pomija Twoją nazwę użytkownika i folder domowy, oraz **Repair runtime**, które pobiera środowisko uruchomieniowe od nowa i zachowuje Twoje pliki.

## Odinstalowanie {#uninstall}

Aby usunąć środowisko uruchomieniowe, pliki i ustawienia z poziomu aplikacji, wybierz **Usuń dane SnapOtter…** w menu SnapOtter. Poprosi o potwierdzenie, zatrzyma SnapOtter, usunie jego dane i dane okna oraz ponownie otworzy ekran konfiguracji.

Usunięcie aplikacji dowolnym z dwóch sposobów poniżej pozostawia Twoje pliki w `~/.local/share/snapotter/`. Usuń ten folder, jeśli ich nie chcesz.

- **`.deb`:** pakiet nazywa się `snapotter` (pobrany plik to `snapotter_<version>_amd64.deb`). Uruchom:

  ```bash
  sudo apt remove snapotter
  ```

  Usuwa to aplikację, jej kopię `bwrap` i profil AppArmor.
- **AppImage:** uruchom go raz z `--remove-sandbox-helper`. Poprosi o hasło, a potem usunie `/usr/local/lib/snapotter/bwrap` i `/etc/apparmor.d/snapotter-bwrap-local`. Następnie usuń plik AppImage. Jeśli usuniesz plik najpierw, oba te elementy zostaną, bo nic innego ich nie usuwa.

  ```bash
  ./SnapOtter-<version>.AppImage --remove-sandbox-helper
  ```
