---
description: "Edytuj PDF w przeglądarce. Zmieniaj tekst, dodawaj treści, adnotuj, wypełniaj i twórz formularze, podpisuj, redaguj, zmieniaj kolejność stron i porównuj wersje, a wszystko jest przetwarzane na Twoim własnym serwerze."
i18n_source_hash: 3c9db1d2b295
i18n_provenance: machine
i18n_output_hash: 17d238d684ff
i18n_hash_version: 2
---

# PDF Editor {#pdf-editor}

PDF Editor otwiera plik PDF w pełnoprawnym środowisku edycji pod adresem `/pdf-editor`. Można zmieniać tekst, który już jest na stronie, dodawać tekst i obrazy, nanosić oznaczenia w dokumencie, wypełniać lub budować formularze, podpisywać go, trwale redagować i zmieniać kolejność stron. Jak każde narzędzie SnapOtter, plik jest przetwarzany na Twoim serwerze. Przeglądarka rysuje strony i zbiera Twoje zmiany, a serwer tworzy plik PDF, który pobierasz.

Opis interfejsu HTTP znajdziesz w [sekcji PDF Editor w dokumentacji REST API](/pl/api/rest#pdf-editor).

## Otwieranie pliku PDF {#open}

Sesję edycji uruchamia każda z tych dróg:

- **Górna nawigacja**: wybierz **PDF Editor** (na telefonie na dolnym pasku), a następnie upuść plik PDF na stronie, wybierz go z urządzenia albo użyj **Open from library**, gdy biblioteka plików jest włączona.
- **Tools**: otwórz narzędzie **PDF Editor** i wybierz **Open PDF editor**.
- **Files**: zaznacz plik PDF w bibliotece i wybierz **Open in PDF Editor**. Dzięki temu **Save to library** doda nową wersję tego pliku zamiast osobnej kopii, a wcześniejsza wersja pozostanie w jego historii.
- **Wynik narzędzia**: gdy narzędzie PDF zakończy pracę z pojedynczym plikiem PDF (łączenie, kompresja, OCR itd.), wybierz **Edit in PDF Editor**, aby kontynuować na jego wyniku. Jeśli edytor ma już niezapisane zmiany, zapyta przed ich zastąpieniem.

PDF chroniony hasłem prosi o hasło i ponawia pytanie, jeśli wpiszesz je błędnie. Edytor przesyła plik raz i na czas sesji trzyma na serwerze kopię roboczą, więc duży plik PDF nie jest wysyłany ponownie przy każdym zapisie.

## Podgląd i nawigacja {#view}

- Strony przewijają się w sposób ciągły i są renderowane dopiero po wejściu w widok, dzięki czemu długie dokumenty pozostają lekkie.
- Powiększaj paskiem narzędzi, gestem szczypnięcia na ekranie dotykowym albo klawiaturą. Dopasowanie do szerokości, dopasowanie do strony i rozmiar rzeczywisty są w menu powiększenia. **Rotate view** obraca wyświetlanie bez zmiany pliku.
- Pasek stanu pokazuje numer strony i powiększenie. Wpisz w nim numer, aby przejść do strony.
- Zaznaczaj i kopiuj tekst bezpośrednio ze strony. **Search** (Ctrl/Cmd+F) wyświetla listę wszystkich trafień z opcjami wielkości liter i całych słów oraz podświetla je na stronie.
- Panel boczny ma karty **Pages** (miniatury), **Bookmarks**, **Search**, **Comments**, **Attachments**, **Layers**, **Signatures** i **Redactions**. Layers przełącza warstwy opcjonalne (tylko podgląd).
- **Print** w menu zapisu drukuje bieżący stan wyrenderowany przez serwer, wraz z edycjami.

## Edycja istniejącego tekstu {#edit-text}

Wybierz **Edit text** i kliknij wiersz tekstu. Wpisz nowy tekst, a następnie naciśnij Enter, aby zastosować, lub Esc, aby anulować. Panel właściwości zmienia czcionkę, rozmiar, kolor, pogrubienie i kursywę edytowanego fragmentu.

Edycja działa fragment po fragmencie, czyli dla jednego ciągu tekstu w jednej czcionce i jednym rozmiarze. Nie przepływa akapitów: jeśli nowy tekst jest dłuższy od oryginału, wychodzi poza jego miejsce, a edytor ostrzega, że nachodzi na to, co następuje dalej. Przy dłuższych przeróbkach usuń fragment i dodaj pole tekstowe.

Przy zapisie serwer usuwa oryginalne glify i zapisuje nowy tekst:

- Używa ponownie czcionki osadzonej w samym pliku PDF, gdy ma ona wszystkie wpisane znaki.
- W przeciwnym razie wybiera najbliższą czcionkę z dołączonego zestawu Noto (bezszeryfowa, szeryfowa, o stałej szerokości) i pokazuje przy fragmencie notatkę **font fallback**.
- Fragmenty z warstwy tekstowej OCR dodatkowo zamalowują zeskanowane słowa pod spodem.

**Find and replace** (Ctrl/Cmd+H lub Cmd+Option+F na Macu) wykonuje tę samą zmianę w całym dokumencie. Dopasowanie, które przechodzi przez tekst o różnych stylach, jest pomijane, a notatki zapisu podają ich liczbę.

## Dodawanie treści {#add-content}

| Narzędzie | Co dodaje |
|---|---|
| **Add text** | Pole tekstowe z czcionką, rozmiarem, kolorem, pogrubieniem, kursywą, podkreśleniem, wyrównaniem, interlinią, tłem, obramowaniem, obrotem i przezroczystością. Tekst pisany od prawej do lewej oraz CJK jest kształtowany poprawnie. |
| **Add image** | PNG, JPEG, WebP lub SVG (rasteryzowany). Przesuwanie, zmiana rozmiaru, obrót, kadrowanie i ustawianie przezroczystości. |
| **Whiteout** | Wypełnione pole nad treścią. Ukrywa to, co jest pod nim na stronie, ale **nie** usuwa tego. Do wszystkiego, co wrażliwe, używaj [redakcji](#redact). |
| **Link** | Klikalny obszar prowadzący pod adres internetowy (`http`, `https`, `mailto`) lub na inną stronę. Istniejące linki można edytować lub usuwać. |
| **Crop pages** | Ustawia pole kadrowania dla jednej strony, wszystkich stron lub zakresu. Nic nie jest usuwane: treść poza kadrem zostaje w pliku. |

Pola tekstowe można zapisać jako treść strony albo jako adnotację FreeText, która pozostaje edytowalna w innych czytnikach PDF.

## Adnotacje i komentarze {#annotate}

Każde oznaczenie jest natywną adnotacją PDF, więc widzą je także inne czytniki.

- **Highlight, underline, strikethrough, squiggly**: zaznacz tekst, a potem wybierz narzędzie (albo najpierw narzędzie, a potem zaznaczenie).
- **Sticky note**, **freehand** (ustawienia pisaka i zakreślacza, gumka do pociągnięć), **shapes** (prostokąt, elipsa, linia, strzałka, łamana, wielokąt, chmurka) oraz **stamps** (gotowe, np. Approved, Draft i Confidential, własny tekst lub obraz).
- **Measure**: ustaw skalę na podstawie znanej odległości, a następnie mierz odległość, obwód i pole. Wynik jest zapisywany jako adnotacja pomiaru z etykietą.
- **Comments panel**: wyświetla każdą adnotację z autorem, datą, statusem i odpowiedziami oraz przechodzi do niej. Odpowiedzi i zmiany statusu (accepted, rejected, completed, cancelled) są zapisywane w pliku.
- Adnotacje, które już są w pliku PDF, można zaznaczać. Przesuwaj je, zmieniaj rozmiar, styl, edytuj lub usuwaj tak jak nowe.

## Wypełnianie i tworzenie formularzy {#forms}

Plik PDF z polami formularza pokazuje baner i podświetla pola. Kliknij pole, aby je wypełnić: tekst (jednowierszowy, wielowierszowy, comb), pola wyboru, przyciski opcji, listy rozwijane i listy wyboru. Wartości są zapisywane według nazwy pola, z rzeczywistymi wartościami eksportu pliku.

Narzędzie **Form** tworzy, edytuje i usuwa pola: tekstowe, pole wyboru, grupę przycisków opcji, listę rozwijaną, listę wyboru, miejsce na podpis i przycisk. Każde ma nazwę, podpowiedź, flagi wymagane i tylko do odczytu, wartość domyślną, opcje (wyświetlana etykieta i zapisywana wartość) oraz ustawienia czcionki. Usunięcie jednego przycisku z grupy opcji usuwa tylko ten przycisk. Nowe pole, które używa istniejącej nazwy, dzieli jej wartość, a edytor Cię o tym ostrzega.

Skrypty pól i obliczenia nie są uruchamiane (zobacz [ograniczenia](#limits)).

## Podpisywanie {#sign}

Są dwa rodzaje podpisu i to dwie różne rzeczy.

**Podpis wizualny.** Narysuj, wpisz lub wgraj podpis, parafkę albo dzisiejszą datę, a następnie kliknij stronę, aby go umieścić. To obraz na stronie, a nie podpis kryptograficzny. Zapisane podpisy zostają tylko w tej przeglądarce. Kliknięcie pustego pola podpisu otwiera dla niego panel podpisu.

**Podpis certyfikatem.** Wybierz **Sign with a certificate**, wgraj plik `.p12` lub `.pfx` (do 100 KB) wraz z jego hasłem, a następnie wskaż miejsce: istniejące puste pole podpisu, nowe pole, które narysujesz, lub podpis niewidoczny. Powód, lokalizacja i kontakt są opcjonalne. Podpis jest dodawany jako ostatni krok zapisu, więc wszystko inne w dokumencie jest wcześniej ostateczne. Certyfikat i jego hasło są użyte do tego jednego zapisu i nigdy nie są przechowywane, a do wersji roboczej do odzyskiwania nie trafiają nigdy.

Panel **Signatures** wymienia podpisy, które już są w pliku PDF: podpisującego, czas podpisania, czy treść jest nienaruszona, czy cokolwiek zmieniono po podpisaniu i czy podpis obejmuje cały dokument. Czyta dane z samego pliku. Nie sprawdza, czy certyfikat prowadzi do zaufanego urzędu, i nigdy nie wykonuje żądań sieciowych (bez sprawdzania unieważnień i znaczników czasu).

Zapisanie pliku PDF, który już ma podpis cyfrowy, przepisuje plik, co unieważnia ten podpis. Edytor najpierw prosi o potwierdzenie.

## Redakcja {#redact}

Redakcja trwale usuwa treść przy zapisie. Zaznacz, co usunąć, przejrzyj listę w panelu **Redactions**, a potem zapisz. Gdy oznaczenia istnieją, edytor prosi o potwierdzenie.

Oznaczać można przez:

- **Narysowanie obszaru.** Usuwane jest wszystko, czego dotyka ramka.
- **Zaznaczenie tekstu.** Usuwane są tylko zaznaczone znaki, więc sąsiednie wiersze przy ciasnej interlinii zostają.
- **Redact all matches** w wyszukiwaniu. Serwer przeszukuje plik ponownie przy zapisie i może znaleźć kilka trafień więcej lub mniej, niż pokazywał licznik edytora.

Co usuwa redakcja:

- Tekst, piksele obrazów i grafikę wektorową pod każdym oznaczeniem. Pole jest wypełniane wybranym kolorem, opcjonalnie z tekstem nakładki.
- Adnotacje, pola formularzy i linki, które dotykają oznaczenia.
- W redakcjach wyszukiwania każde wystąpienie terminu w komentarzach, adresach linków, wartościach formularzy, zakładkach, załącznikach oraz we właściwościach dokumentu i metadanych XMP.

Czego nie robi:

- Nie czyści metadanych, których nie wymieniono w wyszukiwaniu. Włącz **Also remove document metadata**, aby wyczyścić tytuł, autora, temat i słowa kluczowe zapisanego pliku.
- Nie zmienia oryginału na Twoim urządzeniu ani w bibliotece. Zapisz kopię, a oryginał zachowaj w bezpiecznym miejscu.
- Edycja tekstu wewnątrz zredagowanego obszaru jest odrzucana, a notatki zapisu o tym informują.

[Whiteout](#add-content) stosuj wyłącznie do kosmetycznego zasłaniania. Tekst pod polem whiteout nadal jest w pliku.

## Strony {#pages}

Panel **Pages** działa na miniaturach: przeciągnij, aby zmienić kolejność, zaznacz kilka (kliknięcie, Shift lub Ctrl/Cmd, długie przytrzymanie na ekranie dotykowym), obróć, usuń, zduplikuj, wstaw pustą stronę (ten sam rozmiar, A4, Letter lub własny), wstaw strony z innego pliku PDF lub obrazu, zastąp stronę albo wyodrębnij zaznaczenie do nowego pliku PDF. Usunięcie strony usuwa też jej edycje w tym samym kroku cofania.

## Ustawienia dokumentu {#document}

- **Bookmarks**: dodawanie z bieżącej strony, zmiana nazwy, przeciąganie w celu zmiany kolejności i zagnieżdżania, usuwanie.
- **Page labels** (cyfry rzymskie, prefiksy itd.) oraz **metadata** (tytuł, autor, temat, słowa kluczowe).
- **Attachments**: podgląd i pobieranie osadzonych plików, dodawanie plików, usuwanie ich.

## Nagłówek, stopka, numery Batesa i znak wodny {#page-marks}

Każda z tych funkcji ma okno dialogowe z podglądem na żywo i zakresem stron.

- **Header and footer** z tekstem po lewej, na środku i po prawej. Znaczniki `{page}`, `{pages}`, `{date}` i `{title}` wstawiają numer strony, liczbę stron, datę zapisu i tytuł dokumentu. Opcjonalnie można pominąć pierwszą stronę.
- **Bates numbering** z prefiksem, sufiksem, numerem początkowym, liczbą cyfr i jedną z sześciu pozycji w rogu lub przy krawędzi.
- **Watermark** z tekstu lub obrazu: przezroczystość, obrót, wyśrodkowanie lub kafelkowanie, nad treścią strony lub pod nią.

Są one rysowane w zapisanym pliku jako treść strony. To nie są adnotacje, które można usunąć.

## Zapis i eksport {#export}

**Save** pobiera edytowany plik PDF. Menu obok ma **Save to library**, **Download** i **Print**. Zapis do biblioteki z pliku otwartego z Files dodaje nową wersję tego pliku.

Opcje eksportu, stosowane podczas zapisu:

- **Flatten** adnotacji i pól formularza do treści strony.
- **Remove metadata**.
- **Linearize** dla szybkiego przeglądania w sieci.
- **Password protect**: hasło do otwarcia, hasło właściciela i uprawnienia (drukowanie, kopiowanie, modyfikowanie, adnotowanie, wypełnianie formularzy).
- Dla PDF/A użyj na wyniku narzędzia [PDF/A Converter](/pl/tools/pdf/pdfa-convert).

Notatki z ostatniego zapisu (zastąpienie czcionki, pominięte dopasowanie, podpis, który przestał być ważny) są wymienione pod licznikiem ostrzeżeń na pasku stanu.

## Skanowane pliki PDF: uczynienie ich edytowalnymi {#ocr}

Gdy plik PDF jest skanem, edytor oferuje **Make editable**. Wybierz język OCR, a edytor rozpozna tekst i wczyta wynik ponownie jako nowy dokument bazowy. To zeruje historię cofania, a edytor ostrzega przed rozpoczęciem. Potem rozpoznane słowa można edytować jak każdy inny tekst. OCR wymaga silnika OCR na Twoim serwerze, tego samego, którego używa narzędzie [OCR PDF](/pl/tools/pdf/ocr-pdf).

## Porównywanie {#compare}

Wybierz **Compare with another PDF** na górnym pasku, a potem wskaż drugi plik PDF z urządzenia. Zostaje w przeglądarce i nigdy nie jest wysyłany, a plik chroniony hasłem prosi o hasło. Otwarty dokument jest porównywany w stanie, w jakim został otwarty, bez Twoich niezapisanych zmian. Oba dokumenty przewijają się i powiększają razem obok siebie, strona po stronie. **Differences** nakłada na stronę czerwoną różnicę pikseli, a lista **Changes** pokazuje zmiany tekstu na poziomie słów i przechodzi do każdej z nich. Gdy liczba stron się różni, strony bez odpowiednika liczą się jako zmienione.

## Wersje robocze i odzyskiwanie {#drafts}

Twoja praca jest zapisywana w IndexedDB przeglądarki mniej więcej półtorej sekundy po każdej zmianie: oryginalny plik, edycje i dodane obrazy. Jeśli karta się zamknie, przeglądarka ulegnie awarii lub sesja na serwerze wygaśnie, strona startowa PDF Editor zaproponuje przywrócenie, a edytor samodzielnie uruchomi sesję od nowa z zapisanego oryginału.

- Wersje robocze są tylko w tej przeglądarce, po jednej na plik, a strona startowa wymienia pięć najnowszych.
- Dokument, w którym oryginał wraz z dodanymi plikami przekracza 150 MB, nie dostaje wersji roboczej.
- Certyfikaty i ich hasła nigdy nie są zapisywane w wersji roboczej.
- Zamknięcie bez zapisu usuwa wersję roboczą.
- Sesje na serwerze są usuwane po zamknięciu karty i wygasają po [`PDF_EDITOR_SESSION_TTL_HOURS`](/pl/guide/configuration#processing-limits) bezczynności.

Cofanie i ponawianie obejmują każdą czynność, a historia przetrwa zapisy.

## Urządzenia mobilne {#mobile}

Na telefonie te same funkcje kryją się za dolnym paskiem, który otwiera arkusze z narzędziami, stronami, panelami i właściwościami. Szczypnij, aby powiększyć, i przeciągnij dwoma palcami, aby przesunąć widok. Jeden palec rysuje, gdy aktywne jest narzędzie rysowania, a w przeciwnym razie przewija. Zaznaczanie dotykiem ma większe uchwyty, a długie przytrzymanie obiektu otwiera jego menu (kopiuj, duplikuj, usuń, komentuj, kolejność).

## Skróty klawiszowe {#shortcuts}

Ctrl to Cmd na Macu. Skróty są ignorowane podczas pisania w polu lub gdy otwarte jest okno dialogowe.

| Skrót | Działanie |
|---|---|
| Ctrl+Z | Cofnij |
| Ctrl+Shift+Z lub Ctrl+Y | Ponów |
| Ctrl+F | Szukaj w dokumencie |
| Ctrl+H (Cmd+Option+F na Macu) | Znajdź i zamień |
| Page Down, Page Up | Następna, poprzednia strona |
| Home, End | Pierwsza, ostatnia strona |
| `+` lub `=`, `-` | Powiększ, pomniejsz |
| `0` | Dopasuj do strony |
| Ctrl+Alt+1 | Rozmiar rzeczywisty |
| Ctrl+Alt+2 | Dopasuj do szerokości |
| Tab, Shift+Tab | Zaznacz następny, poprzedni obiekt na stronie (narzędzie Select) |
| Enter | Edytuj zaznaczony obiekt, na przykład pole tekstowe |
| Klawisze strzałek | Przesuń zaznaczenie o 1 punkt (o 10 z Shift) |
| Delete lub Backspace | Usuń zaznaczenie |
| Ctrl+C, Ctrl+X, Ctrl+V | Kopiuj, wytnij, wklej. Wklejenie obrazu ze schowka systemowego dodaje go jako obraz |
| Ctrl+D | Duplikuj zaznaczenie |
| Ctrl+A | Zaznacz wszystkie obiekty na stronie (narzędzie Select) |
| Esc | Wyczyść zaznaczenie, zamknij menu lub anuluj rysowanie |
| Enter (podczas rysowania kształtu lub pomiaru) | Zakończ figurę |
| Backspace (podczas rysowania) | Usuń ostatni punkt |
| Enter, Delete, Esc (narzędzie Form) | Edytuj, usuń lub odznacz wybrane pole |
| Shift podczas przeciągania | Zachowaj proporcje lub przyciągnij obrót do 15 stopni |
| Ctrl podczas przeciągania | Wyłącz przyciąganie |
| Alt podczas przeciągania (narzędzie Select) | Wymuś ramkę zaznaczenia zamiast zaznaczania tekstu |

## Ograniczenia i to, co nie jest obsługiwane {#limits}

- **Edycja tekstu odbywa się na poziomie fragmentów.** Nie ma przepływu akapitów. Długie zmiany oznaczają nowe pole tekstowe.
- **JavaScript w formularzach nie działa.** Pola obliczeniowe, walidacja i akcje zostają w pliku, ale nie są wykonywane. Wpisane wartości są zapisywane bez zmian.
- **Formularzy XFA nie można wypełniać.** Edytor pokazuje pola AcroForm dokumentu, jeśli je ma, i informuje, gdy jest tylko XFA.
- **Zaufanie do podpisu nie jest weryfikowane.** Panel Signatures zgłasza tylko integralność i modyfikacje, bez sprawdzania łańcucha certyfikatów, unieważnień i znaczników czasu, i bez dostępu do sieci.
- **Niektóre funkcje dokumentu nie przetrwają zapisu.** JavaScript na poziomie dokumentu, `/OpenAction`, portfolia PDF i daty załączników są pomijane. Nazwane miejsca docelowe są zapisywane jako jawne miejsca docelowe stron. Zakładki, etykiety stron, metadane, XMP, treść opcjonalna, preferencje przeglądarki i osadzone pliki są zachowywane.
- **Tagowane pliki PDF.** Znaczniki struktury mogą nie pasować już do edytowanych stron, a notatki zapisu o tym informują. Poprawianie dostępności jest poza zakresem.
- **Wstawiany tekst używa dołączonych czcionek.** Tekst, który dodajesz lub przepisujesz, może używać tylko oryginalnej osadzonej czcionki (dla istniejących fragmentów) albo czcionek, które ma serwer: Noto Sans, Serif, Mono i Sans CJK, a także arabskiej, hebrajskiej, dewanagari, bengalskiej i tajskiej oraz standardowych Helvetica, Times i Courier. Czcionka, która nie jest zainstalowana, zostaje zastąpiona najbliższą, z komunikatem.
- **Limity** stron, obiektów, rozmiaru dodanych plików i otwartych sesji ustawia administrator. Domyślnie strony są ograniczone do 2000.
- Współpraca w czasie rzeczywistym nie jest obsługiwana.

## Uwagi do samodzielnego hostowania {#self-hosting}

- **Czcionki.** Obraz zawiera zestaw czcionek Noto używany przez edytor, zainstalowany w `/usr/share/fonts`. Jeśli budujesz własny obraz, zainstaluj Noto Sans, Noto Serif, Noto Sans Mono, rodziny CJK i czcionki pism wymienione wyżej albo wskaż w `PDF_EDITOR_FONT_DIRS` katalogi, w których się znajdują. Brakujące czcionki są zastępowane standardowymi z ostrzeżeniem i nie powodują niepowodzenia zapisu.
- **Podpisywanie.** Podpisywanie certyfikatem i walidacja podpisów działają w środowisku Python serwera, które jest dołączone do obrazu.
- **OCR.** Make editable używa tego samego silnika OCR co narzędzia OCR.
- **Limity i sesje.** Zmienne `PDF_EDITOR_*` w [Konfiguracji](/pl/guide/configuration#processing-limits) ustawiają limity stron, obiektów, dodanych plików i dokumentu edycji, liczbę sesji, które jeden użytkownik może mieć otwarte, czas trwania bezczynnej sesji oraz miejsca wyszukiwania czcionek.
- **Uprawnienia.** Edytor podlega tym samym regułom dostępu do narzędzi co pozostałe narzędzia PDF, więc rola bez dostępu do narzędzia PDF Editor nie może otwierać ani zapisywać.
- **Przechowywanie.** Sesje i ich dodane pliki znajdują się w skonfigurowanej pamięci obiektowej i po wygaśnięciu są usuwane przez cykliczne czyszczenie.
