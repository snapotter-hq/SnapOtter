---
description: "Extrahera bilderna en PDF bäddar in i deras ursprungliga upplösning."
i18n_source_hash: 693018f3567b
i18n_provenance: machine
i18n_output_hash: 2e504e05e41f
i18n_hash_version: 2
---

# Extrahera bilder från PDF {#extract-pdf-images}

Plocka ut bildobjekten som lagras i en PDF som separata bildfiler, i den upplösning utgivaren bäddade in dem. Det skiljer sig från [PDF till bild](/sv/tools/pdf/pdf-to-image): det verktyget rasteriserar hela sidor vid ett DPI du väljer, medan detta returnerar originalbilderna och lämnar sidlayouten bakom sig.

## API-slutpunkt {#api-endpoint}

`POST /api/v1/tools/pdf/extract-pdf-images`

Tar emot multipart-formulärdata med en PDF-fil och ett valfritt JSON-fält `settings`.

## Parametrar {#parameters}

| Parameter | Typ | Obligatorisk | Standard | Beskrivning |
|-----------|------|----------|---------|-------------|
| pages | string | Nej | `"all"` | Sidor att läsa: `all` eller en lista som `1-3, 5, 8-10` |
| minSize | integer | Nej | `0` | Hoppar över bilder som är smalare eller lägre än detta antal pixlar (0-16383). 0 behåller alla storlekar |
| format | string | Nej | `"original"` | `original` behåller byte som sparats i PDF:en. `png` eller `jpg` kodar om varje bild |

## Exempel på förfrågan {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/extract-pdf-images \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@report.pdf" \
  -F 'settings={"minSize": 64}'
```

## Exempel på svar {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/report_images.zip",
  "originalSize": 2400000,
  "processedSize": 810000,
  "count": 3,
  "pages": 4,
  "format": "original",
  "images": [
    { "page": 1, "name": "page-1-img-1.jpg", "width": 1600, "height": 1200, "size": 420000, "ext": "jpg" }
  ],
  "skippedSmall": 2,
  "skippedLarge": 0,
  "duplicates": 1
}
```

## Anteckningar {#notes}

- En bild är ofta flera bildobjekt i filen, eftersom en mjuk mask (transparens) är ett andra objekt. Masker slås samman med bildens alfakanal, så varje synlig bild kommer ut en gång.
- En bild som placerats på flera sidor extraheras en gång. `duplicates` räknar de överhoppade upprepningarna.
- `original` behåller utgivarens byte när de är användbara för sig. CMYK-strömmar, indexerad färg, mjuka masker och strömformat som en visare inte kan öppna avkodas och skrivs som PNG.
- Utdata är en ZIP när mer än en bild extraheras. En enda bild kommer tillbaka som den bildfilen.
- Varje bild är begränsad till 100 megapixlar, och en körning stannar vid 1000 bilder eller 512 MB bilddata.
- Verktyget behöver PyMuPDF i serveravbildningen. Det följer med den officiella avbildningen, och API:et svarar `503 ENGINE_UNAVAILABLE` när ett eget bygge utelämnar det.
