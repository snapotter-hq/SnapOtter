---
description: "Platziert ein Design mit perspektivischer Verzerrung auf einer Smartphone-, Laptop-, Poster-, Tassen- oder T-Shirt-Vorlage oder auf Ihrem eigenen Vorlagenbild."
i18n_source_hash: fd56c74fd8d0
i18n_provenance: machine
i18n_output_hash: 73339d7d1258
i18n_hash_version: 2
---

# Mockup-Generator {#mockup-generator}

Platzieren Sie ein Design auf einer Produktvorlage. Das Design wird per perspektivischer Transformation auf den Bildschirm oder Druckbereich der Vorlage verzerrt und anschließend mit optionalem Schatten und Hintergrund zusammengesetzt. Die integrierten Vorlagen umfassen Smartphones, Tablets, Laptops, einen Monitor, Poster, eine Tasse und ein T-Shirt. Der benutzerdefinierte Modus verwendet Ihr eigenes Vorlagenbild und die vier Ecken des Druckbereichs.

## API-Endpunkt {#api-endpoint}

`POST /api/v1/tools/image/mockup-generator`

Akzeptiert Multipart-Formulardaten mit einer Bilddatei (dem Design) und einem JSON-Feld `settings`. Senden Sie im benutzerdefinierten Modus zwei Bilddateien: zuerst das Design, danach Ihr Vorlagenbild.

## Parameter {#parameters}

| Parameter | Typ | Erforderlich | Standard | Beschreibung |
|-----------|-----------|-----------|-----------|-----------|
| template | string | Nein | `"iphone"` | Integrierte Vorlagen-ID oder `"custom"` |
| customCorners | array | Nein | Rechteck mit 10 % Einzug | Vier `{x, y}`-Punkte, jeweils 0-1, als Anteile des Vorlagenbilds, im Uhrzeigersinn oben links beginnend. Nur im benutzerdefinierten Modus |
| fit | string | Nein | `"cover"` | Wie das Design den Druckbereich füllt: `cover`, `contain` oder `stretch` |
| backgroundType | string | Nein | `"transparent"` | `transparent`, `solid`, `linear-gradient` oder `radial-gradient` |
| backgroundColor | string | Nein | `"#f3f4f6"` | Hex-Farbe für den einfarbigen Hintergrund |
| gradientStops | array | Nein | lila Verlauf | Zwei oder mehr `{color, position}`-Stopps (Position 0-100) |
| gradientAngle | number | Nein | `135` | Winkel des linearen Verlaufs (0-360) |
| padding | integer | Nein | `0` | Abstand um das Mockup in Pixeln (0-256) |
| shadowPreset | string | Nein | `"none"` | `none`, `subtle`, `medium` oder `dramatic` |
| outputFormat | string | Nein | `"png"` | `png`, `jpeg` oder `webp` |

Integrierte Vorlagen-IDs: `iphone`, `iphone-dark`, `ipad`, `ipad-dark`, `macbook`, `macbook-dark`, `phone-tilted`, `monitor`, `poster-frame`, `poster-angled`, `mug`, `tshirt`.

## Beispielanfrage {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/mockup-generator \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@design.png" \
  -F 'settings={"template": "phone-tilted", "backgroundType": "solid", "padding": 48, "shadowPreset": "medium"}'
```

Benutzerdefinierte Vorlage:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/mockup-generator \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@design.png" \
  -F "file=@my-template.jpg" \
  -F 'settings={"template": "custom", "customCorners": [{"x":0.2,"y":0.25},{"x":0.78,"y":0.22},{"x":0.8,"y":0.7},{"x":0.19,"y":0.72}]}'
```

## Beispielantwort {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/design-mockup.png",
  "originalSize": 48000,
  "processedSize": 210000,
  "template": "phone-tilted",
  "width": 1600,
  "height": 1600,
  "designCorners": [
    { "x": 470, "y": 300 },
    { "x": 970, "y": 240 },
    { "x": 1030, "y": 1200 },
    { "x": 420, "y": 1270 }
  ]
}
```

## Hinweise {#notes}

- `designCorners` gibt die Pixelposition der vier Design-Ecken in der Ausgabe an (oben links, oben rechts, unten rechts, unten links), nachdem Abstand und Schatten angewendet wurden.
- Die vier benutzerdefinierten Ecken müssen in dieser Reihenfolge eine konvexe Form bilden. Eine Schleifen- oder konkave Form wird mit einem 400 abgelehnt.
- Die Vorlagen Tasse und T-Shirt verwenden einen flachen Druckbereich mit leichter Schattierung. Das Design wird nicht um die Rundung der Tasse gewölbt.
- Bei `contain` bleibt jeder nicht abgedeckte Teil eines Geräte-Bildschirms schwarz, und jeder nicht abgedeckte Teil eines Druckbereichs zeigt das Produkt.
- Die Ausgabegröße folgt der Vorlage (oder Ihrem Vorlagenbild) zuzüglich Abstand und Schatten und unterliegt denselben Ausgabelimits wie Größe ändern.
