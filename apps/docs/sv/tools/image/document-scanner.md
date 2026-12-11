---
description: "Hitta sidans kant i ett foto, korrigera perspektivet och spara sidan som en plan skanning."
i18n_source_hash: a85fc7398ca0
i18n_provenance: machine
i18n_output_hash: 27a87fcadac4
i18n_hash_version: 2
---

# Skanna dokument {#document-scanner}

Gör om ett mobilfoto av en sida till en plan skanning. Verktyget hittar sidans kant, tar bort perspektivet och returnerar sidan som en upprätt rektangel. Du kan också ange sidans fyra hörn själv.

## API-slutpunkt {#api-endpoint}

`POST /api/v1/tools/image/document-scanner`

Tar emot multipart-formulärdata med en bildfil och ett JSON-fält `settings`.

## Parametrar {#parameters}

| Parameter | Typ | Obligatorisk | Standard | Beskrivning |
|-----------|------|----------|---------|-------------|
| corners | array | Nej | - | Sidans fyra hörn. Varje hörn är ett objekt `{ "x": number, "y": number }` med värden från 0 till 100, i procent av bilden. Om du inte anger `corners` hittar verktyget sidans kant |
| mode | string | Nej | `"color"` | Utdatafärger: `color`, `grayscale` eller `black-white` |
| maxDimension | integer | Nej | `2400` | Skanningens längsta sida, i pixlar (400-6000). En mindre sida behåller sin storlek |

### Lägen {#modes}

| Läge | Resultat |
|------|--------|
| `color` | Behåller fotots färger |
| `grayscale` | Ändrar sidan till gråskala |
| `black-white` | Ändrar varje pixel till svart eller vitt. Verktyget beräknar tröskelvärdet utifrån sidan, så att texten förblir tydlig på en grå eller gul bakgrund |

## Exempelbegäran {#example-request}

Hitta sidans kant automatiskt:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/document-scanner \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@receipt.jpg" \
  -F 'settings={"mode": "black-white"}'
```

Ange sidans hörn själv, i procent av bilden:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/document-scanner \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.jpg" \
  -F 'settings={"corners": [{"x": 12, "y": 8}, {"x": 88, "y": 10}, {"x": 92, "y": 94}, {"x": 6, "y": 90}], "mode": "grayscale", "maxDimension": 3000}'
```

## Exempelsvar {#example-response}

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

- `width` och `height` är skanningens dimensioner, i pixlar.
- `detected` är `true` när verktyget hittade sidans kant. Det är `false` när verktyget inte hittade någon kant, och även när du anger `corners`.
- `corners` är de hörn som verktyget använde, i ordningen övre vänster, övre höger, nedre höger, nedre vänster. Värdena är andelar av bilden från 0 till 1, inte procent. Multiplicera varje värde med 100 för att använda dem igen som inställningen `corners`.

## Anteckningar {#notes}

- Automatisk identifiering fungerar bäst när sidan ligger mot en enfärgad bakgrund med en annan ljusstyrka, till exempel en vit sida på ett mörkt bord.
- När verktyget inte hittar någon kant används hela bilden. Begäran misslyckas inte, och `detected` är `false`. Ange `corners` själv för att få ett bättre resultat.
- Du kan ange de fyra hörnen i valfri ordning. Verktyget sorterar dem i ordningen övre vänster, övre höger, nedre höger, nedre vänster.
- De fyra hörnen måste vara olika punkter och bilda en konvex form. Varje sida måste vara minst 2 % av bilden, och formen måste täcka minst 2 % av bilden. Annars misslyckas begäran med ett `400`-fel.
- Utdatastorleken kommer från sidans kanter i fotot. Verktyget gör skanningen mindre tills dess längsta sida inte är större än `maxDimension`. Verktyget gör inte en skanning större.
- Om skanningen har fler pixlar än [`MAX_RESIZE_OUTPUT_PIXELS`](/sv/guide/configuration#env-max-resize-output-pixels) misslyckas begäran med ett `400`-fel.
- EXIF-orientering tillämpas före identifieringen, så hörnvärdena avser det upprätta fotot.
- Transparenta områden blir vita. Utdataformatet är detsamma som indataformatet.
