---
description: "Kombinera flera text-, Markdown- eller e-postfiler till en, i den ordning du väljer."
i18n_source_hash: 8d6dfe233283
i18n_provenance: machine
i18n_output_hash: 3f1ac5b61bab
i18n_hash_version: 2
---

# Sammanfoga textfiler {#merge-text}

Kombinera flera text-, Markdown- eller e-postfiler till en enda fil. Filerna sammanfogas i uppladdningsordning, så ändra ordningen i fillistan innan du kör om ordningen spelar roll.

## API-slutpunkt {#api-endpoint}

`POST /api/v1/tools/files/merge-text`

Tar emot multipart-formulärdata med två eller fler textfiler och en valfri JSON-sträng `settings`.

## Parametrar {#parameters}

| Parameter | Typ | Standard | Beskrivning |
|-----------|------|---------|-------------|
| `separator` | string | `"blank-line"` | Vad som sätts mellan filerna: `"blank-line"`, `"rule"` (en `---`-rad) eller `"filename-heading"` (varje fils namn som rubrik) |

## Exempelförfrågan {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/merge-text \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@chapter-1.md" \
  -F "file=@chapter-2.md" \
  -F 'settings={"separator":"filename-heading"}'
```

## Exempelsvar {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/merged.md",
  "originalSize": 8200,
  "processedSize": 8240
}
```

## Anteckningar {#notes}

- Tar emot `.txt`-, `.md`-, `.markdown`-, `.csv`-, `.log`- och `.eml`-filer, mellan 2 och 50 per förfrågan.
- Varje textfil måste vara UTF-8-text. En binärfil eller en textfil som inte är UTF-8 avvisas, och dess namn visas i felet.
- Varje `.eml`-fil plattas ut före sammanfogningen: ett kort block med `From`, `To`, `Date` och `Subject` med bara de rubriker meddelandet har, en `Attachments`-rad med bilagornas filnamn när det finns några, och sedan meddelandetexten. Bilagornas innehåll tas inte med.
- Ett e-postmeddelandes `text/plain`-del prioriteras; ett meddelande med bara HTML omvandlas till läsbar text. En `.eml`-fil som inte går att läsa avvisas, och dess namn visas i felet.
- När alla indata har samma filändelse behåller utdata den (`merged.md`, `merged.log`). Blandade indata, och varje uppladdning som innehåller en `.eml`, ger `merged.txt`.
- Med `filename-heading` använder Markdown-utdata `# name.md`-rubriker, medan utdata i oformaterad text använder `==> name.txt <==`-markörrader.
- Tomma rader i slutet av varje fil tas bort så att avgränsaren hamnar rent mellan dokumenten. Ett inledande byte-order mark tas bort.
- CSV-filer sammanfogas som oformaterad text. Använd [Slå samman CSV-filer](./merge-csvs) för att kombinera tabeller med en enda rubrikrad.
