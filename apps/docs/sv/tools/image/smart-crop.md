---
description: "Motiv-, ansikts- och entropimedveten beskärning som ramar in bilder intelligent med hjälp av Sharp och AI-ansiktsdetektering."
i18n_source_hash: 7982e2c0ccf6
i18n_provenance: machine
i18n_output_hash: ff2bd6baead4
i18n_hash_version: 2
---

# Smart beskäring {#smart-crop}

Smart motiv-, ansikts- eller trimningsbaserad beskärning. Använder Sharps strategier för uppmärksamhet/entropi och AI-ansiktsdetektering för intelligent inramning.

## API-slutpunkt {#api-endpoint}

`POST /api/v1/tools/image/smart-crop`

**Processing:** Asynkron (returnerar 202, avfråga `/api/v1/jobs/{jobId}/progress` för status via SSE)

**Model bundle:** `face-detection` (30-60 MB) - krävs endast för läget `face`

## Parametrar {#parameters}

| Parameter | Typ | Obligatorisk | Standard | Beskrivning |
|-----------|------|----------|---------|-------------|
| file | file | Ja | - | Bildfil (multipart) |
| mode | string | Nej | `"subject"` | Beskärningsläge: `subject`, `face`, `trim`. (Äldre värden `attention` och `content` mappas till `subject` och `trim`) |
| strategy | string | Nej | `"attention"` | Strategi för motivläge: `attention` eller `entropy` |
| width | integer | Nej | - | Målbredd i pixlar |
| height | integer | Nej | - | Målhöjd i pixlar |
| padding | integer | Nej | `0` | Utfyllnadsprocent runt motivet (0-50). I läget `trim` är det marginalen som behålls runt det beskurna innehållet, hämtad från originalpixlarna |
| facePreset | string | Nej | `"head-shoulders"` | Förinställning för ansiktsinramning: `closeup`, `head-shoulders`, `upper-body`, `half-body` |
| sensitivity | number | Nej | `0.5` | Känslighet för ansiktsdetektering (0-1) |
| threshold | integer | Nej | `30` | Tröskel för trimningsläge vid bakgrundsdetektering (0-255) |
| padToSquare | boolean | Nej | `false` | Fyll ut det trimmade resultatet till en kvadrat |
| padColor | string | Nej | `"#ffffff"` | Bakgrundsfärg för utfyllnad (`#rrggbb`) |
| targetSize | integer | Nej | - | Målstorlek för utfylld utdata (pixlar) |
| quality | integer | Nej | - | Utdatakvalitet (1-100) |

## Exempelbegäran {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/smart-crop \
  -F "file=@portrait.jpg" \
  -F 'settings={"mode":"face","width":1080,"height":1080,"facePreset":"head-shoulders"}'
```

## Svar {#response}

### Inledande svar (202 Accepted) {#initial-response-202-accepted}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

### Förlopp (SSE på `/api/v1/jobs/{jobId}/progress`) {#progress-sse-at-api-v1-jobs-jobid-progress}

```
event: progress
data: {"phase":"processing","percent":50}
```

### Slutresultat (via SSE) {#final-result-via-sse}

```json
{
  "phase": "complete",
  "percent": 100,
  "result": {
    "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "downloadUrl": "/api/v1/download/{jobId}/portrait_smartcrop.jpg",
    "originalSize": 500000,
    "processedSize": 320000
  }
}
```

## Lägen {#modes}

### Motivläge {#subject-mode}
Använder Sharps strategi för uppmärksamhet eller entropi för att hitta det visuellt mest intressanta området och beskär runt det.

### Ansiktsläge {#face-mode}
Detekterar ansikten med AI och ramar sedan in beskärningen runt de detekterade ansiktena med den angivna `facePreset`. Faller tillbaka till motivläge (uppmärksamhetsstrategi) om inga ansikten detekteras.

### Trimningsläge {#trim-mode}
Tar bort enhetliga ramar/bakgrund från bilden. Fyller valfritt ut resultatet till en kvadrat med angiven bakgrundsfärg och målstorlek.

## Anteckningar {#notes}

- Detta verktyg använder fabriken `createToolRoute` med `executionHint: "long"`, så det returnerar 202 med SSE-förlopp.
- Ansiktsläge kräver modellpaketet `face-detection` (30-60 MB).
- Motiv- och trimningslägen fungerar utan något AI-modellpaket.
- `facePreset` avgör hur tätt beskärningen ramar in detekterade ansikten: `closeup` är den tätaste, `half-body` är den vidaste.
- Om ingen bredd/höjd anges är standardvärdet 1080x1080.
