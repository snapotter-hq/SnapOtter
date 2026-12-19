---
description: "Stel de afdrukresolutie (DPI) van een afbeelding in of controleer deze."
i18n_source_hash: 4c0dd13b499a
i18n_provenance: machine
i18n_output_hash: ade53034d951
i18n_hash_version: 2
---

# Afbeeldings-DPI instellen {#image-dpi}

Stel de in een afbeelding opgeslagen afdrukresolutie in, of herbereken de pixels zodat de fysieke grootte bij een nieuwe resolutie gelijk blijft. De respons meldt ook de dichtheid die het bestand vóór de wijziging had.

## API-eindpunt {#api-endpoint}

`POST /api/v1/tools/image/image-dpi`

Accepteert multipart-formuliergegevens met een afbeeldingsbestand en een JSON-veld `settings`.

## Parameters {#parameters}

| Parameter | Type | Vereist | Standaard | Beschrijving |
|-----------|------|----------|---------|-------------|
| dpi | integer | Nee | `300` | Afdrukresolutie in dots per inch (1-2400) |
| mode | string | Nee | `"metadataOnly"` | `metadataOnly` wijzigt alleen de tag; `resample` schaalt de pixels zodat het afdrukformaat gelijk blijft |

### Modi {#modes}

- `metadataOnly` schrijft een nieuwe dichtheidstag en laat alle pixels ongemoeid. Het afdrukformaat verandert, het aantal pixels niet.
- `resample` schaalt de pixels om de fysieke grootte bij de nieuwe resolutie te behouden. Heeft de invoer geen dichtheid, dan is er geen fysieke grootte om te behouden, en schrijft de tool de tag zonder opnieuw te berekenen.

Een JPEG van 3000 x 2000 met de tag 72 DPI wordt afgedrukt op 41,7 x 27,8 inch. Herberekenen naar 300 DPI zou 12.500 x 8.333 pixels vragen, boven de limiet van 67.108.864 pixels, dus alleen de richting omlaag is bruikbaar. Dat bestand herberekenen naar 36 DPI geeft 1.500 x 1.000 pixels en behoudt hetzelfde afdrukformaat.

PNG, JPEG en TIFF slaan een dichtheid op. WebP, GIF, AVIF en JXL laten de waarde stilzwijgend vallen, dus de tool weigert ze met `DPI_UNSUPPORTED_FORMAT`.

Een TIFF met meerdere pagina's behoudt alle pagina's in de modus `metadataOnly`. `resample` wordt voor een paginastapel geweigerd omdat de dichtheidstag globaal is, en het verzoek mislukt met `INVALID_SETTINGS`.

Een geanimeerde APNG wordt geweigerd omdat het wijzigen van de dichtheid de animatie tot één frame zou platdrukken. Converteer het eerst naar een stilstaande PNG.

## Voorbeeldverzoek {#example-request}

Stel de tag in op 300 DPI zonder de pixels aan te raken:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/image-dpi \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"dpi": 300, "mode": "metadataOnly"}'
```

## Voorbeeldantwoord {#example-response}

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

- `inputDpi` is `null` wanneer de invoer geen dichtheid had.
- `resampled` is `true` alleen wanneer `mode` gelijk was aan `resample` en de pixels zijn geschaald.

## Opmerkingen {#notes}

- `metadataOnly` is de veilige standaard: het wijzigt nooit pixels en comprimeert de afbeelding nooit opnieuw.
- Herberekenen respecteert ook de limiet van 16.383 pixels per zijde en de limiet voor uitvoerpixels, en mislukt met `RESULT_TOO_LARGE` als de geschaalde afbeelding een van beide zou overschrijden.
- De maximale dichtheid is 2400 DPI.
- De uitvoer behoudt het invoerformaat.
