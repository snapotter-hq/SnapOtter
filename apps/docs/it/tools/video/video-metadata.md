---
description: "Rimuovi i metadati da un video e riporta cosa è stato trovato."
i18n_source_hash: 9c0af022032a
i18n_provenance: machine
i18n_output_hash: 68d1c6cc9c8c
i18n_hash_version: 2
---

# Pulisci Metadati Video {#clean-video-metadata}

Rimuovi i metadati (data di creazione, coordinate GPS, modello della camera, tag software, ecc.) da un video e riporta cosa è stato rimosso.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/video/video-metadata`

Accetta dati form multipart con un file video. Questo strumento non ha impostazioni configurabili.

## Parametri {#parameters}

Questo strumento non ha parametri. Rimuove tutti i metadati dal contenitore video.

## Esempio di richiesta {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/video-metadata \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4"
```

## Esempio di risposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip_clean.mp4",
  "originalSize": 12500000,
  "processedSize": 12480000,
  "metadata": {
    "container": "mov,mp4,m4a,3gp,3g2,mj2",
    "durationS": 42.5,
    "bitrateKbps": 2350,
    "streams": [
      { "type": "video", "codec": "h264", "width": 1920, "height": 1080 },
      { "type": "audio", "codec": "aac", "sampleRate": 48000 }
    ],
    "removed": ["title", "comment", "location", "creation_time"]
  }
}
```

## Note {#notes}

- `metadata.removed` elenca i nomi dei tag del contenitore che sono stati rimossi. I valori non vengono restituiti. Un array vuoto significa che non è stato rimosso nulla.
- I metadati rimossi includono i timestamp di creazione, i dati GPS/di posizione, le informazioni sulla camera/dispositivo e i tag software.
- I flussi video e audio vengono copiati senza ricodifica, quindi non c'è perdita di qualità.
- Utile per la privacy prima di condividere pubblicamente i video.
