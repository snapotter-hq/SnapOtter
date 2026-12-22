---
description: "Draai afbeeldingen onder elke hoek en spiegel ze horizontaal of verticaal."
i18n_source_hash: acd7099eef06
i18n_provenance: human
i18n_output_hash: 55e9f8fe05ba
i18n_hash_version: 2
---

# Afbeelding draaien & spiegelen {#rotate-flip}

Draai afbeeldingen onder een willekeurige hoek en/of spiegel ze horizontaal of verticaal. Draai- en spiegelbewerkingen kunnen in één verzoek worden gecombineerd.

## API-endpoint {#api-endpoint}

`POST /api/v1/tools/image/rotate`

Accepteert multipart form data met een afbeeldingsbestand en een JSON `settings`-veld.

## Parameters {#parameters}

| Parameter | Type | Vereist | Standaard | Beschrijving |
|-----------|------|----------|---------|-------------|
| angle | number | Nee | `0` | Draaihoek in graden (met de klok mee). Accepteert elke numerieke waarde. |
| horizontal | boolean | Nee | `false` | De afbeelding horizontaal spiegelen |
| vertical | boolean | Nee | `false` | De afbeelding verticaal spiegelen |
| transparent | boolean | Nee | `false` | Vul de hoeken die een draaiing over een hoek die geen veelvoud van 90 graden is toevoegt met transparantie. Alleen PNG-, WebP-, AVIF-, TIFF- en JXL-uitvoer kan een alfakanaal opslaan; JPEG en GIF blijven dekkend zwart. Een expliciet ingestelde achtergrondkleur heeft nog steeds voorrang. |

## Voorbeeldverzoek {#example-request}

90 graden met de klok mee draaien:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/rotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"angle": 90}'
```

Horizontaal spiegelen:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/rotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"horizontal": true}'
```

Draaien en spiegelen samen:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/rotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"angle": 45, "vertical": true}'
```

## Voorbeeldantwoord {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 2480000
}
```

## Opmerkingen {#notes}

- De draaiing wordt eerst toegepast, daarna de spiegelbewerkingen.
- Draaiingen die geen veelvoud van 90 graden zijn (bijv. 45 graden) vergroten het canvas om de gedraaide afbeelding te laten passen. De blootgelegde hoeken zijn transparant wanneer `transparent` true is en het uitvoerformaat alfa ondersteunt (PNG, WebP, AVIF, TIFF, JXL); JPEG en GIF behouden de dekkend zwarte hoeken.
- Veelgebruikte waarden: 90, 180, 270 voor kwartslagdraaiingen.
- EXIF-oriëntatie wordt automatisch toegepast voordat er verwerkt wordt, dus de draaiing is relatief ten opzichte van de visuele oriëntatie.
