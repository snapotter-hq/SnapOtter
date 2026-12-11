---
description: "Dodawaj stylizowane nakładki tekstowe z cieniami i tłem w formie prostokąta."
i18n_source_hash: b4ee89d77bca
i18n_provenance: human
i18n_output_hash: 809aee6cbca5
i18n_hash_version: 2
---

# Nakładka tekstowa {#text-overlay}

Dodawaj stylizowany tekst do obrazów z opcjonalnym cieniem i półprzezroczystym prostokątnym tłem. Odpowiednie do tytułów, podpisów lub adnotacji na zdjęciach.

## Punkt końcowy API {#api-endpoint}

`POST /api/v1/tools/image/text-overlay`

Przyjmuje dane formularza multipart z plikiem obrazu i polem JSON `settings`.

## Parametry {#parameters}

| Parametr | Typ | Wymagany | Domyślny | Opis |
|-----------|------|----------|---------|-------------|
| text | string | Tak | - | Tekst do nałożenia. Nie ma stałego limitu długości; limitem jest rozmiar ładunku ustawień. |
| fontSize | number | Nie | `48` | Rozmiar czcionki w pikselach (8 do 200) |
| color | string | Nie | `"#FFFFFF"` | Kolor tekstu w formacie hex (`#RRGGBB`) |
| position | string | Nie | `"bottom"` | Umieszczenie: `top`, `center`, `bottom` lub `custom`, aby umieścić tekst w punkcie `x` i `y` |
| x | number | Nie | `50` | Środek bloku tekstu w poziomie jako procent szerokości obrazu (0 do 100). Używane tylko, gdy `position` ma wartość `custom` |
| y | number | Nie | `50` | Środek bloku tekstu w pionie jako procent wysokości obrazu (0 do 100). Używane tylko, gdy `position` ma wartość `custom` |
| wrap | boolean | Nie | `true` | Zawijaj długi tekst do kilku wierszy |
| maxWidth | number | Nie | `90` | Maksymalna szerokość zawiniętego wiersza jako procent szerokości obrazu (10 do 100) |
| backgroundBox | boolean | Nie | `false` | Pokaż półprzezroczysty prostokąt tła za tekstem |
| backgroundColor | string | Nie | `"#000000"` | Kolor prostokąta tła w formacie hex (`#RRGGBB`) |
| shadow | boolean | Nie | `true` | Zastosuj cień za tekstem |

## Przykładowe żądanie {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "Hello World", "fontSize": 64, "color": "#FFFFFF", "position": "bottom", "shadow": true}'
```

Umieszczony w niestandardowym położeniu, zawinięty do połowy szerokości obrazu:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "A longer caption that wraps", "fontSize": 40, "position": "custom", "x": 30, "y": 20, "maxWidth": 50}'
```

Z prostokątem tła:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "Caption", "fontSize": 36, "position": "bottom", "backgroundBox": true, "backgroundColor": "#000000"}'
```

## Przykładowa odpowiedź {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 2470000
}
```

## Uwagi {#notes}

- Przy `top`, `center` i `bottom` tekst jest wyśrodkowany w poziomie. `top` i `bottom` zachowują od krawędzi margines równy rozmiarowi czcionki.
- Przy `custom` blok jest wyśrodkowany na `x` i `y` i utrzymywany wewnątrz obrazu, jeśli się mieści.
- Zawinięte wiersze są wyśrodkowane. Pojedyncze słowo szersze niż `maxWidth` jest łamane między znakami.
- Cień rzucany używa przesunięcia 2px i rozmycia 3px przy 70% czarnej nieprzezroczystości.
- Prostokąt tła obejmuje całą szerokość obrazu przy 70% nieprzezroczystości i pokrywa blok tekstu oraz wypełnienie równe 0,4 rozmiaru czcionki powyżej i poniżej.
- Tekst jest renderowany domyślną czcionką bezszeryfową serwera.
- W animowanych plikach GIF i WebP tekst jest dodawany na każdej klatce.
- Tekst, który byłby renderowany z którymkolwiek bokiem większym niż 32767 pikseli, jest odrzucany z kodem 400. Użyj mniejszego rozmiaru czcionki lub krótszego tekstu.
- Format wyjściowy odpowiada formatowi wejściowemu. Dane wejściowe HEIC, RAW, PSD i SVG są automatycznie dekodowane przed przetwarzaniem.
