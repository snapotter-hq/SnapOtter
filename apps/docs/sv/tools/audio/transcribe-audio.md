---
description: "Omvandla tal till text med AI-driven transkribering."
i18n_source_hash: 359eab312bad
i18n_provenance: human
i18n_output_hash: 6a6c7c99e12b
i18n_hash_version: 2
---

# Transcribe Audio {#transcribe-audio}

Omvandla tal till text med AI-driven transkribering (faster-whisper). Stöder utdataformaten oformaterad text, SRT och VTT med automatiskt eller manuellt språkval.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/audio/transcribe-audio`

Tar emot multipart-formulärdata med en ljudfil och ett JSON-fält `settings`.

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| language | string | No | `"auto"` | Språk: `auto`, `en`, `de`, `fr`, `es`, `zh`, `ja`, `ko`, `id`, `th`, `vi` |
| model | string | No | `"small"` | Whisper-modellstorlek: `tiny`, `base`, `small`, `medium`. Endast `small` ingår i transkriptionspaketet; övriga storlekar kräver en katalog på `<MODELS_PATH>/faster-whisper-<size>` eller `SNAPOTTER_ALLOW_MODEL_DOWNLOAD=1` och är långsammare på en CPU |
| outputFormat | string | No | `"txt"` | Utdataformat: `txt`, `srt`, `vtt` |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/transcribe-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.mp3" \
  -F 'settings={"language": "en", "outputFormat": "srt"}'
```

## Example Response {#example-response}

Detta är ett asynkront verktyg. API:et returnerar `202 Accepted` omedelbart:

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

Följ förloppet via SSE på `GET /api/v1/jobs/{jobId}/progress`. När jobbet är klart levererar SSE-strömmen det slutliga resultatet med en `downloadUrl`.

## Notes {#notes}

- Kräver att funktionspaketet **transcription** är installerat. Returnerar `409` med koden `FEATURE_NOT_INSTALLED`, det saknade `feature`, `featureName` och `estimatedSize` om paketet inte är tillgängligt.
- Använder faster-whisper för transkribering. Språket `auto` identifierar det talade språket automatiskt.
- Formaten `srt` och `vtt` innehåller tidsstämplar för varje segment, lämpliga för undertexter.
- Formatet `txt` returnerar oformaterad text utan tidsstämplar.
- Detta är ett långkörande AI-verktyg; bearbetningstiden beror på ljudets längd och serverns hårdvara.
