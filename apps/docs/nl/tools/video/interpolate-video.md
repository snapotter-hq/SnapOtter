---
description: "Verhoogt de framerate van een video door nieuwe tussenframes te genereren."
i18n_source_hash: 2c574cf3a950
i18n_provenance: machine
i18n_output_hash: 14087e881662
i18n_hash_version: 2
---

# Video interpoleren {#interpolate-video}

Verhoogt de framerate van een video door nieuwe tussenframes te genereren met bewegingsschatting. Een clip van 30 fps wordt echte 60 fps in plaats van elk frame te dupliceren. Dit kost veel CPU en is veel langzamer dan [FPS wijzigen](/nl/tools/video/change-fps).

## API-endpoint {#api-endpoint}

`POST /api/v1/tools/video/interpolate-video`

Accepteert multipart-formulierdata met een videobestand en een JSON-veld `settings`.

## Parameters {#parameters}

| Parameter | Type | Verplicht | Standaard | Beschrijving |
|-----------|------|----------|---------|-------------|
| mode | string | Nee | `fps` | `fps` zet een absolute doelframerate. `multiplier` vermenigvuldigt de bronframerate |
| fps | number | Nee | `60` | Doelframerate (1-240), gebruikt wanneer `mode` gelijk is aan `fps` |
| multiplier | number | Nee | `2` | Vermenigvuldiger voor de bronframerate, `2` of `4`, gebruikt wanneer `mode` gelijk is aan `multiplier` |
| quality | string | Nee | `standard` | `standard` of `high`. `high` verbreedt de bewegingszoektocht en kost flink meer CPU |

## Voorbeeldverzoek {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/interpolate-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"mode": "multiplier", "multiplier": 2}'
```

## Voorbeeldantwoord {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip_interpolated.mp4",
  "originalSize": 12500000,
  "processedSize": 18400000
}
```

## Opmerkingen {#notes}

- De uitvoer behoudt de container en audio van de bron. De audiotrack wordt gekopieerd, dus duur en synchronisatie blijven gelijk.
- Bewegingsschatting heeft moeite met occlusie en harde cuts, wat randen kan uitsmeren. `high` zoekt breder maar haalt dat niet weg.
- Een vermenigvuldiger vereist een leesbare bronframerate. Een bestand zonder of met een `0/0` framerate antwoordt 400 en vraagt om een doelframerate.
- Deze tool draait als lange taak. Een 1080p-clip van tien minuten op 2x kan vele minuten duren.
