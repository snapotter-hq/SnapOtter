---
description: "Ta permanent bort text, eller valfritt ritat område, från en PDF (verifierad äkta redigering)."
i18n_source_hash: 786c1fd9f36e
i18n_provenance: machine
i18n_output_hash: 2f0a9bffcb20
i18n_hash_version: 2
---

# Maskera PDF {#redact-pdf}

Ta permanent bort angiven text, eller valfri region på en sida som du markerar, från en PDF med verifierad äkta redigering. Det redigerade innehållet tas helt bort från filen, det täcks inte bara över med en svart ruta.

I appen klickar du på **Draw areas** för att öppna sidorna och dra rutor över allt som ska bort: text, bilder, skannat innehåll, signaturer. Dra en ruta för att flytta den, eller dess hörn för att ändra storleken. Markerade områden gäller en fil i taget.

## API-slutpunkt {#api-endpoint}

`POST /api/v1/tools/pdf/redact-pdf`

Tar emot multipart-formulärdata med en PDF-fil och ett JSON-fält `settings`.

## Parametrar {#parameters}

| Parameter | Typ | Obligatorisk | Standard | Beskrivning |
|-----------|------|----------|---------|-------------|
| terms | string[] | En av `terms` eller `areas` | `[]` | Textsträngar att redigera bort (upp till 50 termer, var och en upp till 200 tecken) |
| areas | object[] | En av `terms` eller `areas` | `[]` | Regioner att redigera bort, upp till 200. Varje region är `{page, x, y, w, h}`: `page` är 0-baserad, och `x`, `y`, `w`, `h` är bråkdelar av sidan som den visas (origo uppe till vänster, med sidrotation och beskärningsruta tillämpade) |
| fill | string | Nej | `"black"` | Färgen på rutan som lämnas kvar: `black` eller `white` |
| caseSensitive | boolean | Nej | `false` | Om matchningen är skiftlägeskänslig |

## Exempelbegäran {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/redact-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"terms": ["John Doe", "555-0123"], "caseSensitive": false}'
```

Svärta över en region med position (här en ruta nära överkanten av sida 1):

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/redact-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"areas": [{"page": 0, "x": 0.1, "y": 0.08, "w": 0.35, "h": 0.04}], "fill": "black"}'
```

## Exempelsvar {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract.pdf",
  "originalSize": 245000,
  "processedSize": 243000,
  "found": 7,
  "areas": 1
}
```

## Anteckningar {#notes}

- Godkänt indataformat: `.pdf`.
- Detta är ett snabbt (synkront) verktyg som returnerar resultatet direkt.
- Detta utför äkta redigering: matchad text tas bort från PDF-filens innehållsström, den döljs inte bara visuellt.
- Fältet `found` i svaret anger hur många förekomster av termer som redigerades bort; `areas` är hur många regioner som tillämpades.
- Text och bilder under en region tas bort: text i området raderas från sidan och bildpixlar där görs tomma. Resultatet öppnas på nytt och kontrolleras, och begäran misslyckas om någon text i en region fortfarande går att extrahera.
- Du kan redigera bort upp till 50 termer och 200 områden i en enda begäran. En begäran behöver minst en av de två.
