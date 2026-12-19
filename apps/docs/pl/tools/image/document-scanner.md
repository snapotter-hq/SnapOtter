---
description: "Znajdź krawędź strony na zdjęciu, popraw perspektywę i zapisz stronę jako płaski skan."
i18n_source_hash: a85fc7398ca0
i18n_provenance: machine
i18n_output_hash: 162ed849e24e
i18n_hash_version: 2
---

# Skanuj dokument {#document-scanner}

Zamień zdjęcie strony zrobione telefonem w płaski skan. Narzędzie znajduje krawędź strony, usuwa perspektywę i zwraca stronę jako wyprostowany prostokąt. Możesz też samodzielnie ustawić cztery narożniki strony.

## Punkt końcowy API {#api-endpoint}

`POST /api/v1/tools/image/document-scanner`

Przyjmuje dane formularza multipart z plikiem obrazu oraz polem JSON `settings`.

## Parametry {#parameters}

| Parametr | Typ | Wymagany | Domyślnie | Opis |
|-----------|------|----------|---------|-------------|
| corners | array | Nie | - | Cztery narożniki strony. Każdy narożnik to obiekt `{ "x": number, "y": number }` z wartościami od 0 do 100, jako procent kadru. Jeśli nie ustawisz `corners`, narzędzie samo znajdzie krawędź strony |
| mode | string | Nie | `"color"` | Kolory wyniku: `color`, `grayscale` lub `black-white` |
| maxDimension | integer | Nie | `2400` | Najdłuższy bok skanu w pikselach (400-6000). Mniejsza strona zachowuje swój rozmiar |

### Tryby {#modes}

| Tryb | Wynik |
|------|--------|
| `color` | Zachowuje kolory zdjęcia |
| `grayscale` | Zmienia stronę na odcienie szarości |
| `black-white` | Zmienia każdy piksel na czarny lub biały. Narzędzie oblicza próg na podstawie strony, więc tekst pozostaje wyraźny na szarym lub żółtym tle |

## Przykładowe żądanie {#example-request}

Automatyczne znalezienie krawędzi strony:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/document-scanner \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@receipt.jpg" \
  -F 'settings={"mode": "black-white"}'
```

Samodzielne ustawienie narożników strony jako procent kadru:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/document-scanner \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.jpg" \
  -F 'settings={"corners": [{"x": 12, "y": 8}, {"x": 88, "y": 10}, {"x": 92, "y": 94}, {"x": 6, "y": 90}], "mode": "grayscale", "maxDimension": 3000}'
```

## Przykładowa odpowiedź {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/receipt.jpg",
  "originalSize": 3150000,
  "processedSize": 410000,
  "width": 1700,
  "height": 2400,
  "detected": true,
  "corners": [
    { "x": 0.12, "y": 0.08 },
    { "x": 0.88, "y": 0.1 },
    { "x": 0.92, "y": 0.94 },
    { "x": 0.06, "y": 0.9 }
  ]
}
```

- `width` i `height` to wymiary skanu w pikselach.
- `detected` ma wartość `true`, gdy narzędzie znalazło krawędź strony. Ma wartość `false`, gdy narzędzie nie znalazło krawędzi strony, a także gdy ustawisz `corners`.
- `corners` to narożniki użyte przez narzędzie, w kolejności: lewy górny, prawy górny, prawy dolny, lewy dolny. Wartości są ułamkami kadru od 0 do 1, a nie procentami. Aby użyć ich ponownie jako ustawienia `corners`, pomnóż każdą wartość przez 100.

## Uwagi {#notes}

- Automatyczne wykrywanie działa najlepiej, gdy strona leży na jednolitym tle o innej jasności, na przykład biała strona na ciemnym stole.
- Gdy narzędzie nie znajdzie krawędzi strony, używa całego kadru. Żądanie nie kończy się niepowodzeniem, a `detected` ma wartość `false`. Aby uzyskać lepszy wynik, ustaw `corners` samodzielnie.
- Cztery narożniki możesz podać w dowolnej kolejności. Narzędzie układa je w kolejności: lewy górny, prawy górny, prawy dolny, lewy dolny.
- Cztery narożniki muszą być różnymi punktami i tworzyć kształt wypukły. Każdy bok musi mieć co najmniej 2% kadru, a kształt musi pokrywać co najmniej 2% kadru. W przeciwnym razie żądanie kończy się błędem `400`.
- Rozmiar wyniku wynika z krawędzi strony na zdjęciu. Narzędzie zmniejsza skan, aż jego najdłuższy bok nie przekracza `maxDimension`. Narzędzie nie powiększa skanu.
- Jeśli skan ma więcej pikseli niż [`MAX_RESIZE_OUTPUT_PIXELS`](/pl/guide/configuration#env-max-resize-output-pixels), żądanie kończy się błędem `400`.
- Orientacja EXIF jest stosowana przed wykrywaniem, więc wartości narożników odnoszą się do wyprostowanego zdjęcia.
- Obszary przezroczyste stają się białe. Format wyjściowy jest taki sam jak format wejściowy.
