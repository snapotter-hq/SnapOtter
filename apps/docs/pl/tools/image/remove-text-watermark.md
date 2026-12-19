---
description: "Usuwaj tekstowe znaki wodne z obrazów automatycznie, ze stałych obszarów zapisanych jako preset lub przez wykrywanie tekstu za pomocą OCR, a następnie wypełniaj lukę inpaintingiem LaMa."
i18n_source_hash: 3d32ce063caa
i18n_provenance: human
i18n_output_hash: 52e3c111d951
i18n_hash_version: 2
---

# Usuń tekstowy znak wodny {#remove-text-watermark}

Samo buduje maskę wymazywania i wypełnia ją tym samym inpaintingiem LaMa, którego używa Wymazywanie obiektów. Nie trzeba niczego malować ręcznie, więc narzędzie działa na całej partii i przez API.

Są dwa sposoby wskazania, gdzie jest znak wodny, i można je łączyć:

- **Stałe obszary.** Prostokąt podany jako ułamki obrazu, na przykład prawy dolny róg. Ten sam obszar skaluje się do każdego rozmiaru zdjęcia, więc jeden zapisany preset obsługuje dostawcę, którego znak wodny zawsze leży w tym samym miejscu.
- **Wykrywanie.** OCR znajduje tekst i tylko ten tekst jest wymazywany. Gdy ustawiono obszary, wykrywanie pozostaje w ich granicach, dzięki czemu omija etykiety produktów w innych miejscach kadru.

## Punkt końcowy API {#api-endpoint}

`POST /api/v1/tools/image/remove-text-watermark`

**Przetwarzanie:** asynchroniczne (zwraca 202, stan sprawdzaj przez SSE pod `/api/v1/jobs/{jobId}/progress`)

**Pakiet modelu:** `object-eraser-colorize` (1-2 GB), wymagany. Detektory `balanced` i `best` potrzebują też pakietu `ocr`. Detektor `fast` korzysta z Tesseract dostarczanego w obrazie.

## Parametry {#parameters}

| Parametr | Typ | Wymagany | Domyślnie | Opis |
|-----------|------|----------|---------|-------------|
| file | file | Tak | - | Plik obrazu (multipart) |
| regions | array | Nie | `[]` | Do 8 prostokątów `{x, y, width, height}`, każdy jako ułamek od 0 do 1 obrazu, liczony od lewego górnego rogu. Wymagane, chyba że włączono `detect` |
| detect | boolean | Nie | `false` | `false` wymazuje obszary tak, jak narysowano. `true` znajduje tekst za pomocą OCR i wymazuje tylko jego, w obrębie obszarów, jeśli jakieś podano |
| sensitivity | integer | Nie | `50` | 0-100. Wyższa wartość wymazuje też tekst, którego detektor jest mniej pewny. Dotyczy detektora `fast`, który zwraca pewność dla każdego słowa |
| padding | integer | Nie | `20` | 0-100. Procent wysokości każdego pola tekstu dodawany z każdej strony przed wymazaniem, aby objąć miękkie krawędzie i antyaliasing |
| detector | string | Nie | `"fast"` | `fast`, `balanced` lub `best` |
| language | string | Nie | `"en"` | `auto`, `en`, `de`, `fr`, `es`, `zh`, `ja`, `ko` lub `ar`. `fast` obsługuje `en`, `de`, `fr`, `es`, `zh` i `ja` |
| outputFormat | string | Nie | `"png"` | `png`, `jpeg`, `webp` lub `avif` |
| quality | integer | Nie | `95` | Jakość wyjściowa dla `jpeg`, `webp` i `avif` (1-100). PNG jest zawsze bezstratny |

## Przykładowe żądanie {#example-request}

Stały znak wodny w prawym dolnym rogu każdego zdjęcia:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/remove-text-watermark \
  -F "file=@product.jpg" \
  -F 'settings={"regions":[{"x":0.6,"y":0.85,"width":0.4,"height":0.15}],"outputFormat":"jpeg"}'
```

Wykrywanie ograniczone do dolnego paska:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/remove-text-watermark \
  -F "file=@product.jpg" \
  -F 'settings={"detect":true,"sensitivity":70,"regions":[{"x":0,"y":0.8,"width":1,"height":0.2}]}'
```

## Odpowiedź {#response}

### Odpowiedź początkowa (202 Accepted) {#initial-response-202-accepted}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

### Wynik końcowy (przez SSE) {#final-result-via-sse}

```json
{
  "phase": "complete",
  "percent": 100,
  "result": {
    "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "downloadUrl": "/api/v1/download/{jobId}/product_erased.jpg",
    "originalSize": 1800000,
    "processedSize": 640000
  }
}
```

## Presety i partie {#presets-and-batches}

Na stronie narzędzia **Presety** zapisują obszary i wszystkie pozostałe ustawienia pod wybraną nazwą. Ponieważ obszary są ułamkami obrazu, preset utworzony na jednym zdjęciu pasuje do każdego innego rozmiaru. Dodaj kilka plików, aby uruchomić je jako partię, albo wywołuj punkt końcowy osobno dla każdego pliku z przepływu pracy, takiego jak n8n.

## Uwagi {#notes}

- Wymaga pakietu funkcji **object-eraser-colorize**. Jeśli nie jest zainstalowany, zwraca `409` z kodem `FEATURE_NOT_INSTALLED`. `balanced` i `best` zwracają `503`, gdy brakuje pakietu OCR.
- Gdy wykrywanie nie znajdzie tekstu, obraz wraca bez zmian, a w wyniku pojawia się `warning`.
- Wykryte pole liczy się jako leżące w regionie, gdy co najmniej połowa jego powierzchni znajduje się wewnątrz. Słowo przecinające krawędź regionu jest uwzględniane, jeśli większa jego część leży w środku.
- Wykrywanie czyta cały obraz raz, a dopiero potem filtruje według obszarów. Bardzo blade lub mocno stylizowane znaki wodne mogą umknąć OCR, więc w ich przypadku obniż próg czułości (zwiększ `sensitivity`) lub użyj stałych obszarów.
- Animowane pliki GIF, WebP i APNG oraz wielostronicowe TIFF są odrzucane z `400` i kodem `MULTI_FRAME_UNSUPPORTED`. Najpierw podziel plik na osobne obrazy.
- Używa szybkiego inpaintingu LaMa. Tryb dyfuzyjny wysokiej jakości z Wymazywania obiektów nie jest tu dostępny.
