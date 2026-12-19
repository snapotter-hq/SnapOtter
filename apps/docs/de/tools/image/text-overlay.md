---
description: "Formatierte Textüberlagerungen mit Schlagschatten und Hintergrundflächen hinzufügen."
i18n_source_hash: b4ee89d77bca
i18n_provenance: human
i18n_output_hash: 0ea356a104d3
i18n_hash_version: 2
---

# Textüberlagerung {#text-overlay}

Fügt Bildern formatierten Text mit optionalem Schlagschatten und halbtransparenter Hintergrundfläche hinzu. Geeignet für Titel, Bildunterschriften oder Anmerkungen auf Fotos.

## API-Endpunkt {#api-endpoint}

`POST /api/v1/tools/image/text-overlay`

Nimmt Multipart-Formulardaten mit einer Bilddatei und einem JSON-Feld `settings` entgegen.

## Parameter {#parameters}

| Parameter | Typ | Erforderlich | Standard | Beschreibung |
|-----------|------|----------|---------|-------------|
| text | string | Ja | - | Zu überlagernder Text. Es gibt keine feste Längenbegrenzung; die Größe der Einstellungsnutzlast ist die Grenze. |
| fontSize | number | Nein | `48` | Schriftgröße in Pixeln (8 bis 200) |
| color | string | Nein | `"#FFFFFF"` | Textfarbe im Hexformat (`#RRGGBB`) |
| position | string | Nein | `"bottom"` | Platzierung: `top`, `center`, `bottom` oder `custom`, um den Text bei `x` und `y` zu platzieren |
| x | number | Nein | `50` | Horizontale Mitte des Textblocks als Prozentsatz der Bildbreite (0 bis 100). Wird nur verwendet, wenn `position` den Wert `custom` hat |
| y | number | Nein | `50` | Vertikale Mitte des Textblocks als Prozentsatz der Bildhöhe (0 bis 100). Wird nur verwendet, wenn `position` den Wert `custom` hat |
| wrap | boolean | Nein | `true` | Langen Text auf mehrere Zeilen umbrechen |
| maxWidth | number | Nein | `90` | Maximale Breite einer umbrochenen Zeile als Prozentsatz der Bildbreite (10 bis 100) |
| backgroundBox | boolean | Nein | `false` | Ein halbtransparentes Hintergrundrechteck hinter dem Text anzeigen |
| backgroundColor | string | Nein | `"#000000"` | Farbe der Hintergrundfläche im Hexformat (`#RRGGBB`) |
| shadow | boolean | Nein | `true` | Einen Schlagschatten hinter dem Text anwenden |

## Beispielanfrage {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "Hello World", "fontSize": 64, "color": "#FFFFFF", "position": "bottom", "shadow": true}'
```

An einer benutzerdefinierten Position platziert, auf die halbe Bildbreite umbrochen:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "A longer caption that wraps", "fontSize": 40, "position": "custom", "x": 30, "y": 20, "maxWidth": 50}'
```

Mit einer Hintergrundfläche:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "Caption", "fontSize": 36, "position": "bottom", "backgroundBox": true, "backgroundColor": "#000000"}'
```

## Beispielantwort {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 2470000
}
```

## Hinweise {#notes}

- Bei `top`, `center` und `bottom` wird der Text horizontal zentriert. `top` und `bottom` halten einen Randabstand zur Kante, der der Schriftgröße entspricht.
- Bei `custom` wird der Block auf `x` und `y` zentriert und im Bild gehalten, sofern er hineinpasst.
- Umbrochene Zeilen werden zentriert. Ein einzelnes Wort, das breiter als `maxWidth` ist, wird zwischen Zeichen umbrochen.
- Der Schlagschatten verwendet einen Versatz von 2px mit 3px Weichzeichnung bei 70 % schwarzer Deckkraft.
- Die Hintergrundfläche erstreckt sich über die gesamte Bildbreite bei 70 % Deckkraft und deckt den Textblock samt Abstand von 0,4-mal der Schriftgröße oberhalb und unterhalb ab.
- Der Text wird mit der serifenlosen Standardschriftart des Servers gerendert.
- Animierte GIF- und WebP-Eingaben erhalten den Text auf jedem Frame.
- Text, der auf einer Seite größer als 32767 Pixel gerendert würde, wird mit einem 400 abgelehnt. Verwenden Sie eine kleinere Schriftgröße oder einen kürzeren Text.
- Das Ausgabeformat entspricht dem Eingabeformat. HEIC-, RAW-, PSD- und SVG-Eingaben werden vor der Verarbeitung automatisch dekodiert.
