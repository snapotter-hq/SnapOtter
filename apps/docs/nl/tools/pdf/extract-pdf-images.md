---
description: "Haal de afbeeldingen uit een PDF op hun oorspronkelijke resolutie."
i18n_source_hash: 693018f3567b
i18n_provenance: machine
i18n_output_hash: ccd970fad06a
i18n_hash_version: 2
---

# Afbeeldingen uit PDF halen {#extract-pdf-images}

Haal de afbeeldingsobjecten die in een PDF zijn opgeslagen eruit als losse afbeeldingsbestanden, op de resolutie waarop de uitgever ze heeft ingesloten. Dit verschilt van [PDF naar afbeelding](/nl/tools/pdf/pdf-to-image): dat gereedschap rastert hele pagina's op een DPI die jij kiest, terwijl dit de originele afbeeldingen teruggeeft en de paginalay-out laat liggen.

## API-eindpunt {#api-endpoint}

`POST /api/v1/tools/pdf/extract-pdf-images`

Accepteert multipart-formuliergegevens met een PDF-bestand en een optioneel JSON-veld `settings`.

## Parameters {#parameters}

| Parameter | Type | Verplicht | Standaard | Beschrijving |
|-----------|------|----------|---------|-------------|
| pages | string | Nee | `"all"` | Te lezen pagina's: `all` of een lijst zoals `1-3, 5, 8-10` |
| minSize | integer | Nee | `0` | Sla afbeeldingen over die smaller of lager zijn dan dit aantal pixels (0-16383). 0 behoudt elke grootte |
| format | string | Nee | `"original"` | `original` behoudt de bytes die in de PDF zijn opgeslagen. `png` of `jpg` codeert elke afbeelding opnieuw |

## Voorbeeldverzoek {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/extract-pdf-images \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@report.pdf" \
  -F 'settings={"minSize": 64}'
```

## Voorbeeldantwoord {#example-response}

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

## Opmerkingen {#notes}

- Eén afbeelding is in het bestand vaak meerdere afbeeldingsobjecten, omdat een zachte masker (transparantie) een tweede object is. Maskers worden in het alfakanaal van de afbeelding samengevoegd, zodat elke zichtbare afbeelding één keer tevoorschijn komt.
- Een afbeelding die op meer dan één pagina staat, wordt één keer geëxtraheerd. `duplicates` telt de overgeslagen herhalingen.
- `original` behoudt de bytes van de uitgever als ze op zichzelf bruikbaar zijn. CMYK-streams, geïndexeerde kleur, zachte maskers en streamformaten die een viewer niet kan openen, worden gedecodeerd en als PNG geschreven.
- De uitvoer is een ZIP wanneer meer dan één afbeelding wordt geëxtraheerd. Een enkele afbeelding komt terug als dat afbeeldingsbestand.
- Elke afbeelding is begrensd op 100 megapixels, en een run stopt bij 1000 afbeeldingen of 512 MB afbeeldingsgegevens.
- Dit gereedschap vereist PyMuPDF in de serverimage. Het zit in de officiële image, en de API antwoordt `503 ENGINE_UNAVAILABLE` wanneer een eigen build het weglaat.
