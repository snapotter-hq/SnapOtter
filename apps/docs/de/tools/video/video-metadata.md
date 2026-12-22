---
description: "Metadaten aus einem Video entfernen und melden, was gefunden wurde."
i18n_source_hash: 9c0af022032a
i18n_provenance: machine
i18n_output_hash: 375a84c79747
i18n_hash_version: 2
---

# Video-Metadaten bereinigen {#clean-video-metadata}

Metadaten (Erstellungsdatum, GPS-Koordinaten, Kameramodell, Software-Tags usw.) aus einem Video entfernen und melden, was entfernt wurde.

## API-Endpunkt {#api-endpoint}

`POST /api/v1/tools/video/video-metadata`

Nimmt Multipart-Formulardaten mit einer Videodatei entgegen. Dieses Tool hat keine konfigurierbaren Einstellungen.

## Parameter {#parameters}

Dieses Tool hat keine Parameter. Es entfernt alle Metadaten aus dem Videocontainer.

## Beispielanfrage {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/video-metadata \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4"
```

## Beispielantwort {#example-response}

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

## Hinweise {#notes}

- `metadata.removed` listet die Namen der entfernten Container-Tags auf. Werte werden nicht zurückgegeben. Ein leeres Array bedeutet, dass nichts entfernt wurde.
- Zu den entfernten Metadaten gehören Erstellungszeitstempel, GPS-/Standortdaten, Kamera-/Geräteinformationen und Software-Tags.
- Die Video- und Audiostreams werden ohne Neukodierung kopiert, sodass kein Qualitätsverlust auftritt.
- Nützlich für den Datenschutz, bevor Videos öffentlich geteilt werden.
