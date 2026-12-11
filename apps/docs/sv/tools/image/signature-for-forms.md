---
description: "Beskär en signatur till bläcket, ställ in den exakta pixelrutan och håll den under en KB-gräns."
i18n_source_hash: 5fefbe282325
i18n_provenance: machine
i18n_output_hash: 21a581bc574c
i18n_hash_version: 2
---

# Signatur för formulär {#signature-for-forms}

Gör om ett foto eller en skanning av en signatur till en ren bild i rätt storlek för ett onlineformulär. Verktyget tröskelavgränsar skanningen i bläck och papper, tar bort den tomma marginalen, passar in bläcket i en ruta som du väljer och komprimerar resultatet under en storleksgräns.

## API-slutpunkt {#api-endpoint}

`POST /api/v1/tools/image/signature-for-forms`

Tar emot multipart-formulärdata med en bildfil och ett JSON-fält `settings`.

## Parametrar {#parameters}

| Parameter | Typ | Obligatorisk | Standard | Beskrivning |
|-----------|------|----------|---------|-------------|
| width | integer | Nej | `140` | Signaturrutans bredd i pixlar |
| height | integer | Nej | `60` | Signaturrutans höjd i pixlar |
| background | string | Nej | `"white"` | `white` behåller en ogenomskinlig vit bakgrund; `transparent` behåller bara bläcket och tvingar PNG-utdata |
| format | string | Nej | `"png"` | `png` eller `jpeg`. En genomskinlig bakgrund ger alltid PNG |
| maxSizeKb | number | Nej | `10` | Största filstorlek som verktyget får returnera, i KB (1 KB = 1000 byte), upp till 10240 |
| threshold | integer | Nej | `180` | Brytpunkt från 1 till 254. Pixlar som är mörkare räknas som bläck |

### Vad verktyget gör {#what-the-tool-does}

- Plattar ut genomskinlighet mot vitt, konverterar bilden till gråskala och tröskelavgränsar vid `threshold`.
- Hittar bläckrutan och beskär bort pappret runt omkring.
- Passar in det beskurna bläcket i rutan `width` x `height` utan att sträcka det, så att bildförhållandet bevaras. Resten av rutan förblir vit eller genomskinlig.
- Komprimerar resultatet under `maxSizeKb` utan att krympa rutan.

## Exempelbegäran {#example-request}

En genomskinlig PNG i en ruta på 140 x 60, under 10 KB:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/signature-for-forms \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@signature-scan.jpg" \
  -F 'settings={"width": 140, "height": 60, "background": "transparent", "maxSizeKb": 10}'
```

## Exempelsvar {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/signature-scan_signature.png",
  "originalSize": 1840000,
  "processedSize": 6800,
  "width": 140,
  "height": 60,
  "background": "transparent",
  "format": "png",
  "formatChanged": false,
  "maxSizeKb": 10,
  "byteSize": 6800,
  "trimmedTo": { "width": 812, "height": 304 }
}
```

- `trimmedTo` rapporterar bläckrutan innan den passades in i utdata.
- `formatChanged` är `true` när en JPEG-begäran åsidosattes till PNG av en genomskinlig bakgrund.

## Anteckningar {#notes}

- Om ingen pixel är mörk nog vid `threshold` misslyckas begäran med `NO_SIGNATURE_INK`. Höj tröskeln eller ladda upp en mörkare skanning.
- Om rutan inte kan komma under `maxSizeKb` utan att krympa misslyckas begäran med `TARGET_SIZE_UNREACHABLE`. Höj `maxSizeKb` eller använd en mindre ruta.
- En `jpeg`-begäran med `background: "transparent"` returnerar PNG och sätter `formatChanged` till `true`.
