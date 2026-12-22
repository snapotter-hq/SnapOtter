---
description: "Mehrere PDF-Seiten pro Blatt anordnen (2-fach, 4-fach usw.)."
i18n_source_hash: 1035309b73d7
i18n_provenance: human
i18n_output_hash: 328c3502bbf0
i18n_hash_version: 2
---

# Seiten pro Blatt (N-up) {#n-up-pdf}

Ordnen Sie mehrere Seiten pro Blatt an, um beim Drucken Papier zu sparen, etwa in 2-fach- oder 4-fach-Layouts.

## API-Endpunkt {#api-endpoint}

`POST /api/v1/tools/pdf/nup-pdf`

Akzeptiert Multipart-Formulardaten mit einer PDF-Datei und einem JSON-Feld `settings`.

## Parameter {#parameters}

| Parameter | Typ | Erforderlich | Standard | Beschreibung |
|-----------|------|----------|---------|-------------|
| perSheet | integer | Nein | `2` | Seiten pro Blatt: `2`, `3`, `4`, `8`, `9`, `12` oder `16` |
| border | boolean | Nein | `true` | Zeichnet einen Rahmen um jede Seite. Auf `false` setzen, um ohne Linien zwischen den Seiten zu drucken |
| margin | number | Nein | `0` | Abstand um jede angeordnete Seite in Punkt (0-72). `0` behält das Standardlayout bei |

## Beispielanfrage {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/nup-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@document.pdf" \
  -F 'settings={"perSheet": 4}'
```

## Beispielantwort {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/document.pdf",
  "originalSize": 2450000,
  "processedSize": 2300000
}
```

## Hinweise {#notes}

- Seiten werden in Leserichtung angeordnet (von links nach rechts, von oben nach unten).
- Die Ausgabeseitengröße entspricht dem Original; einzelne Seiten werden verkleinert, um in das Raster zu passen.
- Ein 20-seitiges Dokument mit `perSheet: 4` erzeugt eine 5-seitige Ausgabe.
- Setzen Sie `"border": false`, um den Rahmen um jede angeordnete Seite wegzulassen.
- `margin` fügt um jede Seite auf dem Blatt Abstand hinzu, in Punkt. Ein Punkt entspricht 1/72 Zoll, daher lässt `18` eine Lücke von einem Viertelzoll. Der Wert ist auf 72 Punkt begrenzt.
