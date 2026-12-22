---
description: "Höjer bildfrekvensen i en video genom att skapa nya mellanbilder."
i18n_source_hash: 2c574cf3a950
i18n_provenance: machine
i18n_output_hash: bd6cfed6afe6
i18n_hash_version: 2
---

# Interpolera video {#interpolate-video}

Höjer bildfrekvensen i en video genom att skapa mellanbilder med rörelseuppskattning. Ett klipp på 30 fps blir äkta 60 fps i stället för att varje bild dupliceras. Det kräver mycket CPU och är betydligt långsammare än [Ändra FPS](/sv/tools/video/change-fps).

## API-slutpunkt {#api-endpoint}

`POST /api/v1/tools/video/interpolate-video`

Tar emot multipart-data med en videofil och ett JSON-fält `settings`.

## Parametrar {#parameters}

| Parameter | Typ | Krävs | Standard | Beskrivning |
|-----------|------|----------|---------|-------------|
| mode | string | Nej | `fps` | `fps` anger en absolut målbildfrekvens. `multiplier` multiplicerar källans bildfrekvens |
| fps | number | Nej | `60` | Målbildfrekvens (1-240), används när `mode` är `fps` |
| multiplier | number | Nej | `2` | Multiplikator för källans bildfrekvens, `2` eller `4`, används när `mode` är `multiplier` |
| quality | string | Nej | `standard` | `standard` eller `high`. `high` vidgar rörelsesökningen och kostar betydligt mer CPU |

## Exempelbegäran {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/interpolate-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"mode": "multiplier", "multiplier": 2}'
```

## Exempelsvar {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip_interpolated.mp4",
  "originalSize": 12500000,
  "processedSize": 18400000
}
```

## Anteckningar {#notes}

- Utdata behåller källans container och ljud. Ljudspåret kopieras, så dess längd och synk ändras inte.
- Rörelseuppskattning har svårt med ocklusion och hårda klipp, vilket kan sudda kanter. `high` söker bredare men tar inte bort det.
- En multiplikator kräver en läsbar källbildfrekvens. En fil utan eller med `0/0` bildfrekvens svarar 400 och ber om en målbildfrekvens.
- Det här verktyget körs som ett långt jobb. Ett tio minuter långt 1080p-klipp på 2x kan ta många minuter.
