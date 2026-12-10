---
description: "Ändere die Größe von Bildern nach Pixeln, Prozent oder mit Anpassungsmodi."
i18n_source_hash: 156bd44896ea
i18n_provenance: human
i18n_output_hash: bbef819c40ce
i18n_hash_version: 2
---

# Bildgröße ändern {#resize}

Ändere die Größe von Bildern durch Angabe exakter Pixelabmessungen, eines prozentualen Skalierungsfaktors oder eines Anpassungsmodus, der steuert, wie sich das Bild an die Zielabmessungen anpasst.

## API-Endpunkt {#api-endpoint}

`POST /api/v1/tools/image/resize`

Akzeptiert Multipart-Formulardaten mit einer Bilddatei und einem JSON-Feld `settings`.

## Parameter {#parameters}

| Parameter | Typ | Erforderlich | Standard | Beschreibung |
|-----------|------|----------|---------|-------------|
| width | integer | Nein | - | Zielbreite in Pixeln (maximal 16383) |
| height | integer | Nein | - | Zielhöhe in Pixeln (maximal 16383) |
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
