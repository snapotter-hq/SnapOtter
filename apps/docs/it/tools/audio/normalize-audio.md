---
description: "Uniforma il volume a -16 LUFS per streaming e podcast (misurazione della loudness EBU R128)."
i18n_source_hash: a0f66bd9bdbe
i18n_provenance: human
i18n_output_hash: 4a0d749a8187
---

# Normalizza audio {#normalize-audio}

Uniforma il volume dell'audio a -16 LUFS usando la normalizzazione EBU R128, un obiettivo per streaming e podcast.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/audio/normalize-audio`

Accetta dati di form multipart con un file audio e un campo JSON `settings`.

## Parametri {#parameters}

Questo strumento non ha parametri configurabili. Applica automaticamente la normalizzazione di loudness EBU R128 a -16 LUFS.

## Esempio di richiesta {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/normalize-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.mp3"
```

## Esempio di risposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/audio.mp3",
  "originalSize": 4500000,
  "processedSize": 4500000
}
```

## Note {#notes}

- Usa la misurazione della loudness EBU R128, con target -16 LUFS per streaming e podcast.
- Ideale per podcast, audiolibri e altri contenuti in streaming dove è importante un volume costante.
- La frequenza di campionamento sorgente viene preservata nell'output.
- L'output di solito mantiene il container di input. L'input AAC viene scritto come M4A, e gli input decodificabili solo in lettura non supportati ricadono su MP3.
