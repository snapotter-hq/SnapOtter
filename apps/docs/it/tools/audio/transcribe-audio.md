---
description: "Converte il parlato in testo con trascrizione basata su AI."
i18n_source_hash: 359eab312bad
i18n_provenance: human
i18n_output_hash: f84d9824b4a2
i18n_hash_version: 2
---

# Trascrivi audio {#transcribe-audio}

Converte il parlato in testo usando la trascrizione basata su AI (faster-whisper). Supporta formati di output in testo semplice, SRT e VTT con selezione della lingua automatica o manuale.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/audio/transcribe-audio`

Accetta dati form multipart con un file audio e un campo JSON `settings`.

## Parametri {#parameters}

| Parametro | Tipo | Obbligatorio | Predefinito | Descrizione |
|-----------|------|----------|---------|-------------|
| language | string | No | `"auto"` | Lingua: `auto`, `en`, `de`, `fr`, `es`, `zh`, `ja`, `ko`, `id`, `th`, `vi` |
| model | string | No | `"small"` | Dimensione del modello Whisper: `tiny`, `base`, `small`, `medium`. Solo `small` è incluso nel bundle di trascrizione; le altre dimensioni richiedono una directory in `<MODELS_PATH>/faster-whisper-<size>` o `SNAPOTTER_ALLOW_MODEL_DOWNLOAD=1` e sono più lente su CPU |
| outputFormat | string | No | `"txt"` | Formato di output: `txt`, `srt`, `vtt` |

## Esempio di richiesta {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/transcribe-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.mp3" \
  -F 'settings={"language": "en", "outputFormat": "srt"}'
```

## Esempio di risposta {#example-response}

Questo è uno strumento asincrono. L'API restituisce `202 Accepted` immediatamente:

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

Monitora l'avanzamento tramite SSE su `GET /api/v1/jobs/{jobId}/progress`. Al completamento del job, lo stream SSE fornisce il risultato finale con un `downloadUrl`.

## Note {#notes}

- Richiede l'installazione del feature bundle **transcription**. Restituisce `409` con codice `FEATURE_NOT_INSTALLED`, il `feature` mancante, `featureName` e `estimatedSize` se il bundle non è disponibile.
- Usa faster-whisper per la trascrizione. La lingua `auto` rileva automaticamente la lingua parlata.
- I formati `srt` e `vtt` includono i timestamp per ogni segmento, adatti ai sottotitoli.
- Il formato `txt` restituisce testo semplice senza timestamp.
- Questo è uno strumento AI a lunga esecuzione; il tempo di elaborazione dipende dalla lunghezza dell'audio e dall'hardware del server.
