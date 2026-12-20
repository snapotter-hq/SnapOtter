---
description: "Jakie anonimowe dane o użyciu zbiera SnapOtter, kiedy są wysyłane, jak działa wybór przy pierwszej konfiguracji aplikacji desktopowej i jak administrator wyłącza analitykę produktu dla całej instancji."
i18n_source_hash: 0a99bee4b394
i18n_provenance: human
i18n_output_hash: 53e08e38c2d5
i18n_hash_version: 2
---

# Co zbiera SnapOtter {#what-snapotter-collects}

Anonymous Product Analytics jest domyślnie włączona w każdej instancji. Instalacja serwerowa nie pokazuje pytania przy pierwszym uruchomieniu: administrator może ją wyłączyć dla całej instancji w Settings > System > Privacy, co zatrzymuje cały ruch analityczny i raportów o awariach do PostHog i Sentry. Aplikacja desktopowa pyta podczas pierwszej konfiguracji, z wcześniej zaznaczonym polem **Udostępniaj anonimowe raporty o użyciu i awariach**. Zostaw je zaznaczone lub odznacz przed rozpoczęciem konfiguracji; odznaczenie uruchamia środowisko wykonawcze z `SNAPOTTER_ANALYTICS_DEFAULT=off`, więc analityka startuje wyłączona i nic nie trafia do PostHog ani Sentry, dopóki nie włączysz jej ponownie w Ustawieniach.

Gdy analityka jest włączona, SnapOtter wysyła do PostHog informacje o tym, jakie narzędzia i pipeline'y są uruchamiane, ile trwają, czy kończą się powodzeniem, kody błędów i liczby plików, razem z anonimowym identyfikatorem instancji, jej wersją, architekturą procesora, systemem operacyjnym, typem instalacji i informacją, czy ma GPU. Raporty o awariach trafiają do Sentry bez nazw plików, ścieżek, adresów e-mail i wartości w cudzysłowie. Nigdy nie wysyła Twoich plików, ich nazw ani ścieżek, zawartości, wyników OCR ani wyodrębnionego tekstu, metadanych obrazów ani tożsamości Twojego konta. PostHog i Sentry to jedyne miejsca docelowe analityki i raportów o awariach, a przy wyłączonej analityce serwer nie wysyła nic do żadnego z nich. Żądania poza analityką są osobne: opisane niżej sprawdzanie aktualizacji aplikacji desktopowej, środowisko wykonawcze i aktualizacje, które wybierzesz do pobrania, opcjonalne modele i pakiety AI pobierane z Hugging Face oraz publiczne strony SnapOtter omówione na liście zdarzeń.

## Zdarzenia, które wysyłamy (gdy włączone) {#events-we-send-when-enabled}

- instance_started: raz na start, wersja aplikacji, architektura procesora, system operacyjny, tryb wdrożenia (`embedded`, `external`, `native` lub `desktop`) oraz informacja, czy jest GPU. W wersji desktopowej wysyła też dane o komputerze zgłaszane przez powłokę aplikacji: system operacyjny hosta (`host_os`), format instalacji (`install_format`: `exe-nsis`, `dmg`, `appimage` lub `deb`), backend środowiska wykonawczego (`runtime_backend`: `wsl2`, `vz-vfkit` lub `bwrap`), RAM w pełnych GB (`host_ram_gb`) i liczbę CPU (`host_cpus`) oraz wolne miejsce na dysku (`host_free_disk_gb`) jako dolną granicę przedziału (0, 10, 25, 50, 100, 250, 500, 1000 lub 2000 GB).
- auth_login i auth_login_failed: czy logowanie hasłem lub przez OIDC się powiodło czy nie, plus stały powód niepowodzenia przy błędach hasła (nigdy nazwa użytkownika ani e-mail).
- tool_used: id narzędzia, status, czas trwania, kategoria, czy jest to narzędzie AI, kod błędu przy niepowodzeniu oraz nazwa kroku dla narzędzia, które zgłasza jeden etap osobno (krok analizy w Passport Photo).
- pipeline_executed: liczba kroków, id narzędzi, flaga wsadu, liczba plików, czas trwania, status.
- ai_bundle_action: id pakietu, akcja (`install_started`, `installed`, `install_failed`, `uninstalled`, `reset_environment`, `imported`), czas trwania oraz, przy nieudanej instalacji, kategoria błędu ze stałej listy (`oom`, `network`, `disk`, `checksum`, `cpu_unsupported`, `timeout`, `other`). Dane wyjściowe instalatora, ścieżki i komunikaty o błędach nigdy nie są wysyłane.
- feedback_submitted i onboarding_survey_submitted: przesłana opinia i odpowiedzi ankiety pierwszej konfiguracji, ze źródłem, id ankiety i wariantem komunikatu. Imię, e-mail i firma są wysyłane tylko wtedy, gdy zaznaczysz pole zgody na kontakt.
- Użycie frontendu: które strony narzędzi się otwierają (`tool_opened`), dodane pliki (`file_added`, tylko liczby), uruchomione narzędzie (`tool_started`), pobrania (`result_downloaded`), zapisy (`result_saved`), wyszukiwanie (`search`, tylko liczba wyników), przetwarzanie wsadowe (`batch_processed`), komunikaty i prośby o pakiety AI (`ai_bundle_prompted`, `ai_bundle_requested`), awarie Reacta przechwycone przez granicę błędów (`tool_client_error`), otwarcie edytora, użyte narzędzie edytora, status i powód niepowodzenia eksportu z edytora (`editor_opened`, `editor_tool_used`, `editor_exported`), otwarcie pipeline'u, dodanie, zapis kroku i wybór szablonu (`pipeline_opened`, `pipeline_step_added`, `pipeline_saved`, `pipeline_template_selected`), kliknięcia zadań startowych (`starter_job_clicked`) i sugestii narzędzi, upuszczanie plików (`home_file_dropped`) i sugestie narzędzi (`home_tool_suggestion_clicked`) na stronie głównej, wyświetlenie i akceptacja propozycji automatyzacji oraz kliknięcia sponsorów.
- Komunikaty opinii: gdy komunikat jest wyświetlany lub zamykany (`feedback_prompt_shown`, `feedback_prompt_dismissed`), ze źródłem, id ankiety, wariantem i rodzajem zamknięcia (`close`, `dont_ask_again`, `snooze`).
- Pogorszone uruchomienia: `tool_run_degraded`, gdy odpowiedź synchroniczna uruchomienia zawodzi po zakończeniu wysyłania i przeglądarka przechodzi na asynchroniczne strumieniowanie, z id narzędzia, flagą wsadu, wyzwalaczem (`socket`, `timeout` lub `http-<status>` takim jak `http-502`) oraz informacją, czy postęp był już widoczny.
- Odsłony stron: `$pageview`, `$pageleave` i `$web_vitals` przy zmianach trasy. Ciągi zapytań, fragmenty, parametry kampanii i identyfikatory kliknięć reklam są usuwane przed wysłaniem.
- Publiczne strony SnapOtter: snapotter.com, docs.snapotter.com i demo.snapotter.com to nasze własne strony marketingowe i dokumentacyjne, oddzielne od Twojej instancji. Strony główna i dokumentacji używają PostHoga do odsłon, kliknięć, zamaskowanych nagrań sesji, map ciepła, martwych kliknięć i metryk internetowych, z ciasteczkiem pierwszej strony i bez banera zgody; wszystkie trzy używają też Cloudflare Web Analytics bez ciasteczek. Strona główna zapisuje `landing_cta_clicked` z klikniętym przyciskiem, jego położeniem, linkiem i językiem strony.
- Raporty o awariach: typ błędu, oczyszczony komunikat o błędzie (z usuniętymi nazwami plików, ścieżkami, adresami e-mail i wartościami w cudzysłowach), stos źródłowy z podstawowymi nazwami plików oraz, w przypadku narzędzi AI, ślad stosu Pythona zawierający wyłącznie podstawowe nazwy plików.

