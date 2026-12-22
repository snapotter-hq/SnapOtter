---
description: "Normalizza il volume audio del video a un obiettivo di streaming di -16 LUFS."
i18n_source_hash: 29e0d52b3f79
i18n_provenance: human
i18n_output_hash: 06f2d6c2523d
---

# Normalizza Audio del Video {#normalize-audio}

Normalizza il volume audio del video a -16 LUFS, un obiettivo per streaming e podcast, con misurazione della loudness EBU R128.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/video/video-loudnorm`

Accetta dati form multipart con un file video. Questo strumento non ha impostazioni configurabili.

## Parametri {#parameters}

Questo strumento non ha parametri. Applica la normalizzazione di loudness EBU R128 a -16 LUFS alla traccia audio.

## Esempio di richiesta {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/video-loudnorm \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4"
```

## Esempio di risposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip.mp4",
  "originalSize": 12500000,
  "processedSize": 12500000
}
```

## Note {#notes}

- Usa il filtro `loudnorm` di FFmpeg puntando a -16 LUFS di loudness integrata con true peak di -1.5 dBTP e un intervallo di loudness di 11 LU. EBU R128 è la misurazione della loudness; -16 LUFS è un obiettivo per streaming e podcast.
- La frequenza di campionamento dell'audio sorgente viene conservata nell'output.
- Se il video non ha una traccia audio, la richiesta restituisce un errore 400.
