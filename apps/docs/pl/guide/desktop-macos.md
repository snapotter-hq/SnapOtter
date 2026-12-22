---
i18n_source_hash: 62bbbc7af468
i18n_provenance: human
i18n_output_hash: 4d9d9bbd82ca
i18n_hash_version: 2
---
# SnapOtter dla Maca {#snapotter-for-mac}

Aplikacja desktopowa SnapOtter uruchamia na Twoim Macu te same narzędzia co obraz Dockera, bez Dockera. Działa wewnątrz małej maszyny wirtualnej z Linuksem, którą zapewnia framework Virtualization firmy Apple, i tylko okno SnapOtter może się z nią komunikować. Jest zbudowana dla Apple silicon (M1 lub nowszy) i wymaga macOS 14 lub nowszego. Przetestowano ją na macOS 26. Maców z procesorem Intel nie obsługuje.

## Instalacja {#install}

1. Pobierz obraz dysku ze [strony pobierania](https://snapotter.com/download) (bezpośredni link: `https://dl.snapotter.com/latest/SnapOtter.dmg`), otwórz go i przeciągnij SnapOtter do Programów.
2. Otwórz SnapOtter. Przy pierwszym uruchomieniu pobiera środowisko uruchomieniowe (około 0,9 GB), sprawdza jego podpis i sumę kontrolną, po czym rozpakowuje je do około 5,1 GB. Na naszych testowych Macach samo rozpakowanie po pobraniu zajęło 24 sekundy na M2 Max i 39 sekund na MacBooku Air z M4. Przygotuj około 11 GB wolnego miejsca na dysku.

Aplikacja sprawdza dostępność nowych wersji. Możesz to wyłączyć w menu SnapOtter (zobacz [Aktualizacje](#updates)).

Na ekranie konfiguracji jest pole wyboru **Share anonymous usage and crash reports**. Nie wysyła ono nazw plików, ich zawartości ani danych osobowych, a później możesz je zmienić w ustawieniach.

### Gatekeeper {#gatekeeper}

Aplikacja jest podpisana tożsamością Apple Developer ID i notaryzowana przez Apple, więc otwiera się jak każda inna aplikacja na Maca. Tożsamość podpisu to „Developer ID Application: CHOCOLATE WAFERS GENERAL TRADING PTE. LTD. (6RJ37RU586)". Aby to sprawdzić, uruchom `codesign -dv --verbose=2 /Applications/SnapOtter.app` i przeczytaj wiersze `Authority` oraz `TeamIdentifier`. macOS może raz poprosić o potwierdzenie, że chcesz otworzyć aplikację pobraną z internetu. Jeśli napisze, że nie może zweryfikować aplikacji, pobrany plik jest prawdopodobnie uszkodzony lub zmieniony. Usuń go, pobierz ponownie i [zweryfikuj go](#verify).

### Weryfikacja pobranego pliku {#verify}

Każde wydanie ma plik `SHA256SUMS` obok instalatorów. Użyj linku z numerem wersji ze strony pobierania, żeby nazwa pliku zgadzała się z plikiem sum kontrolnych:

```bash
shasum -a 256 SnapOtter-<version>.dmg
```

Porównaj wynik z wierszem dla tego pliku w `SHA256SUMS`. Plik sum kontrolnych jest też podpisany za pomocą [minisign](https://jedisct1.github.io/minisign/) (`SHA256SUMS.minisig`); klucz publiczny to druga linia wartości `current` zdekodowanej z base64 w [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) w repozytorium. Notaryzacja to kontrola samej firmy Apple, więc sam obraz dysku nie ma podpisu minisign.

## Uruchamianie i zamykanie {#startup-and-shutdown}

Po konfiguracji SnapOtter jest gotowy po około 6 do 7 sekundach od zimnego startu na M2 Max (11 sekund na M4 Air) i po około 5 do 6 sekundach (8 sekund na Air), gdy niedawno działał. Zamknięcie przez Cmd+Q czysto zatrzymuje wszystko w około 3 sekundy. Wyłączenie lub ponowne uruchomienie Maca robi to samo.

Jeśli zasilanie nagle zniknie albo wymusisz restart, możesz stracić zmiany z ostatnich kilku sekund. Pliki, które skończyłeś jakiś czas temu, są bezpieczne.

## Otwieranie plików {#open-files}

SnapOtter pojawia się w menu **Open With** Findera dla typów plików obsługiwanych przez jego narzędzia. Otwarcie obsługiwanego pliku w ten sposób, za pomocą `open -a SnapOtter.app <file>`, lub przeciągnięcie go na ikonę SnapOtter w Docku przenosi okno na wierzch i wczytuje plik do pasującego narzędzia. Przeciągnięcie pliku na okno SnapOtter używa zamiast tego obszaru upuszczania narzędzia.

## Pamięć i narzędzia AI {#memory-and-ai}

SnapOtter daje swojej maszynie wirtualnej połowę pamięci Twojego Maca, co najmniej 4,5 GB i co najwyżej 8 GB:

| Twój Mac | Maszyna wirtualna SnapOtter |
|---|---|
| 8 GB | 4,5 GB |
| 16 GB lub więcej | 8 GB |

Pamięć, której maszyna wirtualna użyła, zostaje przy niej, dopóki nie zamkniesz SnapOtter. Na Macu z 8 GB zamykaj SnapOtter, gdy z niego skończysz.

Narzędzia AI działają na procesorze Twojego Maca. Apple nie daje maszynom wirtualnym dostępu do GPU, więc narzędzia działają, ale wolniej niż na karcie graficznej. Rozpoznawanie tekstu (OCR) w najlepszej jakości działa przy rozmiarze 4,5 GB, więc działa na każdym obsługiwanym Macu.

## Miejsce na dysku {#disk-space}

Twoje pliki i modele AI znajdują się w jednym obrazie dysku, `~/Library/Application Support/SnapOtter/vm/data.img`. Finder pokazuje go jako 256 GB, ale zajmuje tylko tyle miejsca, ile SnapOtter zapisał. Użyj Uzyskaj informacje i spójrz na „na dysku". Po pierwszym uruchomieniu to około 430 MiB, a instalacja modeli OCR zwiększa to do około 860 MiB. Usunięcie plików w SnapOtter zwraca miejsce Twojemu Macowi. Ustawienia powłoki SnapOtter, takie jak zapisane porty i sprawdzanie aktualizacji, znajdują się w `~/Library/Application Support/SnapOtter/shell.json`, a zapisane dane przeglądarki (podpisy, szablony, autozapis edytora) w `~/Library/WebKit/com.snapotter.desktop`.

SnapOtter sprawdza wolne miejsce na Macu, a nie w obrazie dysku, bo to ta liczba się kończy. Poniżej 5 GB wolnego miejsca pokazuje ostrzeżenie. Poniżej 2 GB zatrzymuje maszynę wirtualną, zanim zapisy zaczną się nie udawać, i uruchamia ją ponownie, gdy zwolnisz miejsce i wybierzesz **Try again**.

## Kopie zapasowe {#backups}

SnapOtter wyłącza swój folder `vm/` z Time Machine, więc zapisana biblioteka nie trafia do kopii zapasowej. Pobierz wszystko, co chcesz zachować, albo skopiuj to w inny sposób.

## Sieć {#network}

Maszyna wirtualna ma dostęp do internetu, którego potrzebuje do pobierania modeli AI. Nic spoza Twojego Maca nie może połączyć się z SnapOtter.

## Aktualizacje {#updates}

SnapOtter sprawdza `dl.snapotter.com` pod kątem nowej wersji minutę po uruchomieniu, a potem raz dziennie. Zapytanie nie niesie żadnego identyfikatora i jest niezależne od analityki: wyłączysz je opcją **Check for Updates Automatically** w menu SnapOtter, a **Check for Updates…** możesz wybrać w dowolnej chwili. Gdy pojawi się nowa wersja, SnapOtter pyta o zgodę, zanim cokolwiek pobierze. Sprawdza podpis pobranego pliku, podmienia aplikację i uruchamia się ponownie. Jeśli coś jeszcze działa, na przykład zadanie lub wysyłanie pliku, przed restartem pyta jeszcze raz.

## Gdzie co się znajduje {#where-things-live}

| Co | Gdzie |
|---|---|
| Aplikacja | `/Applications/SnapOtter.app` |
| Środowisko uruchomieniowe, Twoje pliki, ustawienia | `~/Library/Application Support/SnapOtter/` (obraz dysku jest w jego folderze `vm/`) |
| Logi | `~/Library/Application Support/SnapOtter/logs/` |

## Rozwiązywanie problemów {#troubleshooting}

- **"SnapOtter can't be opened"** przy pierwszym uruchomieniu: zobacz [Gatekeeper](#gatekeeper).
- **"Port 1349 is in use"**: zamknij program, który go zajmuje, i kliknij **Try again**, albo kliknij **Use a different port**. Nowy port resetuje preferencje przechowywane przez okno, takie jak motyw, język, zapisane podpisy i autozapis edytora.
- **Cokolwiek innego**: na karcie błędu są **Copy diagnostics**, które pomija Twoją nazwę użytkownika i folder domowy, oraz **Repair runtime**, które pobiera środowisko uruchomieniowe od nowa i zachowuje Twoje pliki.

## Odinstalowanie {#uninstall}

1. Zamknij SnapOtter.
2. Przeciągnij SnapOtter z Programów do Kosza.
3. Aby usunąć także swoje dane, wybierz **Usuń dane SnapOtter…** w menu SnapOtter przed przeciągnięciem aplikacji do Kosza lub usuń `~/Library/Application Support/SnapOtter`, `~/Library/WebKit/com.snapotter.desktop`, `~/Library/Caches/com.snapotter.desktop` i `~/Library/Preferences/com.snapotter.desktop.plist` po zamknięciu. Samo przeciągnięcie aplikacji do Kosza zostawia je na miejscu.
