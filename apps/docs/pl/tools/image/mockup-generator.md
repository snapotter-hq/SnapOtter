---
description: "Umieść projekt na szablonie telefonu, laptopa, plakatu, kubka lub koszulki z deformacją perspektywiczną albo na własnym obrazie szablonu."
i18n_source_hash: fd56c74fd8d0
i18n_provenance: machine
i18n_output_hash: e2978afbdec7
i18n_hash_version: 2
---

# Generator makiet {#mockup-generator}

Umieść projekt na szablonie produktu. Projekt jest deformowany na ekran lub obszar nadruku szablonu za pomocą transformacji perspektywicznej, a następnie składany z opcjonalnym cieniem i tłem. Wbudowane szablony obejmują telefony, tablety, laptopy, monitor, plakaty, kubek i koszulkę. Tryb custom przyjmuje własny obraz szablonu i cztery rogi obszaru nadruku.

## Punkt końcowy API {#api-endpoint}

`POST /api/v1/tools/image/mockup-generator`

Przyjmuje dane multipart form z jednym plikiem obrazu (projekt) i polem JSON `settings`. W trybie custom wyślij dwa pliki obrazów: najpierw projekt, potem obraz szablonu.

## Parametry {#parameters}

| Parametr | Typ | Wymagany | Domyślnie | Opis |
|-----------|------|----------|---------|-------------|
| template | string | Nie | `"iphone"` | Identyfikator wbudowanego szablonu lub `"custom"` |
| customCorners | array | Nie | prostokąt z marginesem 10% | Cztery punkty `{x, y}`, każda wartość 0-1, jako ułamki obrazu szablonu, zgodnie z ruchem wskazówek zegara od lewego górnego. Tylko tryb custom |
| fit | string | Nie | `"cover"` | Sposób wypełnienia obszaru nadruku przez projekt: `cover`, `contain` lub `stretch` |
| backgroundType | string | Nie | `"transparent"` | `transparent`, `solid`, `linear-gradient` lub `radial-gradient` |
| backgroundColor | string | Nie | `"#f3f4f6"` | Kolor szesnastkowy dla jednolitego tła |
| gradientStops | array | Nie | fioletowy gradient | Dwa lub więcej punktów `{color, position}` (pozycja 0-100) |
| gradientAngle | number | Nie | `135` | Kąt gradientu liniowego (0-360) |
| padding | integer | Nie | `0` | Odstęp wokół makiety w pikselach (0-256) |
| shadowPreset | string | Nie | `"none"` | `none`, `subtle`, `medium` lub `dramatic` |
| outputFormat | string | Nie | `"png"` | `png`, `jpeg` lub `webp` |

Identyfikatory wbudowanych szablonów: `iphone`, `iphone-dark`, `ipad`, `ipad-dark`, `macbook`, `macbook-dark`, `phone-tilted`, `monitor`, `poster-frame`, `poster-angled`, `mug`, `tshirt`.

## Przykładowe żądanie {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/mockup-generator \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@design.png" \
  -F 'settings={"template": "phone-tilted", "backgroundType": "solid", "padding": 48, "shadowPreset": "medium"}'
```

Własny szablon:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/mockup-generator \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@design.png" \
  -F "file=@my-template.jpg" \
  -F 'settings={"template": "custom", "customCorners": [{"x":0.2,"y":0.25},{"x":0.78,"y":0.22},{"x":0.8,"y":0.7},{"x":0.19,"y":0.72}]}'
```

## Przykładowa odpowiedź {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/design-mockup.png",
  "originalSize": 48000,
  "processedSize": 210000,
  "template": "phone-tilted",
  "width": 1600,
  "height": 1600,
  "designCorners": [
    { "x": 470, "y": 300 },
    { "x": 970, "y": 240 },
    { "x": 1030, "y": 1200 },
    { "x": 420, "y": 1270 }
  ]
}
```

## Uwagi {#notes}

- `designCorners` podaje położenie czterech rogów projektu w pikselach wyjścia (lewy górny, prawy górny, prawy dolny, lewy dolny), po zastosowaniu odstępu i cienia.
- Cztery własne rogi muszą w tej kolejności tworzyć kształt wypukły. Kształt typu kokardka lub wklęsły jest odrzucany z kodem 400.
- Szablony kubka i koszulki używają płaskiego obszaru nadruku z lekkim cieniowaniem. Projekt nie owija się wokół krzywizny kubka.
- Przy `contain` niezakryta część ekranu urządzenia pozostaje czarna, a niezakryta część obszaru nadruku pokazuje produkt.
- Rozmiar wyjściowy wynika z szablonu (lub Twojego obrazu szablonu) oraz odstępu i cienia, i podlega tym samym limitom wyjścia co Zmiana rozmiaru.
