---
title: "Kody błędów"
description: "Kształt treści błędu, stabilne kody i co zrobić w przypadku każdego z nich."
i18n_source_hash: e2f577a43708
i18n_provenance: machine
i18n_output_hash: a2511cb10566
i18n_hash_version: 2
---

# Kody błędów {#error-codes}

Każda odpowiedź JSON z błędem ma ten sam kształt:

```json
{
  "error": "Job not found",
  "code": "NOT_FOUND",
  "requestId": "req-42"
}
```

| Pole | Zawsze obecne | Znaczenie |
|-------|----------------|---------|
| `error` | Tak | Komunikat czytelny dla człowieka. Można go bezpiecznie pokazywać użytkownikom. Nie należy go parsować. |
| `code` | Tak | Stabilny kod czytelny dla maszyn. To po nim należy rozgałęziać logikę. |
| `requestId` | Tak | Identyfikator tego żądania nadany przez serwer. Należy go podać przy zgłaszaniu problemu; odpowiada wpisowi w logu serwera. |
| `details` | Czasami | Dodatkowy kontekst dla niektórych błędów 4xx, na przykład komunikat walidacji. |

Komunikaty mogą się zmieniać między wydaniami. Kody nie, dlatego logikę klienta należy opierać na `code`.

## Kody wynikające ze statusu HTTP {#status-codes}

Gdy trasa nie ustawia własnego kodu, serwer wyprowadza go ze statusu:

| Status HTTP | `code` |
|-------------|--------|
| 400 | `BAD_REQUEST` |
| 401 | `AUTH_REQUIRED` |
| 403 | `FORBIDDEN` |
| 404 | `NOT_FOUND` |
| 409 | `CONFLICT` |
| 413 | `PAYLOAD_TOO_LARGE` |
| 415 | `UNSUPPORTED_MEDIA_TYPE` |
| 422 | `UNPROCESSABLE_ENTITY` |
| 429 | `RATE_LIMITED` |
| 500 | `INTERNAL_ERROR` |
| 501 | `NOT_IMPLEMENTED` |
| 503 | `SERVICE_UNAVAILABLE` |
| 507 | `INSUFFICIENT_STORAGE` |

Każdy inny status 4xx przechodzi na `BAD_REQUEST`, a każdy inny status 5xx na `INTERNAL_ERROR`.

Trasa może ustawić bardziej szczegółowy kod i wtedy odpowiedź zawiera właśnie ten kod. Na przykład narzędzie, którego nie można uruchomić z powodu braku pakietu AI, zwraca kod specyficzny dla funkcji. Te kody opisano przy funkcji, która je zgłasza.

## Uwierzytelnianie i dostęp {#auth-codes}

| `code` | Status | Co zrobić |
|--------|--------|------------|
| `AUTH_REQUIRED` | 401 | Wysłać `Authorization: Bearer <token>` z tokenem sesji lub kluczem API (`si_...`). |
| `FORBIDDEN` | 403 | Poświadczenie jest prawidłowe, ale brakuje mu uprawnienia. Należy poprosić administratora o to uprawnienie. |
| `MUST_CHANGE_PASSWORD` | 403 | Konto musi zmienić hasło, zanim będzie mogło wywoływać inne endpointy. Należy wywołać `POST /api/auth/change-password` z tokenem sesji, a następnie spróbować ponownie. |
| `USER_DISABLED` | 403 | Konto jest wyłączone. Administrator musi je ponownie włączyć. |
| `LOGIN_THROTTLED` | 429 | Zbyt wiele nieudanych prób logowania. Przed kolejną próbą należy poczekać. |
| `VALIDATION_ERROR` | 400 | Treść lub parametry żądania nie przeszły walidacji. `details` wskazuje problem. |

Konto administratora tworzone przy pierwszym uruchomieniu to `admin` z hasłem `admin`, chyba że zmieniono je przez `DEFAULT_USERNAME` lub `DEFAULT_PASSWORD`. Jeśli nie ustawiono `SKIP_MUST_CHANGE_PASSWORD`, to konto otrzymuje `MUST_CHANGE_PASSWORD` przy każdym wywołaniu, dopóki hasło nie zostanie zmienione.

## Zadania {#job-codes}

