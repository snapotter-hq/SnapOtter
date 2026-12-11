---
description: "Die Bilder extrahieren, die ein PDF in ihrer Originalauflösung einbettet."
i18n_source_hash: 693018f3567b
i18n_provenance: machine
i18n_output_hash: 923fb958ee2c
i18n_hash_version: 2
---

# Bilder aus PDF extrahieren {#extract-pdf-images}

Die im PDF gespeicherten Bildobjekte als eigene Bilddateien herausziehen, und zwar in der Auflösung, in der sie eingebettet wurden. Das unterscheidet sich von [PDF zu Bild](/de/tools/pdf/pdf-to-image): Jenes Werkzeug rastert ganze Seiten mit einer gewählten DPI, dieses liefert die Originalbilder und lässt das Seitenlayout zurück.

## API-Endpunkt {#api-endpoint}

`POST /api/v1/tools/pdf/extract-pdf-images`

Akzeptiert Multipart-Formulardaten mit einer PDF-Datei und einem optionalen JSON-Feld `settings`.

## Parameter {#parameters}

| Parameter | Typ | Erforderlich | Standard | Beschreibung |
|-----------|------|----------|---------|-------------|
| pages | string | Nein | `"all"` | Zu lesende Seiten: `all` oder eine Liste wie `1-3, 5, 8-10` |
| minSize | integer | Nein | `0` | Bilder überspringen, die schmaler oder niedriger als diese Pixelzahl sind (0-16383). 0 behält jede Größe |
| format | string | Nein | `"original"` | `original` behält die im PDF gespeicherten Bytes. `png` oder `jpg` kodiert jedes Bild neu |

## Beispielanfrage {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/extract-pdf-images \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@report.pdf" \
  -F 'settings={"minSize": 64}'
```

## Beispielantwort {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/report_images.zip",
  "originalSize": 2400000,
  "processedSize": 810000,
  "count": 3,
  "pages": 4,
  "format": "original",
  "images": [
    { "page": 1, "name": "page-1-img-1.jpg", "width": 1600, "height": 1200, "size": 420000, "ext": "jpg" }
  ],
  "skippedSmall": 2,
  "skippedLarge": 0,
  "duplicates": 1
}
```

## Hinweise {#notes}

- Ein Bild besteht in der Datei oft aus mehreren Bildobjekten, weil eine weiche Maske (Transparenz) ein zweites Objekt ist. Masken werden in den Alphakanal des Bildes eingerechnet, sodass jedes sichtbare Bild einmal herauskommt.
- Ein Bild, das auf mehreren Seiten erscheint, wird einmal extrahiert. `duplicates` zählt die übersprungenen Wiederholungen.
- `original` behält die Bytes des Herausgebers, wenn sie für sich genommen nutzbar sind. CMYK-Ströme, indizierte Farben, weiche Masken und Stream-Formate, die ein Betrachter nicht öffnen kann, werden stattdessen dekodiert und als PNG geschrieben.
- Die Ausgabe ist eine ZIP-Datei, wenn mehr als ein Bild extrahiert wird. Ein einzelnes Bild kommt als diese Bilddatei zurück.
- Jedes Bild ist auf 100 Megapixel begrenzt, und ein Lauf endet bei 1000 Bildern oder 512 MB Bilddaten.
- Dieses Werkzeug braucht PyMuPDF im Server-Image. Es ist im offiziellen Image enthalten, und die API antwortet mit `503 ENGINE_UNAVAILABLE`, wenn ein eigener Build es weglässt.
