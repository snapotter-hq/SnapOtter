---
description: "Dauerhaft Text oder einen beliebigen selbst gezeichneten Bereich aus einer PDF entfernen (verifizierte echte Schwärzung)."
i18n_source_hash: 786c1fd9f36e
i18n_provenance: machine
i18n_output_hash: 10f089e0af65
i18n_hash_version: 2
---

# PDF schwärzen {#redact-pdf}

Entfernen Sie angegebenen Text oder einen beliebigen markierten Bereich einer Seite mit verifizierter echter Schwärzung dauerhaft aus einer PDF. Der geschwärzte Inhalt wird vollständig aus der Datei entfernt und nicht nur mit einem schwarzen Kasten überdeckt.

Klicken Sie in der App auf **Draw areas**, um die Seiten zu öffnen, und ziehen Sie Rahmen über alles, was entfernt werden muss: Text, Bilder, gescannte Inhalte, Signaturen. Ziehen Sie einen Rahmen, um ihn zu verschieben, oder an seiner Ecke, um die Größe zu ändern. Markierte Bereiche gelten jeweils für eine Datei.

## API-Endpunkt {#api-endpoint}

`POST /api/v1/tools/pdf/redact-pdf`

Akzeptiert Multipart-Formulardaten mit einer PDF-Datei und einem JSON-Feld `settings`.

## Parameter {#parameters}

| Parameter | Typ | Erforderlich | Standard | Beschreibung |
|-----------|------|----------|---------|-------------|
| terms | string[] | Eines von `terms` oder `areas` | `[]` | Zu schwärzende Textzeichenfolgen (bis zu 50 Begriffe, je bis zu 200 Zeichen) |
| areas | object[] | Eines von `terms` oder `areas` | `[]` | Zu schwärzende Bereiche, bis zu 200. Jeder ist `{page, x, y, w, h}`: `page` ist 0-basiert, und `x`, `y`, `w`, `h` sind Anteile der angezeigten Seite (Ursprung oben links, Seitendrehung und Zuschneidebereich berücksichtigt) |
| fill | string | Nein | `"black"` | Farbe des zurückbleibenden Kastens: `black` oder `white` |
| caseSensitive | boolean | Nein | `false` | Ob die Übereinstimmung Groß- und Kleinschreibung beachtet |

## Beispielanfrage {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/redact-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"terms": ["John Doe", "555-0123"], "caseSensitive": false}'
```

Einen Bereich anhand seiner Position schwärzen (hier ein Kasten am oberen Rand von Seite 1):

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/redact-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"areas": [{"page": 0, "x": 0.1, "y": 0.08, "w": 0.35, "h": 0.04}], "fill": "black"}'
```

## Beispielantwort {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract.pdf",
  "originalSize": 245000,
  "processedSize": 243000,
  "found": 7,
  "areas": 1
}
```

## Hinweise {#notes}

- Akzeptiertes Eingabeformat: `.pdf`.
- Dies ist ein schnelles (synchrones) Tool, das das Ergebnis direkt zurückgibt.
- Dies führt eine echte Schwärzung durch: Übereinstimmender Text wird aus dem Inhaltsstrom der PDF entfernt, nicht nur visuell verdeckt.
- Das Feld `found` in der Antwort gibt an, wie viele Vorkommen von Begriffen geschwärzt wurden; `areas` gibt an, wie viele Bereiche angewendet wurden.
- Text- und Bildinhalte unter einem Bereich werden entfernt: Text im Bereich wird von der Seite gelöscht und Bildpixel dort werden geleert. Das Ergebnis wird erneut geöffnet und geprüft, und die Anfrage schlägt fehl, wenn Text in einem Bereich noch extrahierbar ist.
- Sie können in einer einzigen Anfrage bis zu 50 Begriffe und 200 Bereiche schwärzen. Eine Anfrage benötigt mindestens eines von beiden.
