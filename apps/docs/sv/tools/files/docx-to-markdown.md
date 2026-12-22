---
description: "Gör om ett Word-dokument till Markdown, med bilderna kvar i en mediamapp."
i18n_source_hash: 5914acfdd8cd
i18n_provenance: human
i18n_output_hash: fdab5bf5337f
i18n_hash_version: 2
---

# Word till Markdown {#word-to-markdown}

Gör om ett Word-dokument (DOCX) till Markdown som du kan ha i en wiki, på en dokumentationssajt eller i ett Git-repo.

## API-slutpunkt {#api-endpoint}

`POST /api/v1/tools/files/docx-to-markdown`

Tar emot multipart-formulärdata med en `.docx`-fil.

## Parametrar {#parameters}

Det här verktyget har inga inställningar. Ladda upp ett Word-dokument och få Markdown tillbaka.

## Exempelbegäran {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/docx-to-markdown \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@report.docx"
```

## Exempelsvar {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/report.zip",
  "originalSize": 240000,
  "processedSize": 118000
}
```

## Det du får tillbaka {#what-you-get-back}

Ett dokument utan bilder kommer tillbaka som en enda `.md`-fil. Ett dokument med bilder kommer tillbaka som en `.zip` med `<name>.md` och en mapp `media/`. Bildlänkarna i Markdown är relativa, så håll mappen bredvid filen.

Rubriker, listor, fet, kursiv, länkar, kodblock och tabeller blir Markdown. Konverteringen körs på servern i Pandoc.

## Anteckningar {#notes}

- Godkänt indataformat: `.docx`.
- En skadad eller oläsbar DOCX avvisas med `400` och koden `DOCUMENT_UNREADABLE` i stället för att lämna en tom fil.
- För returvägen läser [Markdown till Word](./markdown-to-docx) `.md`-filer.
- [PDF till Markdown](../pdf/pdf-to-markdown) gör samma sak för pdf-filer.
