---
description: "Bearbeiten Sie eine PDF im Browser oder über die API: Text ändern, kommentieren, Formulare ausfüllen, signieren, schwärzen und Seiten neu anordnen."
i18n_source_hash: 0d4cfb7c3b69
i18n_provenance: machine
i18n_output_hash: 4ed1de827019
i18n_hash_version: 2
---

# PDF Editor {#edit-pdf}

Ein vollständiger PDF-Editor. In der Web-App öffnet er sich unter `/pdf-editor` und deckt das Bearbeiten vorhandenen Textes, das Hinzufügen von Text und Bildern, Anmerkungen und Kommentare, das Ausfüllen und Erstellen von Formularen, visuelle und Zertifikatssignaturen, Schwärzung, Seitenverwaltung, Lesezeichen, Metadaten, Kopf- und Fußzeilen, Bates-Nummern, Wasserzeichen, Exportoptionen und den Vergleich zweier PDFs ab. Alle Funktionen, die Tastenkürzel und die Limits finden Sie im [PDF-Editor-Leitfaden](/de/guide/pdf-editor).

Jeder Speichervorgang wird auf dem Server aus einem Bearbeitungsdokument aufgebaut, daher stammt die heruntergeladene PDF nie aus dem Browser.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/pdf/edit-pdf`

Akzeptiert Multipart-Formulardaten. Dies ist eine benutzerdefinierte Route: Die Bearbeitungen werden in einem JSON-Feld `ops` gesendet statt im üblichen Feld `settings`.

## Parameters {#parameters}

| Parameter | Typ | Erforderlich | Standard | Beschreibung |
|-----------|------|----------|---------|-------------|
| ops | JSON-String oder Datei-Teil | Ja | - | Das Bearbeitungsdokument (Version 1). Senden Sie es als Datei-Teil, wenn es größer als 1 MB ist |
| sessionId | string | Eines von `sessionId` oder `file` | - | Eine Editor-Sitzung, erstellt mit `POST /api/v1/tools/pdf/edit-pdf/session` |
| file | file | Eines von `sessionId` oder `file` | - | Eine PDF für eine einmalige Bearbeitung ohne Sitzung. Bearbeitungen, die hinzugefügte Bilder, PDFs oder Zertifikate benötigen, brauchen eine Sitzung |
| password | string | Nein | - | Öffnungspasswort einer verschlüsselten `file` |
| clientJobId | string | Nein | - | Optionale ID zur Fortschrittsverfolgung über SSE |
| fileId | string | Nein | - | Optionale Dateibibliotheks-ID, um das bearbeitete Ergebnis dort zu speichern |
| saveMode | string | Nein | - | `new` oder `overwrite`, zusammen mit `fileId` verwendet |

Die Sitzungsrouten, das vollständige Schema des Bearbeitungsdokuments und ein Beispiel stehen in der [REST-API-Referenz](/de/api/rest#pdf-editor).

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/edit-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'ops={"version":1,"pages":[{"id":"p1","kind":"source","source":"base","index":0,"rotate":0}],"objects":[],"document":{},"export":{}}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract.pdf",
  "originalSize": 245000,
  "processedSize": 251000,
  "warnings": [],
  "replaceSkipped": 0,
  "readOnlyFilled": []
}
```

Ein Speichervorgang, der innerhalb des synchronen Wartefensters nicht fertig wird, liefert `202` mit einer `jobId` und `progressUrl`. Verbinden Sie sich mit `/api/v1/jobs/<jobId>/progress` und lesen Sie dieselben Felder aus dem Abschlussergebnis.

## Notes {#notes}

- Akzeptiertes Eingabeformat: `.pdf`.
- `warnings` listet Dinge auf, die der Speichervorgang nicht exakt umsetzen konnte, etwa einen Schriftart-Ersatz oder eine vorhandene digitale Signatur, die durch die Bearbeitungen ungültig wird. Jeder Eintrag hat einen `code`, die betroffene `objectId` und eine Meldung.
- Limits (Seiten, Objekte, Größe des Bearbeitungsdokuments, hinzugefügte Dateien, offene Sitzungen) stammen aus den Variablen `PDF_EDITOR_*` in der [Konfiguration](/de/guide/configuration#processing-limits).
