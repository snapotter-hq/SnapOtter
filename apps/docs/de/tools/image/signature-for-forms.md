---
description: "Schneidet eine Unterschrift auf die Tinte zu, legt das exakte Pixelfeld fest und hält sie unter einer KB-Grenze."
i18n_source_hash: 5fefbe282325
i18n_provenance: machine
i18n_output_hash: 72d0eccba3de
i18n_hash_version: 2
---

# Unterschrift für Formulare {#signature-for-forms}

Verwandelt ein Foto oder einen Scan einer Unterschrift in ein sauberes, korrekt dimensioniertes Bild für ein Online-Formular. Das Werkzeug trennt den Scan per Schwellenwert in Tinte und Papier, schneidet den leeren Rand ab, passt die Tinte in ein von Ihnen gewähltes Feld ein und komprimiert das Ergebnis unter eine Größenobergrenze.

## API-Endpunkt {#api-endpoint}

`POST /api/v1/tools/image/signature-for-forms`

Akzeptiert Multipart-Formulardaten mit einer Bilddatei und einem JSON-Feld `settings`.

## Parameter {#parameters}

| Parameter | Typ | Erforderlich | Standard | Beschreibung |
|-----------|------|----------|---------|-------------|
| width | integer | Nein | `140` | Breite des Unterschriftsfelds in Pixeln |
| height | integer | Nein | `60` | Höhe des Unterschriftsfelds in Pixeln |
| background | string | Nein | `"white"` | `white` behält einen deckend weißen Hintergrund; `transparent` behält nur die Tinte und erzwingt PNG-Ausgabe |
| format | string | Nein | `"png"` | `png` oder `jpeg`. Ein transparenter Hintergrund liefert immer PNG |
| maxSizeKb | number | Nein | `10` | Größte Dateigröße, die das Werkzeug zurückgeben darf, in KB (1 KB = 1000 Byte), bis zu 10240 |
| threshold | integer | Nein | `180` | Schnittpunkt von 1 bis 254. Pixel, die dunkler sind, zählen als Tinte |

### Was das Werkzeug tut {#what-the-tool-does}

- Flacht Transparenz auf Weiß ab, wandelt das Bild in Graustufen um und wendet bei `threshold` einen Schwellenwert an.
- Findet das Tintenfeld und schneidet das umgebende Papier ab.
- Passt die zugeschnittene Tinte ohne Dehnung in das Feld `width` x `height` ein, sodass das Seitenverhältnis erhalten bleibt. Der Rest des Felds bleibt weiß oder transparent.
- Komprimiert das Ergebnis unter `maxSizeKb`, ohne das Feld zu verkleinern.

## Beispielanfrage {#example-request}

Ein transparentes PNG in einem Feld von 140 x 60, unter 10 KB:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/signature-for-forms \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@signature-scan.jpg" \
  -F 'settings={"width": 140, "height": 60, "background": "transparent", "maxSizeKb": 10}'
```

## Beispielantwort {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/signature-scan_signature.png",
  "originalSize": 1840000,
  "processedSize": 6800,
  "width": 140,
  "height": 60,
  "background": "transparent",
  "format": "png",
  "formatChanged": false,
  "maxSizeKb": 10,
  "byteSize": 6800,
  "trimmedTo": { "width": 812, "height": 304 }
}
```

- `trimmedTo` meldet das Tintenfeld, bevor es in die Ausgabe eingepasst wurde.
- `formatChanged` ist `true`, wenn eine JPEG-Anfrage durch einen transparenten Hintergrund auf PNG umgestellt wurde.

## Hinweise {#notes}

- Ist bei `threshold` kein Pixel dunkel genug, schlägt die Anfrage mit `NO_SIGNATURE_INK` fehl. Erhöhen Sie den Schwellenwert oder laden Sie einen dunkleren Scan hoch.
- Lässt sich das Feld nicht unter `maxSizeKb` bringen, ohne es zu verkleinern, schlägt die Anfrage mit `TARGET_SIZE_UNREACHABLE` fehl. Erhöhen Sie `maxSizeKb` oder verwenden Sie ein kleineres Feld.
- Eine `jpeg`-Anfrage mit `background: "transparent"` liefert PNG und setzt `formatChanged` auf `true`.
