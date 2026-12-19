---
description: "Tabellen aus einem PDF in eine Excel-Arbeitsmappe oder in CSV-Dateien exportieren."
i18n_source_hash: 1f892d38c233
i18n_provenance: machine
i18n_output_hash: 9fddb33ac173
i18n_hash_version: 2
---

# PDF zu Excel {#pdf-to-excel}

Ziehen Sie die Tabellen aus einem PDF in eine Tabelle. Standardmäßig wird jede erkannte Tabelle ein eigenes Blatt in einer `.xlsx`-Arbeitsmappe, benannt nach der Seite, von der sie stammt (zum Beispiel `Page 3 Table 1`).

## API-Endpunkt {#api-endpoint}

`POST /api/v1/tools/pdf/pdf-to-excel`

Nimmt Multipart-Formulardaten mit einer PDF-Datei und einem JSON-Feld `settings` entgegen.

## Parameter {#parameters}

| Parameter | Typ | Standard | Beschreibung |
| --- | --- | --- | --- |
| `mode` | `tables` \| `text` | `tables` | `tables` extrahiert nur erkannte Tabellen. `text` schreibt ein Blatt pro Seite mit einer Zeile pro Textzeile. |
| `output` | `xlsx` \| `csv` | `xlsx` | `xlsx` liefert eine Arbeitsmappe mit einem Blatt pro Tabelle oder Seite. `csv` liefert eine einzelne `.csv`-Datei bei einem Blatt und sonst ein `.zip` mit einer Datei pro Blatt. |
| `pages` | string | jede Seite | Zu lesende Seiten, in derselben Syntax wie bei den anderen Seitenwerkzeugen: `1-3, 5, 8-10`. `z` ist die letzte Seite. |

## Beispielanfrage {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/pdf-to-excel \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@statement.pdf" \
  -F 'settings={"mode":"tables","output":"xlsx","pages":"1-5"}'
```

## Beispielantwort {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/statement.xlsx",
  "originalSize": 480000,
  "processedSize": 9200,
  "sheets": 3,
  "pages": 5,
  "tables": 3
}
```

## Hinweise {#notes}

- Akzeptiertes Eingabeformat: `.pdf`.
- Dieses Werkzeug läuft lange: eine einzelne Datei liefert `202` mit einer `jobId`, und der Fortschritt kommt von `/api/v1/jobs/{jobId}/progress`.
- Die Tabellenerkennung liest die Linien, die ein PDF um Zellen zieht. Eine nur durch Leerraum getrennte Tabelle kann mit zusammengeführten oder getrennten Zellen zurückkommen, oder gar nicht; der Modus `text` ist für solche Seiten der ehrliche Rückfall. OCR gehört nicht zu diesem Werkzeug, eine gescannte Seite muss also zuerst durch [PDF OCR](./ocr-pdf).
- Zellen werden als Text geschrieben, damit führende Nullen und lange Kontonummern erhalten bleiben. Excel bietet nach dem Öffnen eventuell an, numerisch aussehende Zellen umzuwandeln.
- Bei der Ausgabe `csv` wird eine Zelle, die mit `=`, `+`, `-` oder `@` beginnt, mit einem vorangestellten Apostroph geschrieben, damit Excel und LibreOffice sie als Text anzeigen, statt sie als Formel auszuführen. Reine Zahlen wie `-3` bleiben unverändert. Die Ausgabe `xlsx` speichert jede Zelle ohnehin als Text.
- Nur Seiten mit Textebene und erkannten Tabellen werden zu Blättern. Wenn jede Seite ein Scan ist, schlägt die Anfrage mit einem `NO_TEXT_LAYER`-422 fehl, das OCR anbietet; wenn die Seiten Text, aber keine linierten Tabellen haben, schlägt sie mit einem 422 fehl, das den Modus `text` nennt. Übersprungene Seiten in einem gemischten Dokument werden im Feld `scannedPages` gezählt.
- Die Felder `sheets`, `tables` und `pages` der Antwort sagen, wie viel extrahiert wurde.
