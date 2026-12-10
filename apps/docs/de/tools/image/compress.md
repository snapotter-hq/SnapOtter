---
description: "Verringert die Dateigröße eines Bildes über eine Qualitätsstufe oder auf eine Zieldateigröße."
i18n_source_hash: 83bbc6cba054
i18n_provenance: human
i18n_output_hash: ac614c77b1b4
i18n_hash_version: 2
---

# Bild komprimieren {#compress}

Verringert die Dateigröße eines Bildes durch Angabe einer Qualitätsstufe oder einer Zieldateigröße in Kilobyte. Das Werkzeug verwendet eine iterative binäre Suche, um Größenvorgaben präzise zu treffen.

Zielgrößen zählen 1 KB als 1000 Byte, wie es Upload-Formulare tun, sodass ein Ziel von 20 KB nie mehr als 20.000 Byte zurückgibt. Das Werkzeug senkt zuerst die Qualität. Reicht das nicht aus, verkleinert es das Bild schrittweise, und die Antwort enthält dann `resizedTo` mit der endgültigen Breite und Höhe. Lässt sich das Ziel selbst mit dem kleinsten Schritt nicht erreichen, schlägt die Anfrage mit einer entsprechenden Meldung fehl.

Der Mindestgrößenmodus funktioniert in die andere Richtung. Manche Upload-Formulare lehnen eine zu kleine Datei ab. Setzen Sie `mode` auf `minSize` und `minSizeKb` auf die Untergrenze: Das Werkzeug behält eine Datei, die sie bereits erreicht, erhöht als Nächstes die Qualität, skaliert dann innerhalb der Abmessungsgrenzen hoch und füllt schließlich ein JPEG mit einem Kommentarsegment auf. Die Antwort meldet `minSizeAlreadyAbove`, wenn die Eingabe bereits groß genug war, `minSizeUpscaledTo`, wenn hochskaliert wurde, und `minSizePadded`, wenn aufgefüllt wurde.

## API-Endpunkt {#api-endpoint}

`POST /api/v1/tools/image/compress`

Akzeptiert Multipart-Formulardaten mit einer Bilddatei und einem JSON-Feld `settings`.

## Parameter {#parameters}

| Parameter | Typ | Erforderlich | Standard | Beschreibung |
|-----------|------|----------|---------|-------------|
| mode | string | Nein | `"quality"` | Komprimierungsmodus: `quality`, `targetSize` oder `minSize` |
| quality | number | Nein | `80` | Qualitätsstufe (1-100). Wird verwendet, wenn der Modus `quality` ist. |
| targetSizeKb | number | Nein | - | Zieldateigröße in Kilobyte. Wird verwendet, wenn der Modus `targetSize` ist. |
| minSizeKb | number | Nein | - | Mindestdateigröße in KB (1 KB = 1000 Byte). Erforderlich, wenn der Modus `minSize` ist. |

## Beispielanfrage {#example-request}

Auf Qualität 60 komprimieren:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/compress \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"mode": "quality", "quality": 60}'
```

Auf eine Zielgröße von 200 KB komprimieren:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/compress \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"mode": "targetSize", "targetSizeKb": 200}'
```

## Beispielantwort {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 204800
}
```

## Hinweise {#notes}

- Im Modus `quality` erzeugen niedrigere Werte kleinere Dateien mit mehr Komprimierungsartefakten. Ein Wert von 80 ist ein guter Standard für die Webnutzung.
- Im Modus `targetSize` führt die Engine eine iterative Komprimierung durch, um so nah wie möglich an das Ziel zu kommen, ohne es zu überschreiten.
- Im Modus `minSize` erhöht das Werkzeug die Datei auf mindestens `minSizeKb`. Eine Datei, die bereits auf oder über der Untergrenze liegt, wird unverändert zurückgegeben. Lässt sich die Untergrenze mit keiner Einstellung erreichen, schlägt die Anfrage mit `MIN_SIZE_UNREACHABLE` fehl.
- Das Ausgabeformat entspricht dem Eingabeformat. Die Komprimierung wird auf die native Kodierung des Formats angewendet (z. B. JPEG-Qualität für JPEG-Dateien, WebP-Qualität für WebP-Dateien).
- Wenn die Standardqualität (80) akzeptabel ist, können Sie den Parameter `quality` ganz weglassen.
