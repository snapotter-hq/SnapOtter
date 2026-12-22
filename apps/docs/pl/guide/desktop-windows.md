---
i18n_source_hash: 6ff747a11a98
i18n_provenance: human
i18n_output_hash: 3a63a8943dd4
i18n_hash_version: 2
---
# SnapOtter dla Windows {#snapotter-for-windows}

Aplikacja desktopowa SnapOtter uruchamia na Twoim komputerze te same narzędzia co obraz Dockera, bez Dockera. Działa wewnątrz WSL 2, czyli Podsystemu Windows dla systemu Linux, który jest częścią Windows, i tylko okno SnapOtter może się z nim komunikować. Jest zbudowana dla 64-bitowych komputerów z procesorami Intel i AMD i przetestowana na Windows 10 22H2 (kompilacja 19045).

## Wymagania {#requirements}

- Windows 11 albo Windows 10 w wersji 2004 (kompilacja 19041) lub nowszej, na komputerze x64. Windows na procesorach Arm nie jest jeszcze obsługiwany.
- WSL 2. Jeśli nie jest zainstalowany, SnapOtter proponuje jego instalację (zobacz [Pierwsze uruchomienie](#first-run)).
- Włączona sprzętowa wirtualizacja (Intel VT-x lub AMD-V). Większość komputerów ma ją już włączoną.
- Około 16 GB wolnego miejsca na dysku na pierwszą konfigurację: 2,7 GB do pobrania, 8,4 GB po rozpakowaniu i 5 GB zapasu do pracy.
- 8 GB RAM lub więcej. Rozpoznawanie tekstu (OCR) i narzędzia AI wymagają, żeby WSL miał co najmniej 4,5 GB.

## Instalacja {#install}

1. Pobierz instalator ze [strony pobierania](https://snapotter.com/download) (bezpośredni link: `https://dl.snapotter.com/latest/SnapOtter-Setup.exe`) i otwórz go. Instaluje się tylko dla Twojego użytkownika i nie prosi o uprawnienia administratora.
2. Otwórz SnapOtter z menu Start.

### SmartScreen {#smartscreen}

Instalator jest podpisany za pomocą Azure Artifact Signing. Windows SmartScreen buduje reputację osobno dla każdego wydawcy i każdego pliku, więc gdy nowe wydanie jest młode, może nadal wyświetlać komunikat „System Windows ochronił ten komputer" albo „nierozpoznana aplikacja". Jeśli tak się stanie, kliknij instalator prawym przyciskiem myszy, otwórz **Properties** i na karcie **Digital Signatures** sprawdź, czy podpis jest prawidłowy, a podpisującym jest CHOCOLATE WAFERS GENERAL TRADING PTE. LTD. Następnie wybierz **More info** i **Run anyway**. Aby mieć pewność, że plik jest tym, który opublikowaliśmy, najpierw [zweryfikuj pobrany plik](#verify).

### Weryfikacja pobranego pliku {#verify}

Każde wydanie ma plik `SHA256SUMS` obok instalatorów. Strona pobierania linkuje instalator z numerem wersji, którego nazwa zgadza się z plikiem sum kontrolnych. W PowerShellu:

```powershell
(Get-FileHash .\SnapOtter-Setup-<version>.exe -Algorithm SHA256).Hash
```

Porównaj wynik z wierszem dla tego pliku w `SHA256SUMS`. Plik sum kontrolnych jest też podpisany za pomocą [minisign](https://jedisct1.github.io/minisign/) (`SHA256SUMS.minisig`); klucz publiczny to druga linia wartości `current` zdekodowanej z base64 w [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) w repozytorium.

## Pierwsze uruchomienie {#first-run}

Przy pierwszym starcie SnapOtter sprawdza Twój komputer, a następnie pobiera swoje środowisko uruchomieniowe (około 2,7 GB), sprawdza jego podpis i sumę kontrolną oraz je rozpakowuje. Na naszym testowym laptopie (Intel Core i7-8550U z 16 GB RAM) całe pierwsze uruchomienie zajęło około 4 minut w szybkiej sieci lokalnej. Większość tego czasu zależy od szybkości pobierania.

Aplikacja sprawdza dostępność nowych wersji. Możesz to wyłączyć w menu SnapOtter (zobacz [Aktualizacje](#updates)).

Na ekranie konfiguracji jest pole wyboru **Share anonymous usage and crash reports**. Nie wysyła ono nazw plików, ich zawartości ani danych osobowych, a później możesz je zmienić w ustawieniach.

Jeśli WSL nie jest jeszcze zainstalowany, SnapOtter pokazuje kartę **Install WSL**. Instalacja prosi o uprawnienia administratora, a potem wymaga restartu. Wybierz **Restart now** albo **Later**, żeby zrestartować samodzielnie. Po ponownym zalogowaniu SnapOtter otworzy się znowu i będzie kontynuował od miejsca, w którym skończył.

## Uruchamianie i zamykanie {#startup-and-shutdown}

Po konfiguracji SnapOtter jest gotowy po około 30 sekundach na testowym laptopie. Zamknięcie okna czysto zatrzymuje wszystko w około 5 sekund.

## Otwieranie plików {#open-files}

SnapOtter pojawia się w menu **Open With** systemu Windows dla typów plików obsługiwanych przez jego narzędzia. Otwarcie obsługiwanego pliku w ten sposób przenosi okno SnapOtter na wierzch i wczytuje plik do pasującego narzędzia, także gdy SnapOtter już działa. Przeciągnięcie pliku na okno SnapOtter umieszcza go w obszarze przesyłania otwartego narzędzia.

## Pamięć i narzędzia AI {#memory-and-ai}

WSL ma jeden limit pamięci, wspólny dla wszystkich Twoich dystrybucji Linuksa i Docker Desktop. Ustawia się go w `%USERPROFILE%\.wslconfig` i domyślnie wynosi połowę Twojej pamięci RAM. Jeśli WSL ma mniej niż 4,5 GB, SnapOtter pokazuje kartę z informacją, że OCR i narzędzia AI nie będą działać. Możesz:

- **Let WSL use more memory.** SnapOtter zmienia `.wslconfig` tylko wtedy, gdy zaznaczysz pole potwierdzające, że rozumiesz, iż restartuje to WSL. Ten restart na chwilę zatrzymuje Twoje pozostałe dystrybucje Linuksa i Docker Desktop. SnapOtter najpierw zapisuje obok kopię zapasową pliku (`.wslconfig.snapotter-<time>.bak`).
- **Continue without OCR and AI.** Wszystko inne działa.

Aby zmienić to samodzielnie, ustaw `memory=` w sekcji `[wsl2]` w `%USERPROFILE%\.wslconfig`, a potem uruchom `wsl --shutdown`:

```ini
[wsl2]
memory=6GB
```

OCR działał na testowym laptopie z 16 GB, gdzie WSL mógł użyć 12 GB.

## Co zobaczysz w Windows {#what-youll-see}

- Dystrybucja Linuksa o nazwie **SnapOtter** pojawia się na liście profili Windows Terminal i w sekcji **Linux** w Eksploratorze plików. Zawiera środowisko uruchomieniowe SnapOtter i Twoje pliki. Zostaw ją na miejscu: jej usunięcie kasuje Twoją bibliotekę SnapOtter.
- SnapOtter dotyka wyłącznie własnej dystrybucji. Nie uruchamia, nie zatrzymuje ani nie zmienia Twoich pozostałych dystrybucji, poza restartem WSL, na który zgadzasz się na karcie dotyczącej pamięci.
- Dystrybucja nie ma dostępu do Twojego dysku C: ani nie może uruchamiać programów Windows. SnapOtter wyłącza obie te możliwości.

## Miejsce na dysku {#disk-space}

Dystrybucja SnapOtter trzyma wszystko na jednym dysku wirtualnym, `%LOCALAPPDATA%\SnapOtter\wsl\ext4.vhdx`, który rośnie w miarę korzystania z SnapOtter. SnapOtter oznacza ten dysk jako rzadki (sparse), dzięki czemu Windows odzyskuje miejsce po usunięciu plików wewnątrz niego. WSL pozwala na to tylko wtedy, gdy dysk nie jest używany, więc jeśli inna dystrybucja albo Docker Desktop utrzymuje WSL uruchomiony, stanie się to przy pierwszym momencie, gdy WSL będzie bezczynny. WSL nazywa dyski rzadkie eksperymentalnymi.

## Aktualizacje {#updates}

SnapOtter sprawdza `dl.snapotter.com` pod kątem nowej wersji minutę po uruchomieniu, a potem raz dziennie. Zapytanie nie niesie żadnego identyfikatora i jest niezależne od analityki: wyłączysz je opcją **Check for Updates Automatically** w menu SnapOtter, a **Check for Updates…** możesz wybrać w dowolnej chwili. Gdy pojawi się nowa wersja, SnapOtter pyta o zgodę, zanim cokolwiek pobierze. Sprawdza podpis pobranego pliku, uruchamia instalator, a po jego zakończeniu SnapOtter startuje ponownie. Jeśli coś jeszcze działa, na przykład zadanie lub wysyłanie pliku, najpierw pyta jeszcze raz. Twoja biblioteka zostaje w dystrybucji SnapOtter.

## Mało miejsca na dysku {#low-disk}

SnapOtter sprawdza wolne miejsce na dysku, na którym leżą jego dane. Poniżej 5 GB pokazuje ostrzeżenie. Poniżej 2 GB zatrzymuje środowisko uruchomieniowe, zanim zapisy zaczną się nie udawać, i uruchamia je ponownie, gdy zwolnisz miejsce i wybierzesz **Try again**.

## Gdzie co się znajduje {#where-things-live}

| Co | Gdzie |
|---|---|
| Aplikacja, logi i ustawienia | `%LOCALAPPDATA%\SnapOtter\` |
| Środowisko uruchomieniowe i Twoje pliki | dysk WSL w `%LOCALAPPDATA%\SnapOtter\wsl\` |
| Pliki pobierane z aplikacji | Twój folder Pobrane |

## Co chroni, a czego nie {#security-limits}

- Tylko własne okno SnapOtter może korzystać z aplikacji. Nasłuchuje wyłącznie na `127.0.0.1`, odrzuca żądania ze stron internetowych w Twojej przeglądarce i przy każdym uruchomieniu dostaje nowy klucz sesji.
- Inne konta użytkowników Windows na tym komputerze nie mogą z niej korzystać bez tego klucza, a dystrybucje WSL należą do użytkownika, który je utworzył.
- Nie chroni przed innymi programami uruchamianymi z Twojego konta. One już mogą czytać Twoje pliki i mogą otworzyć dystrybucję SnapOtter za pomocą `wsl -d SnapOtter`, co daje im środowisko uruchomieniowe, Twoją bibliotekę, klucz sesji działającej aplikacji i hasła do bazy danych.

## Rozwiązywanie problemów {#troubleshooting}

- **"Windows protected your PC"** przy otwieraniu instalatora: zobacz [SmartScreen](#smartscreen).
- **"Update Windows to run SnapOtter"**: SnapOtter wymaga Windows 10 w wersji 2004 (kompilacja 19041) lub nowszej. Zainstaluj najnowsze aktualizacje Windows, a potem otwórz SnapOtter ponownie.
- **"SnapOtter doesn't run on Windows on Arm yet"**: aplikacja wymaga komputera x64. Nadal możesz uruchomić SnapOtter przez [Dockera](/pl/guide/getting-started) na innym komputerze.
- **"Turn on virtualization to run SnapOtter"**: uruchom ponownie komputer do ustawień firmware (często F2, F10, Del lub Esc zaraz po włączeniu zasilania), włącz Intel Virtualization Technology (VT-x), AMD-V lub SVM Mode, a potem otwórz SnapOtter ponownie. Jeśli jest już włączona, otwórz „Włącz lub wyłącz funkcje systemu Windows" i zaznacz Platforma maszyny wirtualnej.
- **"WSL still isn't ready"** po restarcie: otwórz PowerShell jako administrator, uruchom `wsl --install --no-distribution`, w razie prośby Windows zrestartuj komputer, a potem otwórz SnapOtter ponownie.
- **"WSL localhost forwarding is off"**: w Twoim `%USERPROFILE%\.wslconfig` jest `localhostForwarding=false`, więc okno nie może połączyć się z SnapOtter wewnątrz WSL. Zmień to na poniższe linie, uruchom `wsl --shutdown`, a potem wybierz **Check again**.

  ```ini
  [wsl2]
  localhostForwarding=true
  ```

- **"WSL has less memory than OCR and AI tools need"**: zobacz [Pamięć i narzędzia AI](#memory-and-ai).
- **"Port 1349 is in use"**: zamknij program, który go zajmuje, i kliknij **Try again**, albo kliknij **Use a different port**. Nowy port resetuje preferencje przechowywane przez okno, takie jak motyw, język, zapisane podpisy i autozapis edytora.
- **Cokolwiek innego**: na karcie błędu są **Copy diagnostics**, które pomija Twoją nazwę użytkownika i folder domowy, oraz **Repair runtime**, które pobiera środowisko uruchomieniowe od nowa i zachowuje Twoje pliki.

## Odinstalowanie {#uninstall}

Aby usunąć środowisko uruchomieniowe, pliki i ustawienia, gdy aplikacja jest zainstalowana, wybierz **Usuń dane SnapOtter…** w menu SnapOtter. Poprosi o potwierdzenie, zatrzyma SnapOtter, usunie dystrybucję SnapOtter i jej dysk oraz ponownie otworzy ekran konfiguracji. Twoje pozostałe dystrybucje nie są ruszane.

Otwórz **Settings > Apps**, wybierz **SnapOtter** i kliknij **Uninstall**. Dezinstalator pyta, czy usunąć dane aplikacji:

- Zostaw pole niezaznaczone, aby zachować bibliotekę. Dystrybucja SnapOtter i jej dysk zostają, a ponowna instalacja SnapOtter znów je wykorzysta.
- Zaznacz je, aby usunąć wszystko, łącznie z dystrybucją SnapOtter i jej dyskiem. Twoje pozostałe dystrybucje nie są ruszane.
