---
description: "Vul balken met een vervaagde kopie van de video."
i18n_source_hash: e63392321f5e
i18n_provenance: machine
i18n_output_hash: 792762d7f08a
i18n_hash_version: 2
---

# Wazige opvulling {#blur-pad}

Pas een video in een doelbeeldverhouding door het opvulgebied te vullen met een vervaagde, geschaalde kopie van de video in plaats van balken in een effen kleur.

## API-endpoint {#api-endpoint}

`POST /api/v1/tools/video/blur-pad`

Accepteert multipart-formuliergegevens met een videobestand en een JSON-veld `settings`.

## Parameters {#parameters}

| Parameter | Type | Vereist | Standaard | Beschrijving |
|-----------|------|----------|---------|-------------|
| target | string | Nee | `"16:9"` | Doelbeeldverhouding: `16:9`, `9:16`, `1:1`, `4:3`, `3:4` |
| blur | number | Nee | `20` | Gaussische vervaging-sigma voor de achtergrond (2-50) |

## Voorbeeldverzoek {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/blur-pad \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"target": "16:9", "blur": 30}'
```

## Voorbeeldantwoord {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip.mp4",
  "originalSize": 12500000,
  "processedSize": 14100000
}
```

## Opmerkingen {#notes}

- Hogere vervagingswaarden produceren een zachtere, abstractere achtergrond. Lagere waarden houden meer detail zichtbaar.
- Als de bron al overeenkomt met de doelverhouding, zijn er geen balken te vullen en behoudt de uitvoer de afmetingen van de bron.
- Gebruik voor opvulling in een effen kleur in plaats daarvan het hulpmiddel Aspect Pad.
