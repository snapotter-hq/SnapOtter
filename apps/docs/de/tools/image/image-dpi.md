---
description: "Legt die Druckauflösung (DPI) eines Bildes fest oder prüft sie."
i18n_source_hash: 4c0dd13b499a
i18n_provenance: machine
i18n_output_hash: 47baf1ebb6f5
i18n_hash_version: 2
---

# Bild-DPI festlegen {#image-dpi}

Legt die im Bild gespeicherte Druckauflösung fest oder rechnet die Pixel neu, sodass die physische Größe bei einer neuen Auflösung gleich bleibt. Die Antwort meldet außerdem die Dichte, die die Datei vor der Änderung hatte.

## API-Endpunkt {#api-endpoint}

`POST /api/v1/tools/image/image-dpi`

Akzeptiert Multipart-Formulardaten mit einer Bilddatei und einem JSON-Feld `settings`.

## Parameter {#parameters}

| Parameter | Typ | Erforderlich | Standard | Beschreibung |
|-----------|------|----------|---------|-------------|
| dpi | integer | Nein | `300` | Druckauflösung in Punkten pro Zoll (1-2400) |
| mode | string | Nein | `"metadataOnly"` | `metadataOnly` ändert nur das Tag; `resample` skaliert die Pixel, sodass die Druckgröße gleich bleibt |

### Modi {#modes}

- `metadataOnly` schreibt ein neues Dichte-Tag und lässt alle Pixel unberührt. Die Druckgröße ändert sich, die Pixelanzahl nicht.
- `resample` skaliert die Pixel, um die physische Größe bei der neuen Auflösung beizubehalten. Hat die Eingabe keine Dichte, gibt es keine physische Größe zu erhalten, daher schreibt das Werkzeug das Tag ohne Neuberechnung.

Ein JPEG mit 3000 x 2000 Pixeln und dem Tag 72 DPI wird in 41,7 x 27,8 Zoll gedruckt. Für 300 DPI wären 12.500 x 8.333 Pixel nötig, was über der Obergrenze von 67.108.864 Pixeln liegt, daher ist nur die Richtung nach unten sinnvoll. Die Neuberechnung dieser Datei auf 36 DPI ergibt 1.500 x 1.000 Pixel und behält dieselbe Druckgröße bei.

PNG, JPEG und TIFF speichern eine Dichte. WebP, GIF, AVIF und JXL verwerfen den Wert stillschweigend, daher lehnt das Werkzeug sie mit `DPI_UNSUPPORTED_FORMAT` ab.

Ein mehrseitiges TIFF behält im Modus `metadataOnly` alle Seiten. `resample` wird für einen Seitenstapel abgelehnt, weil das Dichte-Tag global ist, und die Anfrage schlägt mit `INVALID_SETTINGS` fehl.

Ein animiertes APNG wird abgelehnt, weil eine Änderung der Dichte die Animation auf ein einzelnes Bild reduzieren würde. Konvertieren Sie es zuerst in ein statisches PNG.

## Beispielanfrage {#example-request}

Das Tag auf 300 DPI setzen, ohne die Pixel anzufassen:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/image-dpi \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"dpi": 300, "mode": "metadataOnly"}'
```

## Beispielantwort {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 2460000,
  "inputDpi": 72,
  "dpi": 300,
  "resampled": false,
  "width": 3000,
  "height": 2000,
  "sourceWidth": 3000,
  "sourceHeight": 2000
}
```

- `inputDpi` ist `null`, wenn die Eingabe keine Dichte enthielt.
- `resampled` ist `true` nur dann, wenn `mode` gleich `resample` war und die Pixel skaliert wurden.

## Hinweise {#notes}

- `metadataOnly` ist die sichere Standardeinstellung: Sie ändert nie Pixel und komprimiert das Bild nie neu.
- Die Neuberechnung beachtet außerdem die Grenze von 16.383 Pixeln pro Seite und die Obergrenze der Ausgabepixel und schlägt mit `RESULT_TOO_LARGE` fehl, wenn das skalierte Bild eine von beiden überschreiten würde.
- Die maximale Dichte beträgt 2400 DPI.
- Die Ausgabe behält das Eingabeformat bei.
