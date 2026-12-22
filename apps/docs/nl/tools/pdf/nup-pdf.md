---
description: "Rangschik meerdere PDF-pagina's per vel (2-up, 4-up, enz.)."
i18n_source_hash: 1035309b73d7
i18n_provenance: human
i18n_output_hash: 9ab8fb60610b
i18n_hash_version: 2
---

# Pagina's per vel (N-up) {#n-up-pdf}

Rangschik meerdere pagina's per vel om papier te besparen bij het afdrukken, zoals 2-up- of 4-up-indelingen.

## API-endpoint {#api-endpoint}

`POST /api/v1/tools/pdf/nup-pdf`

Accepteert multipart-formuliergegevens met een PDF-bestand en een JSON-veld `settings`.

## Parameters {#parameters}

| Parameter | Type | Vereist | Standaard | Beschrijving |
|-----------|------|----------|---------|-------------|
| perSheet | integer | Nee | `2` | Pagina's per vel: `2`, `3`, `4`, `8`, `9`, `12`, of `16` |
| border | boolean | Nee | `true` | Tekent een kader rond elke pagina. Zet op `false` om af te drukken zonder de lijnen tussen pagina's |
| margin | number | Nee | `0` | Ruimte rond elke gerangschikte pagina, in punten (0-72). `0` behoudt de standaardindeling |

## Voorbeeldverzoek {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/nup-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@document.pdf" \
  -F 'settings={"perSheet": 4}'
```

## Voorbeeldantwoord {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/document.pdf",
  "originalSize": 2450000,
  "processedSize": 2300000
}
```

## Opmerkingen {#notes}

- Pagina's worden in leesvolgorde gerangschikt (van links naar rechts, van boven naar beneden).
- De uitvoerpaginagrootte komt overeen met het origineel; individuele pagina's worden verkleind om in het raster te passen.
- Een document van 20 pagina's met `perSheet: 4` produceert een uitvoer van 5 pagina's.
- Stel `"border": false` in om het kader rond elke gerangschikte pagina weg te laten.
- `margin` voegt ruimte toe rond elke pagina op het vel, in punten. Eén punt is 1/72 inch, dus `18` laat een tussenruimte van een kwart inch. De waarde is begrensd op 72 punten.
