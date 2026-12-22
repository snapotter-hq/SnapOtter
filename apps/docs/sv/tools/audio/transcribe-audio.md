---
description: "Omvandla tal till text med AI-driven transkribering."
i18n_source_hash: 359eab312bad
i18n_provenance: human
i18n_output_hash: b60745addbba
i18n_hash_version: 2
---

# Transkribera ljud {#transcribe-audio}

Omvandla tal till text med AI-driven transkribering (faster-whisper). Stöder utdataformaten oformaterad text, SRT och VTT med automatiskt eller manuellt språkval.

## API-slutpunkt {#api-endpoint}

`POST /api/v1/tools/audio/transcribe-audio`

Tar emot multipart-formulärdata med en ljudfil och ett JSON-fält `settings`.

## Parametrar {#parameters}

| Parameter | Typ | Obligatorisk | Standard | Beskrivning |
|-----------|------|----------|---------|-------------|
| language | string | Nej | `"auto"` | Språk: `auto`, `en`, `de`, `fr`, `es`, `zh`, `ja`, `ko`, `id`, `th`, `vi` |
| model | string | Nej | `"small"` | Whisper-modellstorlek: `tiny`, `base`, `small`, `medium`. Endast `small` ingår i transkriptionspaketet; övriga storlekar kräver en katalog på `<MODELS_PATH>/faster-whisper-<size>` eller `SNAPOTTER_ALLOW_MODEL_DOWNLOAD=1` och är långsammare på en CPU |
| outputFormat | string | Nej | `"txt"` | Utdataformat: `txt`, `srt`, `vtt` |

## Exempelbegäran {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/transcribe-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.mp3" \
  -F 'settings={"language": "en", "outputFormat": "srt"}'
```

## Exempelsvar {#example-response}

Detta är ett asynkront verktyg. API:et returnerar `202 Accepted` omedelbart:

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

Följ förloppet via SSE på `GET /api/v1/jobs/{jobId}/progress`. När jobbet är klart levererar SSE-strömmen det slutliga resultatet med en `downloadUrl`.

## Anteckningar {#notes}

- Kräver att funktionspaketet **transcription** är installerat. Returnerar `409` med koden `FEATURE_NOT_INSTALLED`, det saknade `feature`, `featureName` och `estimatedSize` om paketet inte är tillgängligt.
- Använder faster-whisper för transkribering. Språket `auto` identifierar det talade språket automatiskt.
- Formaten `srt` och `vtt` innehåller tidsstämplar för varje segment, lämpliga för undertexter.
- Formatet `txt` returnerar oformaterad text utan tidsstämplar.
- Detta är ett långkörande AI-verktyg; bearbetningstiden beror på ljudets längd och serverns hårdvara.
