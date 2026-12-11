---
description: "Ställ in eller kontrollera utskriftsupplösningen (DPI) för en bild."
i18n_source_hash: 4c0dd13b499a
i18n_provenance: machine
i18n_output_hash: 62f8311b5e98
i18n_hash_version: 2
---

# Ställ in bildens DPI {#image-dpi}

Ställ in den utskriftsupplösning som lagras i en bild, eller beräkna om pixlarna så att den fysiska storleken blir densamma vid en ny upplösning. Svaret rapporterar också den täthet som filen hade före ändringen.

## API-slutpunkt {#api-endpoint}

`POST /api/v1/tools/image/image-dpi`

Tar emot multipart-formulärdata med en bildfil och ett JSON-fält `settings`.

## Parametrar {#parameters}

| Parameter | Typ | Obligatorisk | Standard | Beskrivning |
|-----------|------|----------|---------|-------------|
| dpi | integer | Nej | `300` | Utskriftsupplösning i punkter per tum (1-2400) |
| mode | string | Nej | `"metadataOnly"` | `metadataOnly` ändrar bara taggen; `resample` skalar pixlarna så att utskriftsstorleken förblir densamma |

### Lägen {#modes}

- `metadataOnly` skriver en ny tätthetstagg och rör inga pixlar. Utskriftsstorleken ändras, men inte antalet pixlar.
- `resample` skalar pixlarna för att behålla den fysiska storleken vid den nya upplösningen. Om indata saknar täthet finns det ingen fysisk storlek att bevara, så verktyget skriver taggen utan att beräkna om.

En JPEG på 3000 x 2000 med taggen 72 DPI skrivs ut i 41,7 x 27,8 tum. Att beräkna om den till 300 DPI skulle kräva 12 500 x 8 333 pixlar, vilket överskrider gränsen på 67 108 864 pixlar, så det användbara hållet är nedåt. Att beräkna om filen till 36 DPI ger 1 500 x 1 000 pixlar och behåller samma utskriftsstorlek.

PNG, JPEG och TIFF lagrar en täthet. WebP, GIF, AVIF och JXL tappar värdet tyst, så verktyget avvisar dem med `DPI_UNSUPPORTED_FORMAT`.

En TIFF med flera sidor behåller alla sidor i läget `metadataOnly`. `resample` avvisas för en sidstapel eftersom tätthetstaggen är global, och begäran misslyckas med `INVALID_SETTINGS`.

En animerad APNG avvisas eftersom en ändring av tätheten skulle platta ut animeringen till en enda bildruta. Konvertera den till en stillbilds-PNG först.

## Exempelbegäran {#example-request}

Ställ in taggen på 300 DPI utan att röra pixlarna:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/image-dpi \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"dpi": 300, "mode": "metadataOnly"}'
```

## Exempelsvar {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 2460000,
  "inputDpi": 72,
  "dpi": 300,
  "resampled": false,
  "width": 3000,
  "height": 2000,
  "sourceWidth": 3000,
  "sourceHeight": 2000
}
```

- `inputDpi` är `null` när indata saknade täthet.
- `resampled` är `true` bara när `mode` var `resample` och pixlarna skalades.

## Anteckningar {#notes}

- `metadataOnly` är det säkra standardvalet: det ändrar aldrig pixlar och komprimerar aldrig om bilden.
- Omberäkningen respekterar också gränsen på 16 383 pixlar per sida och gränsen för utdatapixlar, och misslyckas med `RESULT_TOO_LARGE` när den skalade bilden skulle överskrida någon av dem.
- Den maximala tätheten är 2400 DPI.
- Utdata behåller indataformatet.
