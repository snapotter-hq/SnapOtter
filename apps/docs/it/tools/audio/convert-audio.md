---
description: "Converti l'audio tra i formati MP3, WAV, OGG, FLAC e M4A, o a una dimensione file target."
i18n_source_hash: 181f374ac8f1
i18n_provenance: human
i18n_output_hash: 582da4af31bc
i18n_hash_version: 2
---

# Converti audio {#convert-audio}

Converti i file audio tra i formati comuni, inclusi MP3, WAV, OGG, FLAC e M4A, con bitrate e frequenza di campionamento configurabili, oppure comprimili a una dimensione file target per rientrare in un limite di caricamento.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/audio/convert-audio`

Accetta dati di form multipart con un file audio e un campo JSON `settings`.

## Parametri {#parameters}

| Parametro | Tipo | Obbligatorio | Predefinito | Descrizione |
|-----------|------|----------|---------|-------------|
| format | string | No | `"mp3"` | Formato di output: `mp3`, `wav`, `ogg`, `flac`, `m4a` |
| mode | string | No | `"bitrate"` | Modalità di conversione: `bitrate` o `targetSize` |
| bitrateKbps | integer | No | `192` | Bitrate di output in kbps (da 32 a 320). Usato quando la modalità è `bitrate` |
| targetSizeKb | number | No | - | Dimensione file target in KB (1 KB = 1000 byte). Obbligatoria quando la modalità è `targetSize`. Solo `mp3` e `m4a` possono rispettarla |
| sampleRate | integer | No | frequenza originale | Frequenza di campionamento di output in Hz: `8000`, `16000`, `22050`, `32000`, `44100`, `48000` o `96000`. 96000 è disponibile per i formati diversi da mp3; mp3 arriva al massimo a 48000. Ometti per mantenere la frequenza originale |

## Esempio di richiesta {#example-request}

Converti in MP3 a 192 kbps:

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/convert-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.mp3" \
  -F 'settings={"format": "mp3", "bitrateKbps": 192, "sampleRate": 44100}'
```

Comprimi a un target di 5 MB:

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/convert-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.wav" \
  -F 'settings={"format": "mp3", "mode": "targetSize", "targetSizeKb": 5000}'
```

## Esempio di risposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/audio.mp3",
  "originalSize": 4500000,
  "processedSize": 2800000
}
```

## Note {#notes}

- I formati di input supportati includono MP3, WAV, OGG, FLAC, AAC, M4A, WMA, AIFF e OPUS.
- Il bitrate si applica solo ai formati con perdita (MP3, OGG, M4A). I formati senza perdita come WAV e FLAC ignorano questa impostazione.
- L'output MP3 supporta frequenze di campionamento fino a 48000 Hz. L'opzione 96000 Hz si applica solo a WAV, OGG, FLAC e M4A.
- Il bitrate MP3 è limitato dalla frequenza di campionamento: al massimo 64 kbps a 8000 Hz e 160 kbps a 16000 o 22050 Hz. Le richieste superiori al limite vengono rifiutate invece di essere ridotte silenziosamente.
- Il nome del file di output mantiene il nome originale con la nuova estensione.
- Nella modalità `targetSize`, lo strumento calcola un bitrate costante dal target e dalla durata rilevata dell'audio, così l'output resta al target o sotto. Il risultato del job aggiunge `targetKb`, `targetMet: true` e il `bitrateKbps` scelto.
- La modalità target richiede output `mp3` o `m4a`: sono gli encoder a bitrate costante la cui dimensione segue il bitrate. `wav`, `flac` e `ogg` vengono rifiutati con `AUDIO_TARGET_FORMAT_UNSUPPORTED`.
- La modalità target non scende mai sotto 32 kbps. Un target troppo piccolo per il clip a quella soglia viene rifiutato con `AUDIO_TARGET_UNREACHABLE`, e il messaggio indica la dimensione più piccola raggiungibile dall'audio. Se la durata non può essere rilevata, la richiesta fallisce con `AUDIO_DURATION_UNKNOWN`.
- Nella modalità target MP3, il bitrate calcolato viene abbassato al limite del formato per le basse frequenze di campionamento in uscita (64 kbps a 8000 Hz, 160 kbps a 16000 o 22050 Hz). Il file quindi diventa solo più piccolo.
