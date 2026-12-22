---
description: "Ein Video mit einfarbigen Balken, einer unscharfen Füllung oder einem Zuschnitt an ein sociales Seitenverhältnis anpassen."
i18n_source_hash: 85ecab94a80b
i18n_provenance: machine
i18n_output_hash: 7bcacae29339
i18n_hash_version: 2
---

# Seitenverhältnis auffüllen {#aspect-pad}

Passen Sie ein Video in ein Zielseitenverhältnis ein. Das Tool kann einfarbige Balken hinzufügen, den zusätzlichen Platz mit einer unscharfen Kopie des Videos füllen oder das Bild auf die Zielform zuschneiden.

## API-Endpunkt {#api-endpoint}

`POST /api/v1/tools/video/aspect-pad`

Akzeptiert Multipart-Formulardaten mit einer Videodatei und einem JSON-Feld `settings`.

## Parameter {#parameters}

| Parameter | Typ | Erforderlich | Standard | Beschreibung |
|-----------|------|----------|---------|-------------|
| target | string | Nein | `"9:16"` | Zielseitenverhältnis: `16:9`, `9:16`, `1:1`, `4:5`, `4:3`, `3:4` oder `custom` |
| ratioW | integer | Nein | `1` | Breite des benutzerdefinierten Verhältnisses (1-100), verwendet wenn `target` auf `custom` steht |
| ratioH | integer | Nein | `1` | Höhe des benutzerdefinierten Verhältnisses (1-100), verwendet wenn `target` auf `custom` steht |
| fill | string | Nein | `"pad"` | Art der Zielerreichung: `pad`, `blur` oder `crop` |
| color | string | Nein | `"#000000"` | Hex-Farbe für die Balken, wenn `fill` auf `pad` steht (z. B. `"#000000"` für Schwarz) |
| blur | number | Nein | `20` | Gaußscher Weichzeichner-Sigma für den Hintergrund, wenn `fill` auf `blur` steht (2-50) |

## Presets und Füllmodi {#presets-and-fill-modes}

Vier Presets decken die üblichen Social-Formate ab. Die Ausgabe behält die Auflösung der Quelle, die Leinwand wächst (oder wird zugeschnitten) also um das Video herum, statt in einer festen Pixelgröße zu rendern.

| Preset | Übliche Verwendung |
|--------|-------------|
| `9:16` | Reels, TikTok, Shorts, Stories |
| `4:5` | Instagram-Feed-Beiträge |
| `1:1` | Quadratische Feed-Beiträge |
| `16:9` | YouTube und anderes Querformat |

Für jede andere Form setzen Sie `target` auf `custom` und übergeben `ratioW` und `ratioH` als ganze Zahlen von 1 bis 100. Zum Beispiel ergeben `ratioW: 21` und `ratioH: 9` ein 21:9-Ultrawide-Bild.

Die Einstellung `fill` entscheidet, was mit dem Platz zwischen Video und Zielverhältnis geschieht:

| Modus | Ergebnis |
|------|--------|
| `pad` | Behält das Bild in seiner nativen Größe und fügt einfarbige Balken in `color` darum herum hinzu. |
| `blur` | Behält das Bild in seiner nativen Größe über einer unscharfen, skalierten Kopie des Videos. `blur` legt die Stärke der Unschärfe fest, von 2 bis 50. |
| `crop` | Skaliert das Video, bis es die Zielform abdeckt, und schneidet den Überstand ab. Die Leinwand ist das größte Zielverhältnis, das in die Quelle passt, sodass der Zuschnitt das Video nie hochskaliert. |

Um beispielsweise einen Querformat-Clip für einen Instagram-Feed-Beitrag zuzuschneiden:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/aspect-pad \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"target": "4:5", "fill": "crop"}'
```

## Beispielanfrage {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/aspect-pad \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"target": "1:1", "color": "#ffffff"}'
```

## Beispielantwort {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip.mp4",
  "originalSize": 12500000,
  "processedSize": 13200000
}
```

## Hinweise {#notes}

- Wenn die Quelle bereits dem Zielverhältnis entspricht, gibt es keine Balken hinzuzufügen und die Ausgabe behält die Abmessungen der Quelle.
- Verwenden Sie `9:16` für vertikale/Hochformat-Social-Media-Formate (TikTok, Reels, Shorts) und `4:5` für Instagram-Feed-Beiträge, die mehr vertikalen Platz als 1:1 bieten, ohne die Höhe eines ganzen Reels.
- Die Audiospur wird ohne Neukodierung kopiert, und die Ausgabe behält den Container der Eingabe.
- Für unscharfe Auffüllung anstelle einer einfarbigen Fläche setzen Sie `fill` auf `blur`.
