---
description: "Converti un documento Word in Markdown, con le immagini conservate in una cartella media."
i18n_source_hash: 5914acfdd8cd
i18n_provenance: human
i18n_output_hash: d472c9ae1aaf
i18n_hash_version: 2
---

# Word in Markdown {#word-to-markdown}

Trasforma un documento Word (DOCX) in Markdown da tenere in un wiki, in un sito di documentazione o in un repository Git.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/files/docx-to-markdown`

Accetta dati di modulo multipart con un file `.docx`.

## Parametri {#parameters}

Questo strumento non ha parametri configurabili. Carica un documento Word e ottieni Markdown.

## Esempio di richiesta {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/docx-to-markdown \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@report.docx"
```

## Esempio di risposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/report.zip",
  "originalSize": 240000,
  "processedSize": 118000
}
```

## Cosa ottieni {#what-you-get-back}

Un documento senza immagini torna come un unico file `.md`. Un documento con immagini torna come `.zip` che contiene `<name>.md` e una cartella `media/`. I collegamenti alle immagini nel Markdown sono relativi, quindi tieni la cartella accanto al file.

Titoli, elenchi, grassetto, corsivo, collegamenti, blocchi di codice e tabelle diventano Markdown. La conversione gira sul server in Pandoc.

## Note {#notes}

- Formato di input accettato: `.docx`.
- Un DOCX danneggiato o illeggibile viene rifiutato con `400` e il codice `DOCUMENT_UNREADABLE` invece di restituire un file vuoto.
- Per il ritorno, [Markdown in Word](./markdown-to-docx) legge i file `.md`.
- [PDF in Markdown](../pdf/pdf-to-markdown) fa lo stesso lavoro per i PDF.
