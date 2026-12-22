---
description: "Zet spraak om naar tekst met AI-gestuurde transcriptie."
i18n_source_hash: 359eab312bad
i18n_provenance: human
i18n_output_hash: f60f86def123
i18n_hash_version: 2
---

# Audio transcriberen {#transcribe-audio}

Zet spraak om naar tekst met AI-gestuurde transcriptie (faster-whisper). Ondersteunt platte tekst, SRT en VTT als uitvoerformaten met automatische of handmatige taalkeuze.

## API-endpoint {#api-endpoint}

`POST /api/v1/tools/audio/transcribe-audio`

Accepteert multipart-formulierdata met een audiobestand en een JSON-veld `settings`.

## Parameters {#parameters}

| Parameter | Type | Vereist | Standaard | Beschrijving |
|-----------|------|----------|---------|-------------|
| language | string | Nee | `"auto"` | Taal: `auto`, `en`, `de`, `fr`, `es`, `zh`, `ja`, `ko`, `id`, `th`, `vi` |
| model | string | Nee | `"small"` | Whisper-modelgrootte: `tiny`, `base`, `small`, `medium`. Alleen `small` zit in de transcriptiebundel; de andere formaten hebben een map op `<MODELS_PATH>/faster-whisper-<size>` of `SNAPOTTER_ALLOW_MODEL_DOWNLOAD=1` nodig en zijn langzamer op een CPU |
| outputFormat | string | Nee | `"txt"` | Uitvoerformaat: `txt`, `srt`, `vtt` |

## Voorbeeldverzoek {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/transcribe-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.mp3" \
  -F 'settings={"language": "en", "outputFormat": "srt"}'
```

## Voorbeeldantwoord {#example-response}

Dit is een asynchrone tool. De API retourneert direct `202 Accepted`:

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

Volg de voortgang via SSE op `GET /api/v1/jobs/{jobId}/progress`. Wanneer de taak is voltooid, levert de SSE-stream het eindresultaat met een `downloadUrl`.

## Opmerkingen {#notes}

- Vereist dat het **transcription**-featurebundel is geïnstalleerd. Retourneert `409` met code `FEATURE_NOT_INSTALLED`, de ontbrekende `feature`, `featureName` en `estimatedSize` als het bundel niet beschikbaar is.
- Gebruikt faster-whisper voor transcriptie. Taal `auto` detecteert de gesproken taal automatisch.
- De formaten `srt` en `vtt` bevatten tijdstempels voor elk segment, geschikt voor ondertitels.
- Het formaat `txt` retourneert platte tekst zonder tijdstempels.
- Dit is een langlopende AI-tool; de verwerkingstijd hangt af van de audiolengte en de serverhardware.
