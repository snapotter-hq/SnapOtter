---
description: "Ein Word-Dokument in Markdown umwandeln, wobei Bilder in einem Medienordner erhalten bleiben."
i18n_source_hash: 5914acfdd8cd
i18n_provenance: human
i18n_output_hash: 983b74206e9d
i18n_hash_version: 2
---

# Word zu Markdown {#word-to-markdown}

Wandeln Sie ein Word-Dokument (DOCX) in Markdown um, das Sie in einem Wiki, einer Dokumentationsseite oder einem Git-Repository ablegen können.

## API-Endpunkt {#api-endpoint}

`POST /api/v1/tools/files/docx-to-markdown`

Akzeptiert Multipart-Formulardaten mit einer `.docx`-Datei.

## Parameter {#parameters}

Dieses Tool hat keine konfigurierbaren Parameter. Laden Sie ein Word-Dokument hoch und erhalten Sie Markdown zurück.

## Beispielanfrage {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/docx-to-markdown \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@report.docx"
```

## Beispielantwort {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/report.zip",
  "originalSize": 240000,
  "processedSize": 118000
}
```

## Was Sie zurückbekommen {#what-you-get-back}

Ein Dokument ohne Bilder kommt als einzelne `.md`-Datei zurück. Ein Dokument mit Bildern kommt als `.zip` zurück, das `<name>.md` und einen Ordner `media/` enthält. Die Bildlinks im Markdown sind relativ, behalten Sie den Ordner also neben der Datei.

Überschriften, Listen, Fett, Kursiv, Links, Codeblöcke und Tabellen werden als Markdown übernommen. Die Konvertierung läuft auf dem Server in Pandoc.

## Hinweise {#notes}

- Akzeptiertes Eingabeformat: `.docx`.
- Eine beschädigte oder unlesbare DOCX-Datei wird mit `400` und dem Code `DOCUMENT_UNREADABLE` abgelehnt, statt eine leere Datei zurückzugeben.
- Für den Rückweg liest [Markdown zu Word](./markdown-to-docx) `.md`-Dateien.
- [PDF zu Markdown](../pdf/pdf-to-markdown) erledigt dieselbe Aufgabe für PDFs.
