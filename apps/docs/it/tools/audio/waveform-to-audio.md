---
description: "Ricostruisci un inviluppo audio da un'immagine di forma d'onda."
i18n_source_hash: eaf78e23892e
i18n_provenance: machine
i18n_output_hash: 73dbbefff117
i18n_hash_version: 2
---

# Forma d'onda in audio {#waveform-to-audio}

Trasforma un'immagine di forma d'onda di nuovo in suono. Il risultato segue l'inviluppo di ampiezza dell'immagine, non la registrazione originale. Un'immagine di forma d'onda conserva il volume nel tempo e perde fase e contenuto in frequenza dell'originale, quindi questo strumento scrive un nuovo tono o rumore modellato da quell'inviluppo.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/audio/waveform-to-audio`

Accetta dati di modulo multipart con un file immagine e un campo JSON `settings`.

## Parametri {#parameters}

| Parametro | Tipo | Obbligatorio | Predefinito | Descrizione |
|-----------|------|----------|---------|-------------|
| duration | number | No | `5` | Durata di output in secondi (0.5-120) |
| carrier | string | No | `"tone"` | `tone` o `noise`; il segnale che l'inviluppo modella |
| frequency | number | No | `220` | Altezza del tono in Hz (40-12000); ignorata con il rumore |
| gainDb | number | No | `0` | Guadagno in dB (-30-24) |
| channelMode | string | No | `"mono"` | `mono` legge una forma d'onda; `stereo` legge due forme sovrapposte, sopra sinistra e sotto destra |

## Richiesta di esempio {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/waveform-to-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@waveform.png" \
  -F 'settings={"duration": 8, "carrier": "tone", "frequency": 180, "gainDb": -3}'
```

## Risposta di esempio {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/waveform_waveform.wav",
  "originalSize": 180000,
  "processedSize": 705644
}
```

## Note {#notes}

- Lo strumento stima la linea di base come la riga con più inchiostro, preleva un'ampiezza per colonna dell'immagine e distribuisce quelle colonne sulla durata di output.
- Uno sfondo uniforme funziona meglio; il colore di sfondo viene letto dagli angoli. Un'immagine senza forma d'onda leggibile restituisce 400 invece di un file silenzioso.
- L'output è sempre WAV PCM a 16 bit e 44,1 kHz. Mono è un canale; lo stereo si aspetta due forme d'onda sovrapposte.
- È una sonificazione dell'immagine, non un ripristino. Usa il file audio originale quando ti serve il suono originale.
