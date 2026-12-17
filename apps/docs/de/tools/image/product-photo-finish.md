---
description: "Beschneidet Studio-Produktfotos um das Objekt und hebt die Belichtung pro Bild an, mit KI-Hintergrundentfernung für den Zuschnitt."
i18n_source_hash: b14198dcf003
i18n_provenance: machine
i18n_output_hash: bee4433e4016
i18n_hash_version: 2
---

# Produktfoto-Feinschliff {#product-photo-finish}

Findet das Objekt in einem Studio-Produktfoto, beschneidet es mit einem Rand und hebt die Belichtung für jedes Bild an. Es ist für alles gedacht, was auf einer einfarbigen Studiohohlkehle fotografiert wurde: Der Zuschnitt folgt dem Objekt statt dem Hintergrund, sodass Verlaufshintergründe, weiche Schatten und Requisiten am Bildrand ihn nicht aus dem Tritt bringen, wie es bei Auto Trim von Smart Crop passieren kann.

## API-Endpunkt {#api-endpoint}

`POST /api/v1/tools/image/product-photo-finish`

**Verarbeitung:** Asynchron (gibt 202 zurück, den Status per SSE über `/api/v1/jobs/{jobId}/progress` abfragen)

**Modell-Bundle:** `background-removal` (4-5 GB), für jedes Bild erforderlich

## Parameter {#parameters}

| Parameter | Typ | Erforderlich | Standard | Beschreibung |
|-----------|------|----------|---------|-------------|
| file | file | Ja | - | Bilddatei (Multipart) |
| margin | integer | Nein | `6` | Abstand um das Objekt, in Prozent der Objektgröße, auf beide Seiten verteilt (0-50). Der Standard lässt auf jeder Seite 3 % frei. Gleiche Bedeutung wie der Rand im Trim-Modus von Smart Crop |
| liftStrength | number | Nein | `1` | Multiplikator für die Belichtungsanhebung (0-2). `0` lässt die Belichtung unverändert und `1` ist die kalibrierte Regel |
| backdrop | string | Nein | `"keep"` | `keep` belässt den ursprünglichen Hintergrund im Zuschnitt. `color` setzt das Objekt auf `backgroundColor` frei |
| backgroundColor | string | Nein | `"#ffffff"` | Sechsstellige Hex-Farbe, die verwendet wird, wenn `backdrop` auf `color` steht |
| outputFormat | string | Nein | `"png"` | `png`, `jpeg`, `webp` oder `avif` |
| quality | integer | Nein | `95` | Ausgabequalität für `jpeg`, `webp` und `avif` (1-100). PNG ist immer verlustfrei |

## Beispielanfrage {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/product-photo-finish \
  -F "file=@teapot.jpg" \
  -F 'settings={"margin":6,"backdrop":"color","backgroundColor":"#ffffff","outputFormat":"jpeg"}'
```

## Antwort {#response}

### Erste Antwort (202 Accepted) {#initial-response-202-accepted}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

### Endergebnis (über SSE) {#final-result-via-sse}

```json
{
  "phase": "complete",
  "percent": 100,
  "result": {
    "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "downloadUrl": "/api/v1/download/{jobId}/teapot_finished.jpg",
    "originalSize": 2400000,
    "processedSize": 910000
  }
}
```

## So funktioniert es {#how-it-works}

1. Die Hintergrundentfernung liefert eine Maske in voller Auflösung. Der Rahmen um jedes Pixel mit einem Alphawert von 40 oder mehr ist das Objekt. Weichere Pixel, etwa ein Schatten, bleiben außerhalb.
2. Der Rahmen wird um `margin` erweitert und aus dem Originalfoto geschnitten, sodass der Rand echter Hintergrund ist und keine aufgefüllte Fläche.
3. Der Median am Rand und die mittlere Luminanz der Bildmitte werden auf einer verkleinerten Fassung gemessen.
4. Eine Gamma-Anhebung wird in voller Auflösung angewendet: `g = clamp(0.62 + 0.0011 * centreLuminance, 0.66, 0.88)`. Dunkle Objekte erhalten die stärkste Anhebung, helles Porzellan bewegt sich kaum. `liftStrength` skaliert, wie weit sich Gamma von 1 entfernt.
5. Ein Hintergrund mit einem Randmedian unter 60 gilt als schwarz. Er wird nie angehoben. Ein kleiner Schwarzpunkt-Zug, ein Viertel des Wegs zur Hintergrundhelligkeit und nie mehr als 20, vertieft die Schwarztöne und behält ein wenig Grau.
6. Ist `backdrop` auf `color` gesetzt, wird das Objekt auf die gewählte Farbe freigestellt.

## Hinweise {#notes}

- Erfordert das Feature-Bundle **background-removal**. Gibt `409` mit dem Code `FEATURE_NOT_INSTALLED` zurück, wenn es nicht installiert ist.
- Der Job schlägt mit einem Eingabefehler fehl, wenn im Bild kein Objekt gefunden wird.
- Animierte GIF-, WebP- und APNG-Dateien sowie mehrseitige TIFFs werden mit `400` und dem Code `MULTI_FRAME_UNSUPPORTED` abgelehnt, weil das Werkzeug jeweils ein Bild bearbeitet. Teile die Datei zuerst in einzelne Bilder auf.
- Ein 16-Bit-PNG oder -TIFF bleibt 16-Bit, wenn das Ausgabeformat PNG ist und `backdrop` auf `keep` steht. Bei einem farbigen Hintergrund oder bei JPEG-, WebP- oder AVIF-Ausgabe ist das Ergebnis 8-Bit.
- Alles außer Rand, Anhebungsstärke, Hintergrund und Ausgabeformat wird pro Bild abgeleitet. Die Standardwerte wurden an einer Reihe von handbearbeiteten Studiofotos kalibriert, daher `liftStrength` nach Geschmack einstellen.
