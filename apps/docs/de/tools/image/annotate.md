---
description: "Zeichnen Sie Pfeile, Formen, Textbeschriftungen, Hervorhebungen und weichgezeichnete Bereiche auf ein Bild."
i18n_source_hash: 4f89f3a0faaa
i18n_provenance: machine
i18n_output_hash: 7a2d0c074428
i18n_hash_version: 2
---

# Bild kommentieren {#annotate}

Versehen Sie ein Bild mit Pfeilen, Rechtecken, Kreisen, Linien, Text, Freihandstrichen, Hervorhebungen und weichgezeichneten Bereichen. Das Werkzeug öffnet direkt eine Zeichenfläche mit einem roten Pfeil als Standard, sodass sich ein Screenshot in wenigen Sekunden beschriften lässt.

## Die Zeichenfläche verwenden {#using-the-canvas}

Laden Sie ein Bild hoch, wählen Sie ein Werkzeug und ziehen Sie auf dem Bild, um zu zeichnen. Die Zeichenfläche nutzt die Zeichenbühne des Bildeditors, daher bleiben Objekte bearbeitbar, bis Sie sie anwenden.

| Werkzeug | Tastenkürzel | Was es zeichnet |
|------|----------|---------------|
| Pfeil | `A` | Einen Pfeil vom Druckpunkt bis zum Loslassen |
| Rechteck | `R` | Ein Rechteck |
| Kreis | `O` oder `E` | Eine Ellipse. Mit gehaltener Shift-Taste entsteht ein perfekter Kreis |
| Linie | `L` | Eine gerade Linie. Mit gehaltener Shift-Taste rastet sie gerade ein |
| Text | `T` | Klicken, dann tippen |
| Zeichnen | `D` | Ein Freihandstrich |
| Hervorheben | `H` | Ein durchscheinender Markerstrich |
| Weichzeichnen | `B` | Ein weichgezeichneter Bereich, um sensible Details zu verbergen |
| Auswählen | `V` | Wählt platzierte Objekte aus, verschiebt sie und ändert ihre Größe |

Rückgängig ist `Ctrl+Z` (`Cmd+Z` unter macOS) und Wiederherstellen ist `Ctrl+Shift+Z` oder `Ctrl+Y`. `Delete` oder `Backspace` entfernt die ausgewählten Objekte. Tastenkürzel werden ignoriert, solange Sie in ein Textfeld tippen.

### Bedienelemente im Panel {#panel-controls}

- **Farbe:** eine Reihe von Farbfeldern plus ein Farbwähler für eigene Farben. Der Standard ist Rot (`#EF4444`).
- **Formfüllung:** `Outline`, `Tint` oder `Solid`, für Rechtecke und Kreise.
- **Strichstärke:** die Linienstärke. Der Standard ist 4 px.
- **Schriftgröße:** für das Text-Werkzeug.
- **Weichzeichnergröße** und **Weichzeichnerstärke:** für das Weichzeichnen-Werkzeug.
- **Rückgängig**, **Wiederherstellen**, **Auswahl löschen**, **Alles löschen** und **An Ansicht anpassen**.
- **Ausgabeformat:** `Same as original`, PNG, JPEG, WebP, AVIF oder TIFF, mit einem **Qualität**-Regler für verlustbehaftete Formate.

**Anmerkungen anwenden** bleibt deaktiviert, bis Sie mindestens eine Anmerkung gezeichnet haben.

### Nach dem Anwenden {#after-you-apply}

Der Server rendert die Anmerkungen in voller Auflösung auf Ihr Originalbild, und das Ergebnis öffnet sich in einem Vorher-Nachher-Vergleich. Klicken Sie auf **Einstellungen anpassen**, um mit unveränderten Objekten zur Zeichenfläche zurückzukehren, sie zu ändern und erneut anzuwenden. Beim Verlassen des Werkzeugs wird die Zeichenfläche geleert.

## API-Endpunkt {#api-endpoint}

`POST /api/v1/tools/image/annotate`

