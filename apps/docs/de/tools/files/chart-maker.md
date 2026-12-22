---
description: "Erstellt Balken-, Linien- oder Kreisdiagramme aus CSV- oder JSON-Daten."
i18n_source_hash: 91941b1e86f7
i18n_provenance: machine
i18n_output_hash: 9f5d2c51e6c9
i18n_hash_version: 2
---

# Diagramm-Ersteller {#chart-maker}

Erstellt Balken-, Linien- oder Kreisdiagramme aus CSV- oder JSON-Daten. Gibt ein PNG-Bild des gerenderten Diagramms zurück.

## API-Endpunkt {#api-endpoint}

`POST /api/v1/tools/files/chart-maker`

Akzeptiert Multipart-Formulardaten mit einer CSV- oder JSON-Datei und einem JSON-Feld `settings`.

## Parameter {#parameters}

| Parameter | Typ | Erforderlich | Standard | Beschreibung |
|-----------|------|----------|---------|-------------|
| kind | string | Nein | `"bar"` | Diagrammtyp: `bar`, `line`, `pie` |
| title | string | Nein | - | Diagrammtitel (max. 120 Zeichen) |
| width | integer | Nein | `960` | Diagrammbreite in Pixeln (320-2048) |
| height | integer | Nein | `540` | Diagrammhöhe in Pixeln (240-1536) |

## Beispielanfrage {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/chart-maker \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@sales.csv" \
  -F 'settings={"kind": "line", "title": "Monthly Sales", "width": 960, "height": 540}'
```

## Beispielantwort {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/sales_chart.png",
  "originalSize": 1024,
  "processedSize": 48500
}
```

## Hinweise {#notes}

- Lade eine `.csv`- oder `.json`-Datei hoch. Das Datenformat wird aus dem Dateiinhalt gelesen, daher wird eine CSV-Datei namens `.json` trotzdem eingelesen.
- Die Wertspalte ist die Spalte am weitesten rechts, die in mehr als der Hälfte ihrer Zeilen Zahlen enthält. Eine Spalte ganz rechts mit negativen Werten wird übersprungen, da Diagrammwerte nicht negativ sein dürfen.
- Die Bezeichnungsspalte ist die Spalte am weitesten links, die in nicht mehr als der Hälfte ihrer Zeilen Zahlen enthält.
- Wenn jede Spalte numerisch ist, dient die erste Spalte als Bezeichnung und die letzte als Wert.
- Eine einzelne Spalte mit Zahlen wird mit den Zeilennummern 1, 2, 3 gezeichnet.
- Die erste Zeile gilt als Kopfzeile, wenn keine ihrer Zellen eine Zahl ist.
- Die JSON-Eingabe kann ein Array von Objekten sein (`label` und `value`, falls vorhanden, sonst werden die Spalten wie bei CSV erkannt), ein Objekt, das Namen Zahlen zuordnet, oder ein Array, das in eine Eigenschaft eingebettet ist, etwa `{"data": [...]}`.
- Zahlen in Anzeigeform, etwa `"1,200"` und `$40`, werden als Zahlen gelesen.
- Standardmäßig bis zu 100 Datenpunkte, erhöhbar mit `MAX_CHART_DATA_POINTS` (0 hebt die Grenze auf). Alle Werte müssen null oder größer sein.
- Die Ausgabe ist unabhängig vom Eingabeformat immer ein PNG-Bild.
