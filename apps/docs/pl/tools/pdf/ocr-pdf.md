---
description: "Wyodrębnij lokalnie tekst ze zeskanowanych plików PDF za pomocą wbudowanego Tesseract lub opcjonalnego, bardzo dokładnego środowiska wykonawczego RapidOCR."
i18n_source_hash: 9eaea1789626
i18n_provenance: human
i18n_output_hash: 82012841cd10
i18n_hash_version: 2
---

# PDF OCR {#pdf-ocr}

Wyodrębnij tekst ze zeskanowanych dokumentów PDF strona po stronie bez wysyłania PDF do usługi zewnętrznej. Wbudowana warstwa `fast` wykorzystuje Tesseract. Opcjonalne warstwy `balanced` i `best` wykorzystują RapidOCR z przypiętymi modelami PP-OCR ONNX.

## Punkt końcowy API {#api-endpoint}

`POST /api/v1/tools/pdf/ocr-pdf`

Przyjmuje dane formularza multipart z plikiem PDF oraz opcjonalnym polem JSON `settings`.

## Parametry {#parameters}

| Parametr | Typ | Wymagany | Domyślnie | Opis |
|-----------|------|----------|---------|-------------|
| file | file | Tak | - | plik PDF (wieloczęściowy), zakodowany do 512 MiB; nadal obowiązuje niższy limit przesyłania przez operatora |
| quality | string | NIE | Dynamiczny | Poziom jakości OCR: `fast`, `balanced` lub `best` |
| language | string | Nie | `"auto"` | Język dokumentu: `auto`, `en`, `de`, `fr`, `es`, `zh`, `ja`, `ko`, `ar`. Fast nie obsługuje `ko` ani `ar`. |
| pages | string | Nie | `"all"` | Wybór stron, np. `"all"`, `"1-3"`, `"1,3,5"` |
| enhance | boolean | NIE | Zależne od poziomu | Popraw lokalny kontrast przed rozpoznaniem. Fast stosuje go bezpośrednio; Zrównoważony i Najlepszy zachowują wariant tylko wtedy, gdy skalibrowana punktacja poprawia wynik. Domyślnie `true` dla `best` i `false` dla `fast`/`balanced` |
| outputFormat | string | Nie | `"text"` | Format wyjściowy: `text` zwraca transkrypcję jako zwykły tekst (`.txt`). `pdf` zwraca wybrane strony jako przeszukiwalny PDF z niewidoczną warstwą tekstu (`.pdf`). `pdf` działa na wszystkich poziomach; `balanced` i `best` wymagają dokładnego pakietu OCR z obsługą warstwy tekstowej |
| engine | string | NIE | - | Przestarzały alias zgodności. Zamiast tego użyj `quality`. `tesseract` mapuje do `fast`; starsza wartość `paddleocr` jest odwzorowywana na `balanced`, ale nie ładuje PaddlePaddle |

Gdy pominięto `quality` i `engine`, SnapOtter wybiera najlepszy dostępny poziom w kolejności `best`, `balanced`, `fast`. Dla języka koreańskiego i arabskiego nigdy nie wybiera `fast`; używa `best`, następnie `balanced`, albo zwraca błąd instalacji lub zgodności dokładnego środowiska.

## Przykładowe żądanie {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/ocr-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@scanned.pdf" \
  -F 'settings={"quality": "best", "language": "en", "pages": "1-5", "enhance": true}'
```

Aby otrzymać przeszukiwalny PDF zamiast tekstu, ustaw `outputFormat` na `pdf`. Ten przykład używa wbudowanego poziomu `fast`:

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/ocr-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@scanned.pdf" \
  -F 'settings={"quality": "fast", "language": "en", "outputFormat": "pdf"}'
```

## Przykładowa odpowiedź {#example-response}

Zwraca `202 Accepted`. Śledź postęp przez SSE pod `/api/v1/jobs/{jobId}/progress`.

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

## Uwagi {#notes}

- Akceptowany format wejściowy: `.pdf`.
- `fast` jest wbudowany i dodaje około 25 MiB do oficjalnego obrazu. `balanced` i `best` wymagają opcjonalnego, dokładnego pakietu OCR (około 208-234 MiB do pobrania i 409-488 MiB zainstalowanego, w zależności od celu).
- Szybki OCR obsługuje `auto`, `en`, `de`, `es`, `fr`, `zh` i `ja`, ale nie język koreański (`ko`) ani arabski (`ar`). Koreański i arabski wymagają dokładnego pakietu OCR i `balanced` lub `best`.
- Dokładny pakiet obsługuje Linux amd64 i arm64 i używa ONNX Runtime na CPU, w tym na hostach NVIDIA. Nieobsługiwany system otrzymuje jawny błąd zgodności i nigdy po cichu nie przechodzi na fast.
- Wyraźnie żądany poziom nigdy nie jest dyskretnie obniżany. Jeśli `balanced` lub `best` jest niedostępne, API zwraca `409` (`FEATURE_NOT_INSTALLED`) / `501` (`FEATURE_INCOMPATIBLE`). Koreański lub arabski z fast lub starszym aliasem `tesseract` jest odrzucany przed zakolejkowaniem z `FEATURE_INCOMPATIBLE` i `fast-korean-unsupported`/`fast-arabic-unsupported`.
- `outputFormat: "pdf"` działa na wszystkich poziomach. `balanced` i `best` wymagają dokładnego pakietu OCR z obsługą warstwy tekstowej: w przypadku pakietu zbudowanego przed dodaniem tej obsługi API zwraca `501` (`FEATURE_INCOMPATIBLE`, powód niezgodności `ocr-pack-update-required`) przed umieszczeniem zadania w kolejce, a rozwiązaniem jest zaktualizowanie pakietu w Settings > AI Features. Przeszukiwalny PDF zawiera tylko wybrane strony, a jego łączny rozmiar jest ograniczony do 64 MiB.
- Strony PDF są rasteryzowane w wysokiej rozdzielczości przed OCR. `best` obsługuje modele średniej wielkości PP-OCRv6 o wyższej dokładności i ocenia warianty orientacji i ulepszeń, poprawiając rozpoznawanie kosztem szybkości.
- Ustawienie języka `auto` umożliwia rozpoznawanie w obrębie obsługiwanego zestawu skryptów; wyraźna wskazówka może poprawić wyniki w przypadku znanego języka dokumentu.
- Możesz wskazać konkretne strony za pomocą zakresów (`"1-3"`), list rozdzielonych przecinkami (`"1,3,5"`) lub `"all"` dla każdej strony.
- Żądanie może objąć maksymalnie `MAX_OCR_PDF_PAGES` stron (domyślnie 50; ustaw zmienną serwera na 0, aby nie mieć limitu stron). Rasteryzowane dane tymczasowe są ograniczone do 512 MiB, a zagregowana odpowiedź UTF-8 OCR jest ograniczona do 1 000 000 bajtów; zadania przekraczające limit kończą się niepowodzeniem zamiast zwracać częściowy tekst.
- W przypadku plików PDF, które już zawierają zaznaczalny tekst, rozważ użycie szybszego narzędzia [PDF to Text](./pdf-to-text).
