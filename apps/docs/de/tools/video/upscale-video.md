---
description: "Vergrößert ein Video mit Real-ESRGAN um das Zwei- oder Vierfache, Bild für Bild, und behält den Originalton."
i18n_source_hash: 0ffb265e39f3
i18n_provenance: machine
i18n_output_hash: 9af96666f9c4
i18n_hash_version: 2
---

# Video hochskalieren {#upscale-video}

Vergrößert ein Video auf das Zwei- oder Vierfache seiner Größe. Jedes Bild durchläuft dasselbe Real-ESRGAN-Modell wie das Bildwerkzeug [Bild hochskalieren](/de/tools/image/upscale), und das Video wird mit der ursprünglichen Bildrate neu aufgebaut, wobei der Originalton übernommen wird. Dafür wird eine GPU benötigt.

## Voraussetzungen {#requirements}

- Die KI-Funktion „Upscale & Enhance“, installiert unter Einstellungen > KI-Funktionen.
- Eine NVIDIA-GPU, die dem KI-Sidecar zur Verfügung steht. Auf einem Server nur mit CPU weigert sich das Tool zu starten (HTTP 400), statt einen Auftrag zu beginnen, der pro Clip Stunden dauern würde. Die Webseite weist vor dem Hochladen darauf hin. Das Bildwerkzeug Hochskalieren funktioniert weiterhin auf einer CPU.
- Das Hochskalieren von Videos läuft immer auf dem eigenen Sidecar des Servers, nie auf einem [externen KI-Worker](/de/guide/configuration).

## API-Endpunkt {#api-endpoint}

`POST /api/v1/tools/video/upscale-video`

Nimmt Multipart-Formulardaten mit einer Videodatei und einem JSON-Feld `settings` an.

## Parameter {#parameters}

| Parameter | Typ | Erforderlich | Standard | Beschreibung |
|-----------|------|----------|---------|-------------|
| scale | number | Nein | `2` | Hochskalierungsfaktor, entweder `2` oder `4` |

## Beispielanfrage {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/upscale-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"scale": 2}'
```

## Beispielantwort {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip_upscaled.mp4",
  "originalSize": 12500000,
  "processedSize": 48200000
}
```

## Einschränkungen {#limits}

Jedes Limit ist eine Umgebungsvariable, und `0` schaltet das jeweilige Limit ab.

| Variable | Standard | Begrenzt |
|----------|---------|--------|
| `VIDEO_UPSCALE_MAX_DURATION_S` | `30` | Länge des Clips in Sekunden |
| `VIDEO_UPSCALE_MAX_FRAMES` | `900` | Gesamtzahl der Bilder nach dem Dekodieren |
| `VIDEO_UPSCALE_MAX_OUTPUT_PIXELS` | `8847360` | Breite mal Höhe jedes Ausgabebilds (etwa 4K) |

Ein Clip über einem Limit wird mit 400 beantwortet, bevor ein Auftrag startet. Die Bilder liegen während des Auftrags als PNG-Dateien auf der Festplatte. Beachten Sie daher beim Erhöhen dieser Werte den freien Speicherplatz im Scratch-Verzeichnis. `MAX_VIDEO_DURATION_S` und das Auftragszeitlimit gelten zusätzlich weiter.

## Hinweise {#notes}

- Die Ausgabe behält Container und Bildrate der Quelle. Jede Audiospur wird ohne Neukodierung kopiert, sodass die Synchronität erhalten bleibt. Untertitel- und Datenspuren werden nicht übernommen.
- Die Ausgabe ist 8-Bit-H.264 (oder der native Codec des Containers). HDR- und 10-Bit-Quellen werden als 8-Bit-SDR ausgegeben.
- Der Fortschritt wird pro Bild gemeldet. Das Modell wird einmal pro Clip geladen, und ein warmer Sidecar hält es für den nächsten geladen.
- Eine Quelle ohne lesbare Bildrate wird mit 400 beantwortet.