Zadanie, które się nie powiodło, zgłasza przyczynę w samym zadaniu, a nie w błędzie HTTP. Należy odczytać `error.code` i `error.message` z `GET /api/v1/jobs/{jobId}`. Zobacz [Śledzenie postępu](/pl/api/rest#progress-tracking).

Nieudane zadanie zachowuje `error.code` i `error.httpStatus`, gdy błąd powstał w workerze: błąd danych wejściowych narzędzia (400), zniknięte dane wejściowe (`INPUT_MISSING`, 410), przekroczenie limitu czasu przetwarzania (`PROCESSING_TIMEOUT`, 422), odrzucona zapisana nazwa pliku (`INVALID_STORED_NAME`, 400) lub awaria serwera (5xx). Trasa oczekująca na zadanie również odpowiada tym statusem i kodem. Pozostałe błędy zawierają wyłącznie komunikat, a trasa odpowiada `422 Processing failed`.

::: info Uwaga o aktualizacji
Przed tą zmianą worker, który kończył się błędem 4xx, zachowywał tylko komunikat, więc `INPUT_MISSING`, `PROCESSING_TIMEOUT` i `INVALID_STORED_NAME` wracały jako `422 Processing failed` bez `code`. Rozgałęziaj po `code`, a nie po statusie: określony status jest teraz przekazywany razem z kodem.
:::

| `code` | Znaczenie | Co zrobić |
|--------|---------|------------|
| `CANCELED` | Zadanie zostało anulowane przez użytkownika. To nie jest status HTTP. Zdarzenia postępu zawierają `phase: failed` z tym kodem. | Traktować to jako anulowanie przez użytkownika. Nie ponawiać automatycznie. |
| `INPUT_MISSING` | Dane wejściowe zostały usunięte przed uruchomieniem zadania. | Wgrać plik ponownie. |
| `ENGINE_UNAVAILABLE` | Wymagany silnik nie mógł się uruchomić na serwerze. | Ponowić próbę po naprawie instalacji przez administratora. |
| `JOB_STALLED` | Nie jest zwracany klientom; oznacza raport błędu serwera. Worker utracił blokadę zadania więcej razy, niż dopuszcza kolejka, zwykle z powodu restartu serwera lub braku pamięci albo mocy procesora. Zadanie kończy się niepowodzeniem z komunikatem, że zostało przerwane. | Spróbować ponownie. Jeśli problem się powtarza, przydzielić serwerowi więcej pamięci lub obniżyć `CONCURRENT_JOBS`. |

## Uwierzytelnianie i MFA {#mfa-codes}

| `code` | Status | Znaczenie | Co zrobić |
|--------|--------|---------|------------|
| `MFA_ENROLLMENT_REQUIRED` | 403 | Polityka MFA wymaga rejestracji, a ta instancja nie może zarejestrować użytkownika (brak licencji enterprise). Instancje z licencją zwracają 200 z `requiresMfaEnrollment: true` i prowadzą użytkownika przez rejestrację. | Nie ponawiać. Administrator musi zmienić politykę lub użyć offline'owego CLI odzyskiwania. |
| `MFA_POLICY_UNAVAILABLE` | 503 | Serwer nie mógł odczytać polityki MFA podczas logowania. | Ponowić logowanie po chwili. |
| `INVALID_CODE` | 401 | Kod TOTP lub kod odzyskiwania jest błędny. | Poprosić użytkownika o nowy kod i spróbować ponownie. Powtarzające się niepowodzenia kończą się `MFA_ATTEMPTS_EXHAUSTED`. |
| `MFA_ATTEMPTS_EXHAUSTED` | 401 | Zbyt wiele błędnych kodów. Wyzwanie zostaje odrzucone. | Rozpocząć logowanie od nowa, aby otrzymać nowe wyzwanie. |
| `MFA_EXPIRED` | 401 | Wyzwanie MFA lub rejestracji wygasło albo nie pasuje. | Rozpocząć logowanie od nowa. |
| `MFA_NOT_CONFIGURED` | 401 | Konto nie ma sekretu TOTP, więc nie można sprawdzić kodu. | Zarejestrować MFA przed zalogowaniem za pomocą kodu. |
| `MFA_ALREADY_ENABLED` | 409 | MFA jest już aktywne na koncie. | Nie rejestrować ponownie. |
| `NO_PHOTOS_FOUND` | 400 | Na stronie nie wykryto osobnych zdjęć. | Zmniejsz próg tła lub minimalny rozmiar zdjęcia i spróbuj ponownie. |
| `NO_PENDING_ENROLLMENT` | 400 | Potwierdzenie rejestracji nadeszło bez oczekującej rejestracji. | Najpierw wywołać endpoint rejestracji. |
| `MFA_NOT_ENABLED` | 400 | Akcja wymaga włączonego MFA, a dla tego użytkownika jest wyłączone. | Pominąć akcję lub najpierw włączyć MFA. |
| `MFA_DECRYPTION_FAILED` | 500 | Zapisanego sekretu TOTP nie można odszyfrować. | Działanie operatora. Zwykle oznacza to, że klucz szyfrowania się zmienił. Sprawdzić `DATA_ENCRYPTION_KEY` i `DATA_ENCRYPTION_KEY_PREVIOUS`. |
| `DECRYPTION_FAILED` | 500 | Zapisanej wartości (ustawienia, nagłówka uwierzytelniania webhooka lub sekretu TOTP) nie można odszyfrować. | Działanie operatora, jak wyżej. Nie ponawiać. |
| `IDLE_TIMEOUT` | 401 | Sesja wygasła po okresie bezczynności. | Zalogować się ponownie. |
| `INVALID_PASSWORD` | 401 | Obecne hasło jest błędne przy zmianie hasła. | Poprosić użytkownika o obecne hasło. |
| `PASSWORD_CHANGED` | 409 | Hasło zostało zmienione w innej sesji lub zresetowane przez administratora w trakcie tego żądania. | Zalogować się ponownie. |
| `OIDC_NO_PASSWORD` | 400 | Zażądano zmiany lub resetu hasła dla konta utworzonego przez SSO. | Skierować użytkownika do dostawcy tożsamości. |

## OIDC {#oidc-codes}

Błędy OIDC podczas logowania nie zwracają treści JSON. Trasa logowania przekierowuje na stronę logowania z ogólnym powodem, a dziennik audytu zapisuje kod. Trasa wylogowania nadal kończy lokalną sesję, gdy dostawca tożsamości jest nieosiągalny.

| `code` | Status | Znaczenie | Co zrobić |
|--------|--------|---------|------------|
| `OIDC_ISSUER_SCHEME_MISMATCH` | Brak (przekierowanie) | Adres URL wystawcy to `http`, ale `EXTERNAL_URL` ma wartość `https`, więc klient odmawia wykrywania. | Administrator: udostępnić wystawcę przez `https` lub uruchomić instancję przez `http`. |
| `OIDC_DISCOVERY_TIMEOUT` | Brak (przekierowanie) | Przekroczono limit czasu wykrywania wystawcy. | Sprawdzić, czy serwer może połączyć się z wystawcą, a następnie spróbować ponownie. |
| `OIDC_DISCOVERY_FAILED` | Brak (przekierowanie) | Wykrywanie nie powiodło się z innego powodu. | Sprawdzić adres URL wystawcy i dostęp wychodzący serwera. |
| `OIDC_END_SESSION_INVALID` | Brak (wylogowanie trwa) | `end_session_endpoint` dostawcy tożsamości nie jest prawidłowym adresem URL. Lokalna sesja jest mimo to czyszczona. | Administrator: poprawić metadane dostawcy. |
| `OIDC_END_SESSION_SCHEME` | Brak (wylogowanie trwa) | `end_session_endpoint` używa schematu, którego serwer nie dopuszcza. Lokalna sesja jest mimo to czyszczona. | Administrator: poprawić metadane dostawcy. |

## SAML {#saml-codes}

Błędy SAML nie ustawiają `code`. Nieudana asercja przekierowuje na stronę logowania z `saml_auth_failed`, a zdarzenie audytu `SAML_LOGIN_FAILED` zapisuje przyczynę.

## SCIM {#scim-codes}

Trasy SCIM odpowiadają kopertą błędu RFC 7644 (`schemas`, `detail`, `status`, a czasem `scimType`). Większość błędów nie ustawia `code`; odmowa licencji dodaje `ENTERPRISE_REQUIRED`. Rozgałęziaj według statusu HTTP i, gdy jest obecny, według `code`.

## Zespoły, role i użytkownicy {#team-role-codes}

Zduplikowane nazwy zespołów lub ról zwracają ogólny `CONFLICT`, a brakujący zespół lub rola zwraca `NOT_FOUND`.

| `code` | Status | Znaczenie | Co zrobić |
|--------|--------|---------|------------|
| `ESCALATION_DENIED` | 403 | Rola wywołującego nie pozwala na tę zmianę. Cel stoi wyżej niż uprawnienia wywołującego, rola jest wbudowana albo żądanie nadaje uprawnienia, których wywołujący nie posiada. | Nie ponawiać. Poprosić użytkownika z większymi uprawnieniami. |
| `UNKNOWN_ROLE` | 400 | Identyfikator roli nie pasuje do istniejącej roli. | Poprawić identyfikator roli. Wylistować role, aby go znaleźć. |
| `UNKNOWN_TEAM` | 400 | Identyfikator zespołu nie pasuje do istniejącego zespołu. | Poprawić identyfikator zespołu. |
| `SELF_DEMOTE` | 400 | Administrator próbował usunąć własną rolę administratora. | Poprosić innego administratora o wprowadzenie zmiany. |
| `SELF_DELETE` | 400 | Administrator próbował usunąć własne konto. | Poprosić innego administratora o usunięcie. |
| `LAST_ADMIN` | 400 na trasach użytkowników, 409 na trasach czyszczenia GDPR | Zmiana pozostawiłaby instancję bez administratora lub wyczyściłaby zespół, w którym są wszyscy administratorzy. | Najpierw uczynić administratorem innego użytkownika. |
| `USER_LIMIT_REACHED` | 403 | Instancja osiągnęła limit `MAX_USERS`. | Usunąć użytkownika lub podnieść `MAX_USERS`. |

## Zaplanowane potoki {#schedule-codes}

Trasy `/api/v1/schedules` używają poniższych kodów. Ścieżki folderów są względne wobec `WATCH_FOLDERS_ROOT` operatora.

| `code` | Status | Znaczenie | Co zrobić |
|--------|--------|---------|------------|
| `WATCH_FOLDERS_DISABLED` | 409 | Serwer nie ma ustawionego `WATCH_FOLDERS_ROOT`, więc harmonogramów nie można tworzyć, edytować ani uruchamiać. Wyświetlanie i wstrzymywanie nadal działają. | Poprosić administratora o ustawienie `WATCH_FOLDERS_ROOT` i restart. |
| `INVALID_CRON` | 400 | Wyrażenie cron nie ma pięciu poprawnych pól albo wskazuje datę, która nigdy nie występuje. | Użyć formatu `minute hour day-of-month month day-of-week`, na przykład `0 2 * * *`. |
| `INVALID_TIMEZONE` | 400 | Strefa czasowa nie jest nazwą IANA. | Użyć nazwy takiej jak `Europe/Berlin` lub `UTC`. |
| `INVALID_WATCH_FOLDER` | 400 | Folder jest pusty, bezwzględny, ukryty, zawiera `..` albo nie jest katalogiem. | Podać zwykłą ścieżkę względną, na przykład `incoming`. |
| `WATCH_FOLDERS_OVERLAP` | 400 | Folder wejściowy i wyjściowy są takie same albo jeden leży wewnątrz drugiego. | Wybrać dwa osobne foldery. |
| `WATCH_FOLDER_ESCAPE` | 400 | Folder wskazuje poza `WATCH_FOLDERS_ROOT`. | Trzymać foldery wewnątrz katalogu głównego. |
| `WATCH_FOLDER_SYMLINK` | 400 | Folder lub `.processed` jest dowiązaniem symbolicznym. | Użyć prawdziwego katalogu. |
| `WATCH_FOLDER_NOT_FOUND` | 400 | Folder nie istnieje i nie udało się go utworzyć. | Sprawdzić ścieżkę i uprawnienia do katalogu głównego. |
| `WATCH_FOLDERS_UNAVAILABLE` | 503 | `WATCH_FOLDERS_ROOT` nie można utworzyć, nie istnieje albo nie jest katalogiem. | Poprosić administratora o poprawienie ścieżki i uprawnień katalogu głównego. |
| `SCHEDULE_RUNNING` | 409 | Uruchomienie tego harmonogramu jest już w toku. | Poczekać na jego zakończenie, a potem uruchomić ponownie. |
| `LIMIT_REACHED` | 400 | Użytkownik ma już maksymalną liczbę harmonogramów. | Usunąć jeden, którego już się nie używa. |

## Funkcje i pakiety AI {#feature-codes}

Narzędzia, uruchomienia wsadowe i potoki, które wymagają opcjonalnego pakietu AI, używają tych kodów.

| `code` | Status | Znaczenie | Co zrobić |
|--------|--------|---------|------------|
| `FEATURE_NOT_INSTALLED` | 409 lub 400 z trybu twarzy Smart Crop | Narzędzie lub jeden krok potoku albo przebiegu wsadowego wymaga pakietu, który nie jest zainstalowany. Treść zawiera `feature` (identyfikator pakietu) i `featureName`. | Zainstalować pakiet w Ustawieniach, a następnie spróbować ponownie. |
| `FEATURE_CPU_UNSUPPORTED` | 409 | Instalację lub import offline odrzucono, ponieważ biblioteki x86-64 pakietu wymagają AVX, a procesor tego serwera go nie ma. Nic nie zostało pobrane ani zainstalowane. Treść zawiera `feature` (identyfikator pakietu) i `reason` (`cpu-no-avx`). `GET /api/v1/features` zgłasza ten sam pakiet z `compatibility: "incompatible"` i `compatibilityReason: "cpu-no-avx"`. | Uruchomić SnapOtter na procesorze z AVX lub na arm64. Pozostałe pakiety nadal się instalują. |
| `FEATURE_INSTALL_BUSY` | 409 | Anulowanie odrzucono, ponieważ instalator zapisuje we współdzielonym środowisku AI, a jego zatrzymanie w tym momencie zepsułoby każde zainstalowane narzędzie AI. | Poczekać na zakończenie instalacji, a następnie odinstalować pakiet, jeśli nie jest potrzebny. |
| `install-lock-perms` | 503 | Plik blokady instalacji AI na woluminie danych należy do innego użytkownika i jest dostępny dla wszystkich, więc instalator nie przejmuje blokady. | Administrator poprawia własność woluminu danych, aby `PUID` i `PGID` odpowiadały użytkownikowi aplikacji, albo usuwa `<data>/ai/install.flock`, i ponawia próbę. |
| `FEATURE_INCOMPATIBLE` | 501 lub 400, gdy Fast OCR dostaje język, którego nie potrafi odczytać | Zainstalowana funkcja nie obsługuje żądanej jakości ani języka. | Zmienić ustawienie lub zainstalować pakiet, który to obsługuje. |
| `ENGINE_UNAVAILABLE` | 503 | Wymagany silnik nie mógł się uruchomić albo środowisko uruchomieniowe OCR zostało usunięte po walidacji żądania. | Ponowić próbę po naprawie lub ponownej instalacji funkcji przez administratora. |
| `BROWSER_NOT_AVAILABLE` | 503 | Chromium nie jest zainstalowany, więc HTML na obraz nie może działać. | Poprosić administratora o instalację przeglądarki. |
| `BROWSER_CRASHED` | 503 | Przeglądarka do zrzutów ekranu uległa awarii podczas renderowania. | Ponowić żądanie. |

## Narzędzia {#tool-codes}

| `code` | Status | Znaczenie | Co zrobić |
|--------|--------|---------|------------|
| `INPUT_MISSING` | 410 | Przesłane dane wejściowe zostały usunięte przed uruchomieniem zadania. | Wgrać plik ponownie i zgłosić zadanie. |
| `ANALYSIS_EXPIRED` | 410 | Analiza zdjęcia paszportowego wygasła przed generowaniem. | Przeanalizować zdjęcie ponownie, a następnie wygenerować. |
| `BACKGROUND_REMOVAL_EXPIRED` | 410 | Wynik usuwania tła wygasł przed krokiem następczym. | Usunąć tło ponownie. |
| `NOT_ANIMATED` | 400 | Remove GIF Background otrzymało obraz nieruchomy. | Do obrazów nieruchomych użyć Remove Background. |
| `TOO_MANY_FRAMES` | 400 | Animacja ma więcej klatek, niż dopuszcza serwer (`GIF_BG_MAX_FRAMES`). | Wysłać krótszą animację lub poprosić administratora o podniesienie limitu. |
| `TOO_MANY_PIXELS` | 400 | Płótno animacji pomnożone przez liczbę klatek przekracza limit serwera: 268 402 689 pikseli (16383 x 16383) dla Remove GIF Background lub limit obciążenia GIF dla pozostałych narzędzi do animacji. | Wysłać mniej klatek lub mniejszą animację. |
| `MULTI_FRAME_UNSUPPORTED` | 400 | Narzędzie AI do obrazów otrzymało wielostronicowy TIFF albo animowany GIF lub WebP, a format wyjściowy zachowałby każdą klatkę. Te narzędzia uruchamiają model na jednym obrazie naraz. | Podzielić plik na osobne obrazy. Tam, gdzie narzędzie ma ustawienie formatu wyjściowego, format nieruchomy, taki jak PNG, przetwarza tylko pierwszą klatkę. |
| `IMAGE_TOO_LARGE` | 400 | Obraz ma więcej pikseli, niż akceptuje dekoder. | Wysłać mniejszy obraz. |
| `SVG_TOO_COMPLEX` | 400 | Rasteryzacja SVG nie zakończyła się w ciągu `JOB_TIMEOUT_FAST_S`. Zwykle przyczyną są filtry na kształtach, które powtarza `<use>`, ponieważ każda kopia ponownie rysuje filtr. | Uprościć filtry lub powtarzane kształty albo poprosić administratora o podniesienie limitu. |
| `RESULT_TOO_LARGE` | 400 | Ustawienia dałyby obraz większy, niż dopuszcza enkoder lub limit pikseli. | Użyć mniejszego obrazu lub ustawień dających mniejszy wynik. |
| `DPI_UNSUPPORTED_FORMAT` | 400 | Ustaw DPI obrazu otrzymało plik WebP, GIF, AVIF lub JXL, a te kontenery nie przechowują rozdzielczości wydruku. | Najpierw przekonwertuj obraz na PNG, JPEG lub TIFF, a potem ustaw DPI. |
| `PROCESSING_TIMEOUT` | 422 | Content-aware resize przekroczył limit czasu silnika dla tego obrazu. | Spróbuj mniejszego obrazu lub większego docelowego rozmiaru. |
| `DOCUMENT_UNREADABLE` | 400 | LibreOffice lub pandoc nie mogły otworzyć dokumentu. Może być uszkodzony, chroniony hasłem lub w innym formacie, niż wskazuje rozszerzenie. | Sprawdzić, czy plik otwiera się w aplikacji biurowej, a następnie wysłać go ponownie. |
| `PDF_DAMAGED` | 400 | Silnik PDF wykrył uszkodzoną strukturę dokumentu. | Przepuścić plik przez Repair PDF, a następnie spróbować ponownie. |
| `PDF_PASSWORD_PROTECTED` | 400 | PDF jest zaszyfrowany i to narzędzie nie może go otworzyć. | Najpierw odblokować go za pomocą Unlock PDF. |
| `PASSWORD_REQUIRED` | 400 | Plik Office jest zaszyfrowany, a hasła nie podano. | Wpisz hasło używane do otwarcia pliku i spróbuj ponownie. |
| `NOT_OFFICE_PACKAGE` | 400 | Plik nie jest prawidłowym pakietem .xlsx, .docx lub .pptx albo jego wpisy są uszkodzone. | Sprawdź, czy plik otwiera się w aplikacji Office, zachowaj oryginalne rozszerzenie i wyślij go ponownie. |
| `OFFICE_PACKAGE_TOO_LARGE` | 400 | Pakiet Office przekracza limit 512 MB po rozpakowaniu. | Wyślij mniejszy plik lub usuń osadzone multimedia i spróbuj ponownie. |
| `ENCRYPTION_UNSUPPORTED` | 400 | Schemat szyfrowania tego pliku Office nie jest obsługiwany. | Zapisz go ponownie jako nowoczesny .xlsx, .docx lub .pptx w aplikacji Office, a następnie spróbuj ponownie. |
| `NO_AUDIO_TRACK` | 400 | Plik nie ma strumienia audio, którego mogłoby użyć narzędzie audio. | Wysłać plik z dźwiękiem. |
| `MEDIA_UNDECODABLE` | 400 | ffmpeg nie mógł odczytać audio ani wideo: nie znalazł pakietów, parametrów kodeka, atomu `moov` ani danych, które potrafi sparsować. | Sprawdzić, czy plik odtwarza się w odtwarzaczu multimediów, lub wyeksportować go ponownie, a następnie spróbować ponownie. |
| `UPSCALE_VIDEO_GPU_REQUIRED` | 400 | Powiększanie wideo wymaga GPU, a ten serwer nie ma żadnego dostępnego dla sidecara AI. | Uruchom SnapOtter na hoście z GPU NVIDIA albo użyj narzędzia Powiększanie obrazu na pojedynczych klatkach. |
| `UPSCALE_VIDEO_LIMIT` | 400 | Klip przekracza `VIDEO_UPSCALE_MAX_DURATION_S`, `VIDEO_UPSCALE_MAX_FRAMES` lub `VIDEO_UPSCALE_MAX_OUTPUT_PIXELS`. Komunikat wskazuje, który limit. | Przytnij klip, wybierz 2x albo poproś administratora o podniesienie limitu. |
| `VIDEO_FRAMES_UNREADABLE` | 400 | Powiększanie wideo nie mogło odczytać liczby klatek wideo ani zdekodować żadnej klatki. | Wyeksportuj klip ponownie i spróbuj jeszcze raz. |
| `SOURCE_FPS_UNKNOWN` | 400 | Nie udało się odczytać liczby klatek źródła, więc nie można było wyznaczyć mnożnika. | Wybierz docelową liczbę klatek zamiast mnożnika albo wyeksportuj klip ponownie z czytelną liczbą klatek. |
| `AUDIO_DURATION_UNKNOWN` | 400 | Nie udało się odczytać długości dźwięku, więc nie można zaplanować docelowego rozmiaru pliku. | Użyj zamiast tego trybu bitrate albo wyeksportuj plik ponownie i spróbuj jeszcze raz. |
| `AUDIO_TARGET_FORMAT_UNSUPPORTED` | 400 | Zażądano docelowego rozmiaru dla formatu wyjściowego, którego rozmiar pliku nie zależy od bitrate: Vorbis jest tutaj VBR, a FLAC i WAV są bezstratne. | Wybierz wyjście MP3 lub M4A albo przełącz na tryb bitrate. |
| `AUDIO_TARGET_UNREACHABLE` | 400 | Cel jest mniejszy niż to, co dźwięk może osiągnąć przy najniższym obsługiwanym bitrate. | Wybierz większy cel albo najpierw przytnij klip. |
| `ENCODED_TEXT_INVALID` | 400 | Base64 Encode / Decode otrzymało dane wejściowe, które nie są Base64. Białe znaki są ignorowane, a akceptowane są zarówno alfabet standardowy, jak i bezpieczny dla URL. | Sprawdzić tekst pod kątem zbłąkanych znaków lub ucięcia na końcu. |
| `DECODED_DATA_NOT_TEXT` | 400 | Base64 jest prawidłowe, ale dekoduje się do danych binarnych, a nie tekstu UTF-8. | Zdekodować je narzędziem, które zapisuje plik zamiast pokazywać tekst. |
| `PAGE_OUT_OF_RANGE` | 400 | Zakres stron wskazuje stronę, której PDF nie ma. | Sprawdzić liczbę stron i wysłać zakres mieszczący się w niej. |
| `INVALID_PAGE_RANGE` | 400 | Zakres stron ma nieprawidłową składnię. | Użyć numerów stron takich jak `1-3,5`. |
| `CANNOT_REMOVE_ALL_PAGES` | 400 | Remove Pages otrzymało polecenie usunięcia wszystkich stron. | Zachować co najmniej jedną stronę. |
| `NESTING_TOO_DEEP` | 400 | JSON lub XML jest zagnieżdżony na więcej niż 100 poziomów. | Spłaszczyć dokument, a następnie go przekonwertować. |
| `IMAGE_UNDECODABLE` | 400 | Obrazu nie można zdekodować lub nie można odczytać jego wymiarów. Plik może być uszkodzony lub używać kodowania, którego dekoder nie obsługuje. | Wyeksportować obraz ponownie z innej aplikacji lub najpierw przekonwertować go do PNG lub JPEG. |
| `INVALID_SETTINGS` | 400 | Ustawienie jest poza zakresem lub nie pasuje do tego pliku: kadrowanie poza obrazem, zmiana rozmiaru na zero, klatka GIF, której animacja nie ma, specyfikacja zdjęcia paszportowego, która nie istnieje. Tekst `error` wskazuje ustawienie. | Poprawić ustawienie wskazane w `error`, a następnie spróbować ponownie. |
| `CHART_DATA_INVALID` | 400 | Chart Maker nie mógł odczytać danych wykresu z pliku: CSV lub JSON nie daje się sparsować, nie ma kolumny liczbowej, ma więcej wierszy niż limit punktów danych serwera albo zawiera wartość ujemną. Tekst `error` podaje, który z tych przypadków zachodzi. | Wysłać CSV lub JSON z liczbą wierszy w granicach limitu, z których każdy to etykieta i liczba nie mniejsza od zera. |
| `NO_FACE_DETECTED` | 400 | Passport Photo nie znalazło twarzy na obrazie. | Wysłać wyraźne zdjęcie en face z dobrym oświetleniem. |
| `TARGET_SIZE_UNREACHABLE` | 400 | Kompresja lub limit rozmiaru zdjęcia paszportowego nie może zmieścić pliku poniżej żądanego rozmiaru, nawet po jego zmniejszeniu. | Zażądać większego rozmiaru docelowego lub najpierw przyciąć obraz. |
| `TOO_MANY_PAGES` | 400 | OCR otrzymało żądanie przetworzenia większej liczby stron, niż obsługuje w jednym zadaniu. | Wybrać mniej stron za pomocą zakresu stron. |
| `OCR_OUTPUT_TOO_LARGE` | 500 | OCR wielostronicowego TIFF odczytał na jego stronach więcej niż 1 000 000 bajtów tekstu, co przekracza pojemność jednego wyniku. | Podzielić TIFF na mniejsze pliki i uruchomić OCR dla każdego z nich. |
| `OCR_QUEUE_FAILED` | 503 | Serwer nie mógł dodać zadania OCR do kolejki, zwykle dlatego że Redis lub usługa kolejki jest nieosiągalna. | Spróbuj ponownie za chwilę. Jeśli problem się powtarza, sprawdź, czy Redis działa i jest osiągalny. |
| `METADATA_DAMAGED` | 400 | Edit Metadata stwierdziło, że istniejące dane EXIF obrazu są uszkodzone, więc nie może ich bezpiecznie przepisać. | Najpierw usunąć metadane za pomocą Remove Image Metadata, a następnie edytować. |
| `REMOTE_RESOURCES_DISABLED` | 400 | HTML lub Markdown na PDF znalazło odwołanie do obrazu, arkusza stylów lub czcionki w sieci, których serwer nie pobiera. | Osadzić zasób w pliku (na przykład jako URI `data:`), a następnie spróbować ponownie. |

## Edytor PDF {#pdf-editor-codes}

Te kody pochodzą z tras edit-pdf pod adresem `/api/v1/tools/pdf/edit-pdf`.

| `code` | Status | Znaczenie | Co zrobić |
|--------|--------|---------|------------|
| `SESSION_NOT_FOUND` | 404 | Sesja edycji nie istnieje, wygasła lub należy do innego użytkownika. | Otworzyć plik PDF ponownie, aby rozpocząć nową sesję. |
| `SESSION_LIMIT` | 429 | Masz już maksymalną liczbę otwartych sesji edytora. | Zamknąć sesję przez `DELETE /session/:id`, a następnie spróbować ponownie. |
| `NO_SOURCE` | 400 | Zapis bez sesji nie zawierał pliku PDF. | Wysłać plik PDF jako część `file` lub przekazać `sessionId`. |
| `INVALID_RANGE` | 400 | Zakres stron `from` i `to` w żądaniu inspect jest nieprawidłowy. Pole `details` podaje powód. | Wysłać zakres mieszczący się w dokumencie, najwyżej 20 stron naraz. |
| `INVALID_OPS` | 400 | Dokument edycji jest nieobecny lub nie pasuje do schematu. Pole `details` wskazuje problem. | Wysłać dokument edycji zgodny ze schematem. |
| `OPS_TOO_LARGE` | 413 | Dokument edycji przekracza limit rozmiaru (`PDF_EDITOR_MAX_OPS_MB`). | Wysłać mniej zmian lub poprosić administratora o podniesienie limitu. |
| `OPS_MISSING` | 400 | Zapisany dokument edycji dla tego zapisu został usunięty przed uruchomieniem zadania. | Wprowadzić zmiany ponownie i zapisać. |
| `TOO_MANY_OBJECTS` | 400 | Edycja zawiera więcej obiektów, niż serwer dopuszcza. | Podzielić pracę na kilka zapisów lub poprosić administratora o podniesienie limitu. |
| `ASSET_KIND_REQUIRED` | 400 | Wgranie zasobu wysłało plik przed polem `kind`. | Wysłać `kind` przed częścią z plikiem. |
| `INVALID_ASSET_KIND` | 400 | `kind` nie jest jednym z akceptowanych rodzajów zasobów. | Użyć rodzaju wymienionego w tekście `error`. |
| `INVALID_ASSET` | 400 | Wgrany zasób jest pusty, nie jest prawidłowym obrazem PNG ani JPEG albo jest certyfikatem, który nie jest plikiem `.p12` ani `.pfx`. | Wgrać prawidłowy plik właściwego typu. |
| `ASSET_TOO_LARGE` | 413 | Plik certyfikatu przekracza 100 KB. | Wgrać mniejszy plik `.p12` lub `.pfx`. |
| `TOO_MANY_ASSETS` | 413 | Sesja zawiera już maksymalną liczbę wgranych plików. | Rozpocząć nową sesję lub usunąć zasoby, które nie są już potrzebne. |
| `ASSET_MISSING` | 400 | Zmiany używają wgranego pliku, którego nie ma w tej sesji lub który został usunięty przed uruchomieniem zadania. | Wgrać plik ponownie, a następnie zapisać. |
| `ASSET_NOT_FOUND` | 404 | Wstawianego pliku PDF, który chcesz sprawdzić, nie ma w tej sesji. | Wgrać go ponownie przez `POST /session/:id/assets`, a następnie spróbować ponownie. |

## Pliki {#file-codes}

| `code` | Status | Znaczenie | Co zrobić |
|--------|--------|---------|------------|
| `STORAGE_QUOTA_EXCEEDED` | 413 | Zapis do Plików lub przywrócenie usuniętego pliku przekroczyłby limit miejsca użytkownika. | Usunąć pliki lub poprosić administratora o więcej miejsca. |
| `INVALID_STORED_NAME` | 400 | Serwer odrzucił zapisaną nazwę pliku. | Wgrać plik ponownie. |

## Zdalne źródła {#remote-source-codes}

Trasy `/api/v1/remote-sources` przeglądają magazyn Nextcloud, WebDAV lub S3 skonfigurowany przez administratora i pobierają z niego plik. Plik większy niż `MAX_UPLOAD_SIZE_MB` zwraca `PAYLOAD_TOO_LARGE` ze statusem 413. Przeglądanie źródła S3 w instancji bez funkcji licencji `s3_storage` zwraca `ENTERPRISE_REQUIRED`.

| `code` | Status | Znaczenie | Co zrobić |
|--------|--------|---------|------------|
| `INVALID_REMOTE_PATH` | 400 | Ścieżka nie jest zwykłą ścieżką względną w obrębie źródła, na przykład zawiera `..`, ukośnik odwrotny lub znak sterujący albo wskazuje plik tam, gdzie oczekiwano folderu. Niepoprawny może być też kursor paginacji. | Wyślij ścieżkę z odpowiedzi przeglądania, bez zmian. |
| `REMOTE_NOT_FOUND` | 404 | Źródło nie jest skonfigurowane w tej instancji albo folder lub plik w nim nie istnieje. | Wyświetl źródła ponownie, a potem znów przejdź do pliku. |
| `REMOTE_UPSTREAM_ERROR` | 502 | Zdalny magazyn odrzucił żądanie, odrzucił skonfigurowane dane logowania, przekierował poza skonfigurowany folder albo wysłał listing, którego serwer nie potrafi odczytać. | Spróbuj ponownie. Jeśli błąd się powtarza, administrator sprawdza adres URL źródła i dane logowania w środowisku serwera. |
| `REMOTE_UPSTREAM_TIMEOUT` | 504 | Zdalny magazyn nie odpowiedział na czas. | Spróbuj ponownie po krótkiej chwili. |

## Pamięć masowa {#storage-codes}

Trasa narzędzia lub przesyłania odpowiada 503, gdy serwer nie może zapisać przesyłanego pliku ani wyniku. `code` wskazuje stan pamięci masowej. Odpowiedź 503 może też zawierać `ENGINE_UNAVAILABLE`, opisany w sekcji [Funkcje i pakiety AI](#feature-codes).

| `code` | Status | Znaczenie | Co zrobić |
|--------|--------|---------|------------|
| `workspace-cap` | 503 | Zapisane pliki i wyniki osiągnęły `MAX_WORKSPACE_SIZE_GB`. Liczą się do limitu, dopóki nie wygasną po `FILE_MAX_AGE_HOURS`, więc zakończenie zadania nie zwraca miejsca. | Usunąć zapisane pliki lub poprosić administratora o podniesienie `MAX_WORKSPACE_SIZE_GB`. Wartość `0` usuwa limit. |
| `disk-free-floor` | 503 | Dysk serwera ma mniej wolnego miejsca niż jego próg, więc odmawia nowych zapisów, zanim spróbuje je wykonać. | Zwolnić miejsce na wolumenie pamięci masowej serwera i ponowić próbę. |
| `storage-full` | 503 | Lokalny zapis nie powiódł się, bo pamięć masowa zgłosiła brak miejsca: `ENOSPC` lub `EDQUOT`. | Zwolnić miejsce na wolumenie pamięci masowej serwera i ponowić próbę. |
| `storage-not-writable` | 503 | Lokalny zapis nie powiódł się, bo pamięć masowa jest tylko do odczytu albo serwer nie ma prawa tam zapisywać: `EROFS`, `EACCES` lub `EPERM`. | Poprosić administratora o naprawę montowania lub uprawnień wolumenu i ponowić próbę. |
| `storage-write-failed` | 503 | Inny lokalny zapis nie powiódł się, na przykład z powodu przekroczenia limitu czasu lub błędu, który nie jest żadnym z powyższych warunków. | Ponowić próbę. Jeśli nadal się nie udaje, administrator sprawdza wolumen pamięci masowej. |
| `storage-unavailable` | 503 | Usługa pamięci masowej jest nieosiągalna. Lokalny system plików zwrócił błąd wejścia/wyjścia albo punkt końcowy S3 nie odpowiedział. | Ponowić próbę po krótkiej chwili. Jeśli nadal się nie udaje, administrator sprawdza punkt końcowy i poświadczenia S3. |

## Potoki i przetwarzanie wsadowe {#pipeline-codes}

Żądania potoków i przetwarzania wsadowego zwracają powyższe kody funkcji dla każdego kroku, który wymaga pakietu. Identyfikator zadania, który jest już używany, zwraca `CONFLICT` ze statusem 409. Należy wysłać nowy identyfikator zadania.

Partia, która kończy się, ale przy pakowaniu nie znajduje jednego z przetworzonych plików, powoduje błąd zadania finalizacji i nie powstaje żaden ZIP.

| `code` | Status | Znaczenie | Co zrobić |
|--------|--------|---------|------------|
| `batch-output-missing` | 500 | Przetworzony plik zniknął przed spakowaniem partii, zwykle dlatego, że został usunięty, gdy partia jeszcze trwała. | Uruchom partię ponownie. |

## Ustawienia {#settings-codes}

| `code` | Status | Znaczenie | Co zrobić |
|--------|--------|---------|------------|
| `UNKNOWN_SETTING` | 400 | Klucz nie jest znanym ustawieniem. | Sprawdzić nazwę klucza. |
| `READONLY_SETTING` | 400 | Ustawienia nie można zmienić przez API. | Zmienić je przez środowisko lub interfejs administratora. |
| `DEPENDENCY_VALIDATION_FAILED` | 400 | Nowa wartość koliduje z innymi ustawieniami. Treść wskazuje ustawienie w `setting` i wymienia problemy w `validationErrors`. | Poprawić wymienione ustawienia, a następnie spróbować ponownie. |
| `SETTING_DECRYPTION_FAILED` | 500 | Zapisanego ustawienia nie można odszyfrować. | Działanie operatora, jak w przypadku `DECRYPTION_FAILED`. |

Dla `VALIDATION_ERROR` przy ustawieniu `details` zawiera problemy ze schematem.

## Enterprise {#enterprise-codes}

| `code` | Status | Znaczenie | Co zrobić |
|--------|--------|---------|------------|
| `FEATURE_NOT_LICENSED` | 403 | Ustawienie lub polityka wymaga licencji enterprise, na przykład wymuszanie SSO lub polityka MFA. | Użyć instancji z licencją lub pozostawić ustawienie wyłączone. |
| `ENTERPRISE_REQUIRED` | 403 | Punkt końcowy wymaga funkcji licencji enterprise, na którą ta instancja nie ma licencji. Komunikat w `error` podaje jej nazwę. | Włącz funkcję na licencjonowanej instancji lub użyj punktu końcowego objętego licencją. |
| `IP_NOT_ALLOWED` | 403 | Adres IP żądania nie znajduje się na liście dozwolonych. | Połączyć się z dozwolonej sieci. |
| `INVALID_CIDR` | 400 | Wpis listy dozwolonych nie jest prawidłowym CIDR. Komunikat wymienia błędne wpisy. | Poprawić wpisy i zapisać ponownie. |
| `SELF_LOCKOUT` | 400 | Zapisanie listy dozwolonych zablokowałoby bieżący adres IP wywołującego. | Najpierw dodać swój bieżący adres IP do listy. |

Trasy czyszczenia GDPR zwracają zwykły `CONFLICT` ze statusem 409, gdy użytkownik lub zespół jest objęty blokadą prawną.

## Aplikacja desktopowa {#desktop-codes}

Te kody zwraca wyłącznie środowisko uruchomieniowe aplikacji desktopowej. Obsługuje ono własne okno, więc każdy inny klient dostaje jeden z nich przy wszystkim poza sprawdzaniem stanu.

| `code` | Status | Znaczenie | Co zrobić |
|--------|--------|---------|------------|
| `DESKTOP_HOST_REJECTED` | 403 | Nagłówek `Host` nie jest własnym originem okna, czyli `127.0.0.1` lub `localhost` na porcie aplikacji. Stronę z atakiem DNS rebinding spotyka ten kod. | Użyj okna aplikacji. |
| `DESKTOP_TOKEN_REQUIRED` | 401 | Żądanie nie ma ciasteczka sesji dla tego uruchomienia. Każde uruchomienie ma nowy token, więc ciasteczko z wcześniejszego uruchomienia też zawodzi. | Użyj okna aplikacji, które loguje się ponownie przy każdym uruchomieniu. |
| `DESKTOP_TOKEN_INVALID` | 403 | Link logowania okna zawierał błędny lub brakujący token. | Uruchom aplikację ponownie. |

## Kody, których klienci nie otrzymują {#internal-codes}

Te kody istnieją w kodzie źródłowym serwera na potrzeby logów, telemetrii lub własnych błędów Fastify. Klient nie otrzymuje ich w treści odpowiedzi ani w wierszu zadania, więc nie należy opierać na nich logiki klienta.

| `code` | Dokąd trafia |
|--------|---------------|
| `ALERT_DECRYPTION_FAILED` | Zgłaszany do śledzenia błędów przez ewaluator alertów. Nagłówka uwierzytelniania webhooka alertu nie można odszyfrować. |
| `SIEM_DECRYPTION_FAILED` | Zgłaszany do śledzenia błędów przez przekazywanie do SIEM. Nagłówka uwierzytelniania SIEM nie można odszyfrować. |
| `WEBHOOK_DECRYPTION_FAILED` | Zgłaszany do śledzenia błędów. Żądanie, które napotkało tę samą awarię, odpowiada `DECRYPTION_FAILED`. |
| `STAGED_DISCARD_FAILED` | Zgłaszany do śledzenia błędów, gdy nie można usunąć przygotowanego uploadu. |
| `RETENTION_DEADLINE_BACKFILLED` | Zgłaszany do śledzenia błędów przez cykliczne czyszczenie TTL magazynu, gdy uzupełnia brakujący termin retencji zespołu dla zakończonego zadania. Pliki zadania podlegają wtedy retencji zespołu. |
| `USERNAME_RACE_EXHAUSTED` | Zgłaszany, gdy automatyczne tworzenie kont SSO przegrywa wyścig o nazwę użytkownika przy każdej próbie. Strona logowania pokazuje zamiast tego błąd. |
| `ERR_OUT_OF_RANGE` | Zgłaszany przez czytnik magazynu obiektów dla nieprawidłowego zakresu bajtów. |
| `ETIMEDOUT` | Ustawiany na błędzie przekroczenia czasu eksportu GDPR. Eksport kończy się niepowodzeniem i można zażądać go ponownie. |
| `FST_REQ_FILE_TOO_LARGE` | Kod Fastify dla uploadu przekraczającego limit. Klienci dostają 413 z `PAYLOAD_TOO_LARGE` lub własny komunikat 413 trasy. |
| `TARGET_SIZE_EXCEEDED` | Zgłaszany, gdy kompresja do rozmiaru docelowego nie osiąga celu. Błąd nie ma statusu ani kodu, więc klienci dostają ogólny komunikat o niepowodzeniu. |
| `OCR_CACHE_PERMISSIONS` | Zgłaszany do śledzenia błędów jako usterka operacyjna, gdy wolumen danych AI pozostawia pamięć podręczną środowiska OCR z uprawnieniami zapisu dla wszystkich. Zadanie instalacji kończy się niepowodzeniem z komunikatem wskazującym problem z magazynem. |
| `OCR_RUNTIME_UNREACHABLE` | Zgłaszany do śledzenia błędów jako usterka operacyjna, gdy serwer nigdy nie połączył się z huggingface.co, aby pobrać środowisko OCR. Zadanie instalacji kończy się niepowodzeniem z komunikatem o dostępie do sieci, `HTTPS_PROXY`, `HF_ENDPOINT` i imporcie offline. |
