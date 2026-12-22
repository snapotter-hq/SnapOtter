---
description: "Textfelder, Rechtecke und Linien an beliebiger Stelle auf einer PDF hinzufügen."
i18n_source_hash: 0bce56abc159
i18n_provenance: machine
i18n_output_hash: 0a398d99bc59
i18n_hash_version: 2
---

# PDF annotieren {#annotate-pdf}

Fügen Sie den Seiten einer PDF neuen Text, Rechtecke und Linien hinzu. Klicken Sie in der App auf **Text und Formen hinzufügen**, wählen Sie ein Werkzeug und ziehen Sie auf der Seite. Wählen Sie ein Element aus, um Text, Schrift, Größe, Farbe, Füllung oder Linienstärke zu ändern.

Dieses Tool fügt nur neue Inhalte hinzu. Das Bearbeiten von Text, der bereits in der PDF vorhanden ist, wird nicht unterstützt. Zum Entfernen vorhandenen Texts verwenden Sie [PDF schwärzen](/de/tools/pdf/redact-pdf).

## API-Endpunkt {#api-endpoint}

`POST /api/v1/tools/pdf/annotate-pdf`

Akzeptiert Multipart-Formulardaten mit einer PDF-Datei und einem JSON-Feld `settings`.

## Parameter {#parameters}

| Parameter | Typ | Erforderlich | Standard | Beschreibung |
|-----------|------|----------|---------|-------------|
| items | object[] | Ja | - | 1-200 zu zeichnende Elemente. Jedes hat ein `kind` mit dem Wert `text`, `rect` oder `line` sowie die unten aufgeführten Platzierungsfelder |

Jedes Element hat eine Platzierung, die dieselben Seitenanteile wie [PDF signieren](/de/tools/pdf/sign-pdf) verwendet:

| Feld | Typ | Beschreibung |
|-------|------|-------------|
| page | integer | Nullbasierter PDF-Seitenindex |
| x, y | number | Obere linke Ecke als Anteile der angezeigten Seite (Seitendrehung und Beschnittrahmen berücksichtigt) |
| w, h | number | Breite und Höhe als Anteile der Seite |

Textelemente (`kind: "text"`):

| Feld | Typ | Standard | Beschreibung |
|-------|------|---------|-------------|
| text | string | - | Bis zu 2000 Zeichen. Nur lateinische Buchstaben, Ziffern und gängige Satzzeichen |
| fontSize | number | `12` | Größe in Punkt, 4-144. Text, der das Feld überschreiten würde, wird verkleinert, bis er passt |
| font | string | `"helv"` | `helv` (serifenlos), `tiro` (Serifen) oder `cour` (Festbreite) |
| bold | boolean | `false` | Fette Schriftvariante verwenden |
| color | string | `"#000000"` | Hex-Farbe |

Rechteckelemente (`kind: "rect"`): `color` (Umriss, Standard `#000000`), `fill` (Hex-Farbe oder `null`, Standard `null`) und `strokeWidth` (Punkt, 0-24, Standard `2`).

Linienelemente (`kind: "line"`): `color`, `strokeWidth` (Punkt, 0,25-24, Standard `2`) und `flip`. Eine Linie verläuft von der oberen linken zur unteren rechten Ecke ihres Rahmens; `flip: true` lässt sie von unten links nach oben rechts verlaufen.

## Beispielanfrage {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/annotate-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"items": [
    {"kind": "text", "page": 0, "x": 0.1, "y": 0.05, "w": 0.4, "h": 0.05, "text": "Approved", "fontSize": 14, "color": "#0a7f2e"},
    {"kind": "rect", "page": 0, "x": 0.08, "y": 0.04, "w": 0.44, "h": 0.07, "color": "#0a7f2e"},
    {"kind": "line", "page": 0, "x": 0.1, "y": 0.9, "w": 0.3, "h": 0, "strokeWidth": 1}
  ]}'
```

## Beispielantwort {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract_annotated.pdf",
  "originalSize": 245000,
  "processedSize": 247000,
  "placed": 3
}
```

## Hinweise {#notes}

- Akzeptiertes Eingabeformat: `.pdf`.
- Dies ist ein schnelles (synchrones) Tool, das das Ergebnis direkt zurückgibt.
- Elemente werden in den Seiteninhalt geschrieben und können daher in einem PDF-Viewer nicht mehr bearbeitet werden.
- Der Text verwendet die Standard-PDF-Schriften, daher hängt nichts von auf dem Server installierten Schriften ab. Zeichen außerhalb des lateinischen Bereichs werden mit einem 400 abgelehnt.
- Gedrehte Seiten und Seiten mit versetztem Beschnittrahmen werden unterstützt: Platzierungen sind Anteile der Seite, wie ein Viewer sie anzeigt.