Akzeptiert Multipart-Formulardaten mit einem Bild `file` und einem JSON-Feld `settings`. Sie können einen weiteren `file`-Teil senden: ein transparentes PNG, das über das Bild gelegt wird (siehe [Overlay-Modus](#overlay-mode)).

## Parameter {#parameters}

| Parameter | Typ | Erforderlich | Standard | Beschreibung |
|-----------|------|----------|---------|-------------|
| annotations | array | Nein | `[]` | Bis zu 200 Anmerkungen, der Reihe nach gezeichnet (siehe unten) |
| format | string | Nein | `"auto"` | `auto` behält das Eingabeformat bei. Andernfalls `png`, `jpeg`, `jpg`, `webp`, `avif` oder `tiff` |
| quality | number | Nein | `95` | Ausgabequalität für verlustbehaftete Formate (1 bis 100) |

### Anmerkungselemente {#annotation-items}

Koordinaten und Größen sind in Pixeln des Quellbilds angegeben.

| Feld | Typ | Standard | Beschreibung |
|-------|------|---------|-------------|
| type | string | - | Erforderlich. `arrow`, `rect`, `ellipse`, `line`, `text` oder `blur` |
| x, y | number | `0` | Obere linke Ecke (Startpunkt für `arrow` und `line`; Textursprung für `text`). 0 bis 50000 |
| width, height | number | `100` | Größe der Form oder des weichgezeichneten Bereichs. 1 bis 50000 |
| x2, y2 | number | - | Endpunkt für `arrow` und `line`. Ohne Angabe ist das Ende `x + width`, `y` |
| points | number[] | - | Flache Liste von Koordinaten. Für `arrow` und `line` überschreiben die ersten vier Werte (`x1, y1, x2, y2`) die anderen Positionsfelder. Bis zu 2000 Werte |
| text | string | - | Text eines `text`-Elements, bis zu 1000 Zeichen |
| color | string | `"#EF4444"` | Strich-, Pfeil- oder Textfarbe im Hex-Format (`#RRGGBB`) |
| fill | string | - | Füllfarbe für `rect` und `ellipse`. Ohne Angabe hat die Form nur einen Umriss. Bei Pfeilen färbt sie nur die Pfeilspitze |
| strokeWidth | number | `4` | Linienstärke (1 bis 100) |
| fontSize | number | `28` | Textgröße in Pixeln (8 bis 300) |
| opacity | number | `1` | Von `0.05` bis `1` |
| blurSigma | number | `12` | Weichzeichnerstärke für `blur`-Elemente (1 bis 100) |

## Beispielanfrage {#example-request}

Ein Pfeil, ein umrahmter Bereich und eine Beschriftung:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/annotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@screenshot.png" \
  -F 'settings={"annotations": [
    {"type": "arrow", "x": 80, "y": 420, "x2": 300, "y2": 260, "color": "#EF4444", "strokeWidth": 6},
    {"type": "rect", "x": 280, "y": 200, "width": 240, "height": 90, "color": "#EF4444"},
    {"type": "text", "x": 280, "y": 160, "text": "Click here", "fontSize": 32, "color": "#EF4444"}
  ]}'
```

Einen Bereich weichzeichnen, etwa eine E-Mail-Adresse:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/annotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@screenshot.png" \
  -F 'settings={"annotations": [{"type": "blur", "x": 120, "y": 64, "width": 320, "height": 36, "blurSigma": 16}], "format": "png"}'
```

### Overlay-Modus {#overlay-mode}

Senden Sie einen zweiten `file`-Teil mit einem transparenten PNG, um Ihre eigene Zeichenebene über das Bild zu legen. Das Overlay wird auf die Bildgröße gestreckt und sollte daher das Seitenverhältnis des Bilds haben. So übermittelt die Web-Zeichenfläche ihre Zeichnung. Sie können es mit `annotations` kombinieren.

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/annotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F "file=@markup-layer.png" \
  -F 'settings={"format": "jpeg", "quality": 90}'
```

## Beispielantwort {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/screenshot.png",
  "originalSize": 812000,
  "processedSize": 845000
}
```

## Hinweise {#notes}

- Elemente werden in der angegebenen Reihenfolge gezeichnet: Zuerst werden die weichgezeichneten Bereiche auf die Originalpixel angewendet, danach die übrigen Elemente darüber. Ein Weichzeichner macht einen darüberliegenden Pfeil oder Text nie unscharf.
- Animierte GIF-, WebP- und APNG-Eingaben behalten alle Einzelbilder, und jedes Einzelbild erhält dieselben Anmerkungen.
- Text verwendet die Standard-Sans-Serif-Schrift des Servers und bricht am rechten Bildrand um. Text, der zu groß dargestellt würde, wird mit einem 400-Fehler abgelehnt. Verwenden Sie eine kleinere Schriftgröße oder kürzeren Text.
- Weichzeichnen ist in der Ausgabedatei destruktiv: Die verdeckten Pixel lassen sich aus dem Ergebnis nicht wiederherstellen.
- Wenn `format` auf `auto` gesetzt ist, entspricht die Ausgabe dem Eingabeformat. HEIC-, RAW-, PSD- und SVG-Eingaben werden vor der Verarbeitung dekodiert.
