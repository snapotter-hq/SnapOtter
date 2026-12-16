---
description: "Klient wiersza poleceń dla samodzielnie hostowanego serwera SnapOtter. Instalacja, konfiguracja, polecenia, tryb JSON i kody wyjścia."
i18n_source_hash: 1fd73e07cab0
i18n_provenance: machine
i18n_output_hash: 769803547d07
i18n_hash_version: 2
---

# SnapOtter CLI {#snapotter-cli}

Klient wiersza poleceń dla samodzielnie hostowanego serwera SnapOtter. Przesyła plik do narzędzia, śledzi zadanie (synchronicznie `200` lub w kolejce `202`) i zapisuje wynik, dzięki czemu skrypty i zadania CI nie muszą składać żądań multipart za pomocą curl.

CLI to cienki klient nad publicznym API. Nie zawiera silników obrazów, multimediów ani dokumentów.

## Instalacja {#install}

Pakiet nie jest opublikowany w npm. Uruchom go z checkoutu albo podlinkuj po zbudowaniu.

```bash
pnpm install

# Run from the checkout without building
pnpm cli --help

# Or build and link the binary
pnpm --filter @snapotter/cli build
cd packages/cli
pnpm link --global
snapotter --help
```

Wymaga Node 22.22 lub nowszego.

## Konfiguracja {#configure}

Utwórz klucz API w SnapOtter w Settings > API Keys. Token sesji z `POST /api/auth/login` również działa.

```bash
snapotter config set --url http://localhost:1349 --api-key si_...
snapotter config show
```

Plik jest zapisywany w `~/.config/snapotter/config.json` z uprawnieniami `0600`. W systemie Windows podąża za `XDG_CONFIG_HOME` lub `%USERPROFILE%\.config`. Lokalizację zmienisz za pomocą `--config` lub `SNAPOTTER_CONFIG`.

Flagi mają pierwszeństwo przed zmiennymi środowiskowymi, a zmienne środowiskowe przed plikiem:

| Ustawienie | Flaga | Zmienna środowiskowa |
|---|---|---|
| URL serwera | `--url` | `SNAPOTTER_URL` |
| Klucz API | `--api-key` | `SNAPOTTER_API_KEY` |

Uruchomienia CI mogą całkowicie pominąć plik konfiguracyjny:

```bash
SNAPOTTER_URL=https://snapotter.example.com \
SNAPOTTER_API_KEY=si_... \
  snapotter resize photo.jpg -s '{"width":800}'
```

## Użycie {#use}

```bash
snapotter resize photo.jpg -s '{"width":800}'
snapotter run compress photo.jpg -s '{"quality":80}' -o small.jpg
snapotter run compress photo.jpg -s @settings.json
snapotter tools --section image
```

Identyfikator narzędzia może też być poleceniem, więc `snapotter resize photo.jpg` działa tak samo jak `snapotter run resize photo.jpg`.

Ustawienia to pojedynczy obiekt JSON, podany bezpośrednio lub jako `@file`. `snapotter tools` wyświetla identyfikatory znane tej wersji. Jeśli CLI jest starsze niż serwer, przekaż surową ścieżkę za pomocą `--path image/new-tool`.

Bez `-o` wynik trafia do bieżącego katalogu pod nazwą pliku wybraną przez serwer. Istniejący plik nie jest nadpisywany, chyba że przekazano `--force`.

Postęp trafia na stderr. Po sukcesie stdout zawiera tylko bezwzględną ścieżkę zapisanego pliku, więc `out=$(snapotter resize photo.jpg -s '{"width":100}')` działa.

### Potoki {#pipelines}

Endpoint potoków w API przyjmuje ten sam upload, więc `run` może go obsługiwać:

```bash
snapotter run --pipeline @pipeline.json photo.jpg
```

```json
{ "steps": [ { "toolId": "resize", "settings": { "width": 1200 } } ] }
```

### Zadania w kolejce {#queued-jobs}

Długie narzędzia oraz każde narzędzie, którego okno synchroniczne wygaśnie, odpowiadają `202`. CLI odpytuje `GET /api/v1/jobs/:jobId`, aż zadanie się zakończy. Użyj `--timeout`, aby ograniczyć to oczekiwanie (domyślnie 300 sekund), oraz `--request-timeout` dla każdego żądania HTTP (domyślnie 120 sekund).

Gdy czas oczekiwania minie, zadanie może nadal działać. Błąd zawiera jego identyfikator:

```bash
snapotter job 6f1c8a52-... --wait -o result.png
snapotter job 6f1c8a52-... --json
```

### Tryb JSON {#json-mode}

`--json` wypisuje jeden obiekt na stdout i wyłącza informacje o postępie. Błędy również wracają jako JSON, z kodem wyjścia w środku.

```bash
snapotter run resize photo.jpg --json | jq -r .output
```

Format przy sukcesie:

```json
{
  "jobId": "6f1c8a52-...",
  "status": "completed",
  "output": "/abs/path/photo.png",
  "bytes": 48120,
  "downloadUrl": "/api/v1/download/6f1c8a52-.../photo.png",
  "warnings": null,
  "result": { "originalSize": 91234, "processedSize": 48120 }
}
```

Format przy błędzie:

```json
{ "error": { "message": "Authentication required", "exitCode": 4, "status": 401 } }
```

## Kody wyjścia {#exit-codes}

| Kod | Znaczenie |
|---|---|
| 0 | Sukces |
| 1 | Nieoczekiwany błąd |
| 2 | Błąd użycia (błędna flaga, brak pliku, nieznane narzędzie) |
| 3 | Błąd konfiguracji (brak URL lub klucza API) |
| 4 | Uwierzytelnianie nie powiodło się |
| 5 | Błąd serwera lub sieci |
| 6 | Zadanie nie powiodło się lub zostało anulowane |
| 7 | Przekroczono czas śledzenia zadania |

## Ograniczenia {#limits}

- Jeden plik na wywołanie, chyba że narzędzie przyjmuje więcej; podaj wszystkie pliki po identyfikatorze narzędzia, a CLI wyśle je jako osobne części `file`.
- Operacje wsadowe (`/batch`) i operacje na bibliotece plików nie są jeszcze obsługiwane.
- Cały plik jest wczytywany do pamięci przed przesłaniem, więc bardzo duże filmy lepiej na razie wysyłać za pomocą `curl`.
