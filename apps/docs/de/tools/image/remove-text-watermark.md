---
description: "Entfernt Textwasserzeichen automatisch aus Bildern, über feste Bereiche, die als Voreinstellung gespeichert sind, oder durch Texterkennung per OCR, und füllt die Lücke anschließend per LaMa-Inpainting."
i18n_source_hash: 3d32ce063caa
i18n_provenance: human
i18n_output_hash: b0cfc70dea3f
i18n_hash_version: 2
---

# Textwasserzeichen entfernen {#remove-text-watermark}

Erstellt die Löschmaske für Sie und füllt sie mit demselben LaMa-Inpainting, das der Objektradierer verwendet. Es muss nichts von Hand gezeichnet werden, daher läuft es über einen ganzen Stapel und über die API.

Es gibt zwei Wege, anzugeben, wo das Wasserzeichen sitzt, und sie lassen sich kombinieren:

- **Feste Bereiche.** Ein Rechteck, angegeben als Bruchteile des Bildes, etwa die untere rechte Ecke. Derselbe Bereich skaliert auf jede Fotogröße, sodass eine gespeicherte Voreinstellung einen Lieferanten abdeckt, dessen Wasserzeichen immer an derselben Stelle sitzt.
- **Erkennung.** OCR findet den Text, und nur dieser Text wird gelöscht. Sind Bereiche gesetzt, bleibt die Erkennung innerhalb davon, sodass Produktbeschriftungen an anderer Stelle im Bild unberührt bleiben.

## API-Endpunkt {#api-endpoint}

`POST /api/v1/tools/image/remove-text-watermark`

**Verarbeitung:** Asynchron (gibt 202 zurück, `/api/v1/jobs/{jobId}/progress` per SSE nach dem Status abfragen)

**Modell-Bundle:** `object-eraser-colorize` (1-2 GB), erforderlich. Die Detektoren `balanced` und `best` benötigen außerdem das Paket `ocr`. Der Detektor `fast` nutzt das im Image enthaltene Tesseract.

## Parameter {#parameters}

| Parameter | Typ | Erforderlich | Standard | Beschreibung |
|-----------|------|----------|---------|-------------|
| file | file | Ja | - | Bilddatei (Multipart) |
| regions | array | Nein | `[]` | Bis zu 8 Rechtecke `{x, y, width, height}`, jeweils als Bruchteil von 0 bis 1 des Bildes, von oben links gemessen. Erforderlich, außer `detect` ist aktiviert |
| detect | boolean | Nein | `false` | `false` löscht die Bereiche wie gezeichnet. `true` findet Text per OCR und löscht nur diesen, innerhalb der Bereiche, sofern welche angegeben sind |
| sensitivity | integer | Nein | `50` | 0-100. Höhere Werte löschen auch Text, bei dem sich der Detektor weniger sicher ist. Gilt für den Detektor `fast`, der pro Wort eine Konfidenz meldet |
| padding | integer | Nein | `20` | 0-100. Prozent der Höhe jedes Textfelds, die vor dem Löschen an jeder Seite hinzugefügt werden, damit weiche Kanten und Kantenglättung abgedeckt sind |
| detector | string | Nein | `"fast"` | `fast`, `balanced` oder `best` |
| language | string | Nein | `"en"` | `auto`, `en`, `de`, `fr`, `es`, `zh`, `ja`, `ko` oder `ar`. `fast` unterstützt `en`, `de`, `fr`, `es`, `zh` und `ja` |
| outputFormat | string | Nein | `"png"` | `png`, `jpeg`, `webp` oder `avif` |
| quality | integer | Nein | `95` | Ausgabequalität für `jpeg`, `webp` und `avif` (1-100). PNG ist immer verlustfrei |

## Beispielanfrage {#example-request}

Ein festes Wasserzeichen in der unteren rechten Ecke jedes Fotos:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/remove-text-watermark \
  -F "file=@product.jpg" \
  -F 'settings={"regions":[{"x":0.6,"y":0.85,"width":0.4,"height":0.15}],"outputFormat":"jpeg"}'
```

Erkennung, beschränkt auf den unteren Streifen:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/remove-text-watermark \
  -F "file=@product.jpg" \
  -F 'settings={"detect":true,"sensitivity":70,"regions":[{"x":0,"y":0.8,"width":1,"height":0.2}]}'
```

## Antwort {#response}

### Erste Antwort (202 Accepted) {#initial-response-202-accepted}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

### Endergebnis (per SSE) {#final-result-via-sse}

```json
{
  "phase": "complete",
  "percent": 100,
  "result": {
    "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "downloadUrl": "/api/v1/download/{jobId}/product_erased.jpg",
    "originalSize": 1800000,
    "processedSize": 640000
  }
}
```

## Voreinstellungen und Stapel {#presets-and-batches}

Auf der Werkzeugseite speichert **Voreinstellungen** die Bereiche und alle anderen Einstellungen unter einem Namen. Da Bereiche Bruchteile des Bildes sind, passt eine an einem Foto erstellte Voreinstellung auf jede andere Größe. Fügen Sie mehrere Dateien hinzu, um sie als Stapel zu verarbeiten, oder rufen Sie den Endpunkt einmal pro Datei aus einem Workflow wie n8n auf.

## Hinweise {#notes}

- Erfordert das Funktionspaket **object-eraser-colorize**. Gibt `409` mit dem Code `FEATURE_NOT_INSTALLED` zurück, wenn es nicht installiert ist. `balanced` und `best` geben `503` zurück, wenn das OCR-Paket fehlt.
- Findet die Erkennung keinen Text, kommt das Bild unverändert zurück, mit einer `warning` im Ergebnis.
- Ein erkanntes Feld gilt als innerhalb eines Bereichs, wenn mindestens die Hälfte seiner Fläche darin liegt. Ein Wort, das die Bereichsgrenze überschreitet, wird berücksichtigt, wenn der größere Teil innerhalb liegt.
- Die Erkennung liest das ganze Bild einmal und filtert danach nach Bereich. Sehr blasse oder stark stilisierte Wasserzeichen kann OCR übersehen. Senken Sie dafür die Empfindlichkeitsschwelle (erhöhen Sie `sensitivity`) oder verwenden Sie feste Bereiche.
- Animierte GIF-, WebP- und APNG-Dateien sowie mehrseitige TIFFs werden mit einem `400` und dem Code `MULTI_FRAME_UNSUPPORTED` abgelehnt. Teilen Sie die Datei zuvor in einzelne Bilder auf.
- Verwendet schnelles LaMa-Inpainting. Der Diffusionsmodus für hohe Qualität des Objektradierers wird hier nicht angeboten.
