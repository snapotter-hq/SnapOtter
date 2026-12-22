---
description: "Video-Audiolautstärke auf ein Streaming-Ziel von -16 LUFS normalisieren."
i18n_source_hash: 29e0d52b3f79
i18n_provenance: human
i18n_output_hash: a3e71be3cac6
---

# Videoaudio normalisieren {#normalize-audio}

Video-Audiolautstärke auf -16 LUFS normalisieren, ein Ziel für Streaming und Podcasts, gemessen mit EBU R128.

## API-Endpunkt {#api-endpoint}

`POST /api/v1/tools/video/video-loudnorm`

Nimmt Multipart-Formulardaten mit einer Videodatei entgegen. Dieses Tool hat keine konfigurierbaren Einstellungen.

## Parameter {#parameters}

Dieses Tool hat keine Parameter. Es wendet die EBU-R128-Lautheitsnormalisierung mit -16 LUFS auf die Audiospur an.

## Beispielanfrage {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/video-loudnorm \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4"
```

## Beispielantwort {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip.mp4",
  "originalSize": 12500000,
  "processedSize": 12500000
}
```

## Hinweise {#notes}

- Verwendet den `loudnorm`-Filter von FFmpeg, der auf -16 LUFS integrierte Lautheit mit -1.5 dBTP True Peak und 11 LU Lautheitsbereich abzielt. EBU R128 ist die Lautheitsmessung; -16 LUFS ist ein Streaming- und Podcast-Ziel.
- Die Abtastrate des Quellaudios wird in der Ausgabe beibehalten.
- Wenn das Video keine Audiospur hat, gibt die Anfrage einen 400-Fehler zurück.
