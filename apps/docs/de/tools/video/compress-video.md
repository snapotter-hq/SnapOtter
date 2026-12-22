---
description: "Videodateigröße mit Qualitätssteuerung oder auf eine Zieldateigröße verringern."
i18n_source_hash: 6716a522c29c
i18n_provenance: human
i18n_output_hash: c3e383bbbdef
i18n_hash_version: 2
---

# Video komprimieren {#compress-video}

Videodateien mit konfigurierbarer Kompressionsstärke und optionaler Auflösungsreduzierung verkleinern oder auf eine Zieldateigröße komprimieren, damit das Ergebnis in ein Upload-Limit passt.

## API-Endpunkt {#api-endpoint}

`POST /api/v1/tools/video/compress-video`

Nimmt Multipart-Formulardaten mit einer Videodatei und einem JSON-Feld `settings` entgegen. Dies ist ein asynchroner Endpunkt: Er gibt sofort `202 Accepted` zurück, und der Fortschritt wird per SSE unter `GET /api/v1/jobs/{jobId}/progress` gestreamt.

## Parameter {#parameters}

| Parameter | Typ | Erforderlich | Standard | Beschreibung |
|-----------|------|----------|---------|-------------|
| mode | string | Nein | `"quality"` | Kompressionsmodus: `quality` oder `targetSize` |
| quality | string | Nein | `"balanced"` | Kompressionsstärke: `light`, `balanced`, `strong`. Wird verwendet, wenn der Modus `quality` ist |
| resolution | string | Nein | `"original"` | Ausgabeauflösung: `original`, `1080p`, `720p`, `480p` |
| targetSizeKb | number | Nein | - | Zieldateigröße in KB (1 KB = 1000 Bytes). Erforderlich, wenn der Modus `targetSize` ist |

## Beispielanfrage {#example-request}

Mit Qualitätsstufe und Auflösung komprimieren:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/compress-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"quality": "strong", "resolution": "720p"}'
```

Auf eine Zielgröße von 10 MB komprimieren:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/compress-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"mode": "targetSize", "targetSizeKb": 10000}'
```

## Beispielantwort {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

## Hinweise {#notes}

- Die Voreinstellung `light` bewahrt eine nahezu originalgetreue Qualität. Die Voreinstellung `strong` verringert die Dateigröße aggressiv auf Kosten der visuellen Wiedergabetreue.
- Die Auflösungsreduzierung (z. B. von 4K auf 720p) verstärkt sich zusammen mit der Kompression für eine deutliche Größenreduzierung.
- Fortschrittsaktualisierungen sind per SSE unter `GET /api/v1/jobs/{jobId}/progress` verfügbar, bis der Job abgeschlossen ist.
- Im Modus `targetSize` leitet das Tool eine Videobitrate aus dem Ziel und der ermittelten Videodauer ab, zieht den Anteil der Audiospur ab und kodiert H.264-MP4. Es misst das Ergebnis und versucht es einmal mit einer niedrigeren Bitrate erneut, wenn die Datei noch zu groß ist; das Aufgabenergebnis fügt dann `targetKb` und `targetMet: true` hinzu.
- Der Zielmodus schreibt immer H.264-MP4. `quality` wird ignoriert, `resolution` gilt weiterhin.
- Die Weboberfläche bietet Voreinstellungen für Discord (10 MB), WhatsApp (16 MB) und E-Mail (25 MB), die `targetSizeKb` mit 10000, 16000 und 25000 senden.
- Ein Ziel, das zu klein für ein anschaubares Bild ist, wird mit `TARGET_SIZE_EXCEEDED` abgelehnt, statt eine Diashow zurückzugeben. Ein Video, dessen Dauer nicht ermittelt werden kann, schlägt mit `MEDIA_UNDECODABLE` fehl.
