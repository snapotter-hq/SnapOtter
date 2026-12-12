---
description: "Snijd een afbeelding bij tot een gecentreerde cirkel met transparante hoeken."
i18n_source_hash: 790a646f9af2
i18n_provenance: human
i18n_output_hash: cab3b8c4e1a5
i18n_hash_version: 2
---

# Cirkelvormig bijsnijden {#circle-crop}

Snijd een afbeelding bij tot een gecentreerde cirkel met transparante hoeken. Ondersteunt instelbare zoom, verschuiving, rand en uitvoergrootte.

## API-endpoint {#api-endpoint}

`POST /api/v1/tools/image/circle-crop`

Accepteert multipart form data met een afbeeldingsbestand en een JSON-veld `settings`.

## Parameters {#parameters}

| Parameter | Type | Vereist | Standaard | Beschrijving |
|-----------|------|----------|---------|-------------|
| zoom | number | Nee | `1` | Zoomfactor (1-5); hogere waarden snijden strakker bij |
| offsetX | number | Nee | `0.5` | Horizontale middenpositie (0-1) |
| offsetY | number | Nee | `0.5` | Verticale middenpositie (0-1) |
| borderWidth | integer | Nee | `0` | Randbreedte in pixels (0-200) |
| borderColor | string | Nee | `"#ffffff"` | Hex-kleur van de rand |
| background | string | Nee | `"transparent"` | Hoekopvulling: `"transparent"` of een hex-kleur |
| outputSize | integer | Nee | - | Uiteindelijke vierkante afmeting in pixels (16-16383). De uitvoer is ook beperkt door de uitvoerpixellimiet. |

## Voorbeeldaanvraag {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/circle-crop \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"zoom": 1.2, "borderWidth": 4, "borderColor": "#333333"}'
```

## Voorbeeldantwoord {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo_circle.png",
  "originalSize": 2450000,
  "processedSize": 185000
}
```

## Opmerkingen {#notes}

- De uitvoer is PNG (`_circle.png`) voor stilstaande beelden en geanimeerde WebP (`_circle.webp`) voor invoer met meerdere frames: beide behouden 8-bits alfa voor de transparante hoeken, terwijl WebP ook elk animatieframe behoudt (de bestandsextensie volgt het aantal frames van de invoer).
- De cirkel wordt ingeschreven binnen de kortste afmeting van de afbeelding. Gebruik `zoom` om strakker bij te snijden en `offsetX`/`offsetY` om het zichtbare gebied te verschuiven.
- Wanneer `outputSize` is opgegeven, wordt het resultaat na het bijsnijden naar die vierkante afmeting geschaald.
- HEIC-, RAW-, PSD- en SVG-invoer wordt automatisch gedecodeerd vóór de verwerking.
