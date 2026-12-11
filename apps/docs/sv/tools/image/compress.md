---
description: "Minska bildfilstorleken efter kvalitetsnivå eller till en målfilstorlek."
i18n_source_hash: 83bbc6cba054
i18n_provenance: human
i18n_output_hash: a2b3d6ddf71f
i18n_hash_version: 2
---

# Komprimera bild {#compress}

Minska bildfilstorleken genom att ange en kvalitetsnivå eller en målfilstorlek i kilobyte. Verktyget använder iterativ binärsökning för att träffa storleksmål exakt.

Målstorlekar räknar 1 KB som 1000 byte, precis som uppladdningsformulär gör, så ett mål på 20 KB returnerar aldrig mer än 20 000 byte. Verktyget sänker kvaliteten först. Räcker inte det minskar det bilden steg för steg, och svaret innehåller då `resizedTo` med den slutliga bredden och höjden. Om inte ens det minsta steget når målet misslyckas begäran med ett meddelande som säger det.

Läget för minsta storlek fungerar åt andra hållet. Vissa uppladdningsformulär avvisar en fil som är för liten. Ställ in `mode` på `minSize` och `minSizeKb` på golvet: verktyget behåller en fil som redan klarar det, höjer kvaliteten härnäst, skalar sedan upp inom dimensionsgränserna och fyller slutligen ut en JPEG med ett kommentarssegment. Svaret rapporterar `minSizeAlreadyAbove` när indata redan var tillräckligt stor, `minSizeUpscaledTo` när bilden skalades upp och `minSizePadded` när den fylldes ut.

## API-slutpunkt {#api-endpoint}

`POST /api/v1/tools/image/compress`

Tar emot multipart-formulärdata med en bildfil och ett JSON-fält `settings`.

## Parametrar {#parameters}

| Parameter | Typ | Obligatorisk | Standard | Beskrivning |
|-----------|------|----------|---------|-------------|
| mode | string | Nej | `"quality"` | Komprimeringsläge: `quality`, `targetSize` eller `minSize` |
| quality | number | Nej | `80` | Kvalitetsnivå (1-100). Används när läget är `quality`. |
| targetSizeKb | number | Nej | - | Målfilstorlek i kilobyte. Används när läget är `targetSize`. |
| minSizeKb | number | Nej | - | Lägsta filstorlek i KB (1 KB = 1000 byte). Krävs när läget är `minSize`. |

## Exempelbegäran {#example-request}

Komprimera till kvalitet 60:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/compress \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"mode": "quality", "quality": 60}'
```

Komprimera till målstorlek 200 KB:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/compress \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"mode": "targetSize", "targetSizeKb": 200}'
```

## Exempelsvar {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 204800
}
```

## Anteckningar {#notes}

- I läget `quality` ger lägre värden mindre filer med fler komprimeringsartefakter. Värdet 80 är ett bra standardval för webbanvändning.
- I läget `targetSize` utför motorn iterativ komprimering för att komma så nära målet som möjligt utan att överskrida det.
- I läget `minSize` höjer verktyget filen till minst `minSizeKb`. En fil som redan ligger på eller över golvet returneras oförändrad. Om ingen inställning kan nå golvet misslyckas begäran med `MIN_SIZE_UNREACHABLE`.
- Utdataformatet matchar indataformatet. Komprimeringen tillämpas på formatets inbyggda kodning (t.ex. JPEG-kvalitet för JPEG-filer, WebP-kvalitet för WebP-filer).
- Om standardkvaliteten (80) är godtagbar kan du utelämna parametern `quality` helt.