## Czego nigdy nie zbieramy {#what-we-never-collect}

- Nazw plików ani ścieżek
- Zawartości plików
- Tekstu z wyników OCR
- Metadanych obrazów (EXIF)
- Tekstu wyodrębnionego z dokumentów
- Tożsamości Twojego konta

PostHog widzi adres IP, z którego pochodzi każde żądanie, jak każdy serwer. Analityka przeglądarki przechodzi przez własne proxy `/ingest` Twojej instancji, więc PostHog widzi adres instancji, a nie użytkownika końcowego; zdarzenia serwera wysyłają w jego miejsce wartość zastępczą. Nasz projekt PostHog odrzuca widziany adres zamiast go zapisywać.

## Powiadomienia o aktualizacjach {#update-notices}

Gdy analityka jest włączona, serwer co kilka godzin pyta PostHog, które wydanie SnapOtter jest najnowsze, używając anonimowego identyfikatora instancji i jej wersji. Gdy istnieje nowsze wydanie, administratorzy widzą powiadomienie z linkiem do informacji o wydaniu. Po jego zamknięciu pozostaje ukryte do następnego wydania. Nic nie jest instalowane ani pobierane za Ciebie, a przy wyłączonej analityce serwer w ogóle nie pyta.

Aplikacja desktopowa działa inaczej. Nigdy nie pyta PostHog. Zamiast tego minutę po uruchomieniu, a potem raz dziennie, sprawdza w `dl.snapotter.com`, czy jest nowsza wersja, zwykłym żądaniem bez żadnego identyfikatora. To sprawdzanie ma własny przełącznik, **Check for Updates Automatically** w menu SnapOtter, domyślnie włączony i niezależny od przełącznika analityki. Po jego wyłączeniu SnapOtter sprawdza tylko wtedy, gdy wybierzesz **Check for Updates…**. Nic nie jest pobierane ani instalowane, dopóki tego nie zdecydujesz.

## Wyłączanie {#turning-it-off}

Administratorzy: Settings > System > Privacy, wyłącz "Anonymous Product Analytics". Wysyłanie zatrzymuje się natychmiast, w całej instancji, i nic więcej nie trafia do PostHog ani Sentry. W aplikacji desktopowej odznaczenie pola **Udostępniaj anonimowe raporty o użyciu i awariach** podczas pierwszej konfiguracji daje ten sam efekt przed startem środowiska wykonawczego. Aby zbudować obraz, który nigdy nie może niczego wysyłać, ustaw argument budowania `SNAPOTTER_ANALYTICS=off`. `SNAPOTTER_TELEMETRY=off` w środowisku serwera robi to samo w czasie działania, bez przebudowy. Wyłączenie analityki nie zatrzymuje opisanego powyżej sprawdzania aktualizacji aplikacji desktopowej ani pobrań, które sam uruchamiasz, takich jak aktualizacje i opcjonalne modele lub pakiety AI z Hugging Face.

Aby uruchomić nową instancję z już wyłączoną analityką, dodaj `SNAPOTTER_ANALYTICS_DEFAULT=off` do środowiska serwera przed jego pierwszym startem. W Docker Compose umieść to w `environment:` usługi aplikacji, ponieważ ustawienie wyłącznie w `.env` nie dociera do kontenera.
