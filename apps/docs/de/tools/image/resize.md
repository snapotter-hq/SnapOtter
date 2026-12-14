---
description: "Ändere die Größe von Bildern nach Pixeln, Prozent, physischer Größe bei gewählter DPI oder mit Anpassungsmodi."
i18n_source_hash: e46d9f139a0b
i18n_provenance: human
i18n_output_hash: 01c947acaedb
i18n_hash_version: 2
---

# Bildgröße ändern {#resize}

Ändere die Größe von Bildern durch Angabe exakter Pixelabmessungen, einer physischen Größe in Zentimetern, Millimetern oder Zoll bei gewählter DPI, eines prozentualen Skalierungsfaktors oder eines Anpassungsmodus, der steuert, wie sich das Bild an die Zielabmessungen anpasst.

## API-Endpunkt {#api-endpoint}

`POST /api/v1/tools/image/resize`

Akzeptiert Multipart-Formulardaten mit einer Bilddatei und einem JSON-Feld `settings`.

## Parameter {#parameters}

| Parameter | Typ | Erforderlich | Standard | Beschreibung |
|-----------|------|----------|---------|-------------|
| width | number | Nein | - | Zielbreite in Pixeln, wenn `unit` gleich `px` ist (maximal 16383), sonst eine physische Größe in der gewählten Einheit |
| height | number | Nein | - | Zielhöhe in Pixeln, wenn `unit` gleich `px` ist (maximal 16383), sonst eine physische Größe in der gewählten Einheit |
| unit | string | Nein | `"px"` | Einheit für `width` und `height`: `px`, `cm`, `mm` oder `in`. Physische Einheiten werden bei `dpi` in Pixel umgerechnet und lassen sich nicht mit `percentage` oder `preset` kombinieren |
| dpi | integer | Nein | `300` | Druckauflösung, mit der physische Einheiten umgerechnet und in die Ausgabe geschrieben wird, von 1 bis 2400 |
| fit | string | Nein | `"contain"` | Wie das Bild an die Abmessungen angepasst wird: `contain`, `cover`, `fill`, `inside`, `outside` |
| withoutEnlargement | boolean | Nein | `false` | Hochskalieren verhindern, wenn das Bild kleiner als das Ziel ist |
| percentage | number | Nein | - | Nach Prozent skalieren (z. B. 50 für halbe Größe) |
| preset | string | Nein | - | ID einer Social-Media-Zeichenfläche aus der Liste unten. Legt Breite und Höhe fest und setzt `fit` standardmäßig auf `cover` |
| background | string | Nein | - | Sechsstellige Hex-Farbe für den Rand bei `fit: "contain"` (z. B. `"#ffffff"`). Ohne Angabe bleiben Formate mit Alpha-Kanal transparent, und JPEG wird mit Schwarz aufgefüllt |

Mindestens eines von `width`, `height`, `percentage` oder `preset` muss angegeben werden. Ein Preset legt die Größe fest und darf daher nicht zusammen mit `width`, `height` oder `percentage` gesendet werden.

### Anpassungsmodi {#fit-modes}

- **contain** - Größe so ändern, dass das Bild in die Abmessungen passt, unter Beibehaltung des Seitenverhältnisses (kann Leerraum lassen)
- **cover** - Größe so ändern, dass das Bild die Abmessungen ausfüllt, unter Beibehaltung des Seitenverhältnisses (kann zuschneiden)
- **fill** - Genau auf die Abmessungen strecken (ignoriert das Seitenverhältnis)
- **inside** - Wie `contain`, aber nur herunterskalieren, niemals hochskalieren
- **outside** - Wie `cover`, aber nur herunterskalieren, niemals hochskalieren

### Social-Media-Presets {#social-media-presets}

Ein `preset` benennt die Zeichenfläche einer Plattform und liefert deren exakte Breite und Höhe, sodass Sie die Pixel nicht selbst ausrechnen müssen. Ein einzelnes Preset füllt die Zeichenfläche durch Zuschneiden (`fit: "cover"`). Setzen Sie `fit: "contain"`, um stattdessen mit Rändern einzupassen, und wählen Sie mit `background` die Farbe des Rands. Die API lehnt eine unbekannte Preset-ID ab.

- Instagram: `instagram-post-square`, `instagram-story`, `instagram-profile`, `instagram-landscape-post`, `instagram-portrait-post`
- Twitter/X: `x-post-image`, `x-header`, `x-profile`
- Facebook: `facebook-post-image`, `facebook-cover`, `facebook-profile`, `facebook-event-cover`
- YouTube: `youtube-thumbnail`, `youtube-channel-banner`, `youtube-profile`
- LinkedIn: `linkedin-post-image`, `linkedin-banner`, `linkedin-profile`
- TikTok: `tiktok-video-cover`, `tiktok-profile`
- WhatsApp: `whatsapp-profile`
- Pinterest: `pinterest-pin`
- Threads: `threads-post-image`

### Physische Größen {#physical-sizes}

Setze `unit` auf `cm`, `mm` oder `in`, um `width` und `height` als gedruckte Größe statt als Pixelraster anzugeben. Jede Seite wird bei `dpi` mit `Math.round` in Pixel umgerechnet, aus 3,5 cm bei 300 DPI werden also 413 px. Gib eine Abmessung an, und die andere folgt dem Seitenverhältnis der Quelle, genau wie im Pixelmodus.

Der physische Modus prüft das Seitenlimit von 16383 Pixeln und die Gesamtpixelgrenze an der umgerechneten Größe, nicht an der Zahl, die du gesendet hast. Er schreibt die DPI in den Dichte-Tag der Ausgabe, damit die Datei in der gewünschten Größe gedruckt wird. `dpi` ist standardmäßig 300 und akzeptiert ganze Zahlen von 1 bis 2400.

Eine physische Größe lässt sich nicht mit `percentage` oder `preset` kombinieren. Sie wird außerdem für animierte APNGs, mehrseitige TIFFs und Ausgabeformate abgelehnt, die keinen Dichte-Tag speichern können (WebP, GIF, AVIF, JXL). Konvertiere die Datei zuerst zu PNG, JPEG oder TIFF oder ändere die Größe nach Pixeln.

## Beispielanfrage {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"width": 800, "height": 600, "fit": "contain"}'
```

Nach Prozent skalieren:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"percentage": 50}'
```

Auf eine gedruckte Größe skalieren:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"width": 3.5, "unit": "cm", "dpi": 300}'
```

## Beispielantwort {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 980000
}
```

## Hinweise {#notes}

- Die maximale Abmessung beträgt 16383 Pixel auf jeder Achse (Grenze von Sharp/libvips).
- Das Ausgabeformat entspricht dem Eingabeformat. HEIC-, RAW-, PSD- und SVG-Eingaben werden vor der Verarbeitung automatisch dekodiert.
- Die EXIF-Orientierung wird vor der Größenänderung automatisch angewendet.
- Das Flag `withoutEnlargement` ist nützlich für die Stapelverarbeitung, bei der einige Bilder bereits kleiner als das Ziel sein können.
