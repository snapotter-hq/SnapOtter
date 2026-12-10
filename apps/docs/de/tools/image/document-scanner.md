---
description: "Findet den Seitenrand in einem Foto, korrigiert die Perspektive und speichert die Seite als flachen Scan."
i18n_source_hash: a85fc7398ca0
i18n_provenance: machine
i18n_output_hash: e8299affd7de
i18n_hash_version: 2
---

# Dokument scannen {#document-scanner}

Wandelt ein Handyfoto einer Seite in einen flachen Scan um. Das Werkzeug findet den Seitenrand, entfernt die Perspektive und gibt die Seite als aufrechtes Rechteck zurück. Sie können die vier Seitenecken auch selbst festlegen.

## API-Endpunkt {#api-endpoint}

`POST /api/v1/tools/image/document-scanner`

Akzeptiert Multipart-Formulardaten mit einer Bilddatei und einem JSON-Feld `settings`.

## Parameter {#parameters}

| Parameter | Typ | Erforderlich | Standard | Beschreibung |
|-----------|------|----------|---------|-------------|
| corners | array | Nein | - | Vier Seitenecken. Jede Ecke ist ein Objekt `{ "x": number, "y": number }` mit Werten von 0 bis 100, als Prozentsatz des Bildausschnitts. Wenn Sie `corners` nicht festlegen, findet das Werkzeug den Seitenrand |
| mode | string | Nein | `"color"` | Ausgabefarben: `color`, `grayscale` oder `black-white` |
| maxDimension | integer | Nein | `2400` | Längste Seite des Scans, in Pixeln (400-6000). Eine kleinere Seite behält ihre Größe |

### Modi {#modes}

| Modus | Ergebnis |
|------|--------|
| `color` | Behält die Farben des Fotos bei |
| `grayscale` | Wandelt die Seite in Graustufen um |
| `black-white` | Wandelt jedes Pixel in Schwarz oder Weiß um. Das Werkzeug berechnet den Schwellenwert anhand der Seite, sodass Text auf einem grauen oder gelben Hintergrund gut lesbar bleibt |

## Beispielanfrage {#example-request}

Den Seitenrand automatisch finden:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/document-scanner \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@receipt.jpg" \
  -F 'settings={"mode": "black-white"}'
```

Die Seitenecken selbst festlegen, als Prozentsatz des Bildausschnitts:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/document-scanner \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.jpg" \
  -F 'settings={"corners": [{"x": 12, "y": 8}, {"x": 88, "y": 10}, {"x": 92, "y": 94}, {"x": 6, "y": 90}], "mode": "grayscale", "maxDimension": 3000}'
```

## Beispielantwort {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/receipt.jpg",
  "originalSize": 3150000,
  "processedSize": 410000,
  "width": 1700,
  "height": 2400,
  "detected": true,
  "corners": [
    { "x": 0.12, "y": 0.08 },
    { "x": 0.88, "y": 0.1 },
    { "x": 0.92, "y": 0.94 },
    { "x": 0.06, "y": 0.9 }
  ]
}
```

- `width` und `height` sind die Abmessungen des Scans, in Pixeln.
- `detected` ist `true`, wenn das Werkzeug den Seitenrand gefunden hat. Es ist `false`, wenn das Werkzeug keinen Seitenrand gefunden hat, und auch, wenn Sie `corners` festlegen.
- `corners` sind die Ecken, die das Werkzeug verwendet hat, in der Reihenfolge oben links, oben rechts, unten rechts, unten links. Die Werte sind Anteile des Bildausschnitts von 0 bis 1, keine Prozentsätze. Um sie erneut als Einstellung `corners` zu verwenden, multiplizieren Sie jeden Wert mit 100.

## Hinweise {#notes}

- Die automatische Erkennung funktioniert am besten, wenn die Seite vor einem einfarbigen Hintergrund mit einer anderen Helligkeit liegt, zum Beispiel eine weiße Seite auf einem dunklen Tisch.
- Wenn das Werkzeug keinen Seitenrand findet, verwendet es den gesamten Bildausschnitt. Die Anfrage schlägt nicht fehl, und `detected` ist `false`. Für ein besseres Ergebnis legen Sie `corners` selbst fest.
- Sie können die vier Ecken in beliebiger Reihenfolge angeben. Das Werkzeug ordnet sie in der Reihenfolge oben links, oben rechts, unten rechts, unten links.
- Die vier Ecken müssen verschiedene Punkte sein und eine konvexe Form bilden. Jede Seite muss mindestens 2 % des Bildausschnitts lang sein, und die Form muss mindestens 2 % des Bildausschnitts abdecken. Andernfalls schlägt die Anfrage mit einem `400`-Fehler fehl.
- Die Ausgabegröße ergibt sich aus den Seitenrändern im Foto. Das Werkzeug verkleinert den Scan, bis seine längste Seite nicht größer als `maxDimension` ist. Das Werkzeug vergrößert einen Scan nicht.
- Wenn der Scan mehr Pixel als [`MAX_RESIZE_OUTPUT_PIXELS`](/de/guide/configuration#env-max-resize-output-pixels) hat, schlägt die Anfrage mit einem `400`-Fehler fehl.
- Die EXIF-Ausrichtung wird vor der Erkennung angewendet, daher beziehen sich die Eckwerte auf das aufrecht ausgerichtete Foto.
- Transparente Bereiche werden weiß. Das Ausgabeformat entspricht dem Eingabeformat.
