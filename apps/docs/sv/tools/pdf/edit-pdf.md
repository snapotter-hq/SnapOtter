---
description: "Redigera en PDF i webbläsaren eller via API:t: ändra text, kommentera, fyll i formulär, signera, maskera och ordna om sidor."
i18n_source_hash: 0d4cfb7c3b69
i18n_provenance: machine
i18n_output_hash: 686f87b4bef5
i18n_hash_version: 2
---

# PDF Editor {#edit-pdf}

En komplett PDF-redigerare. I webbappen öppnas den på `/pdf-editor` och omfattar redigering av befintlig text, tillägg av text och bilder, kommentarer och synpunkter, formulärifyllning och formulärbyggande, visuella signaturer och certifikatsignaturer, maskering, sidhantering, bokmärken, metadata, sidhuvuden, sidfötter, Bates-nummer, vattenstämplar, exportalternativ och jämförelse av två PDF-filer. Se [PDF Editor-guiden](/sv/guide/pdf-editor) för varje funktion, tangentbordsgenvägarna och gränserna.

Varje sparning byggs på servern från ett redigeringsdokument, så den nedladdade PDF-filen kommer aldrig från webbläsaren.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/pdf/edit-pdf`

Tar emot multipart-formulärdata. Det här är en anpassad rutt: redigeringarna skickas i ett JSON-fält `ops` i stället för det vanliga fältet `settings`.

## Parameters {#parameters}

| Parameter | Typ | Obligatorisk | Standard | Beskrivning |
|-----------|------|----------|---------|-------------|
| ops | JSON string or file part | Ja | - | Redigeringsdokumentet (version 1). Skicka det som en fildel när det är över 1 MB |
| sessionId | string | En av `sessionId` eller `file` | - | En redigerarsession skapad med `POST /api/v1/tools/pdf/edit-pdf/session` |
| file | file | En av `sessionId` eller `file` | - | En PDF för en enstaka redigering, utan session. Redigeringar som behöver tillagda bilder, PDF-filer eller certifikat kräver en session |
| password | string | Nej | - | Öppningslösenord för en krypterad `file` |
| clientJobId | string | Nej | - | Valfritt ID för förloppsspårning via SSE |
| fileId | string | Nej | - | Valfritt fil-bibliotek-ID för att spara det redigerade resultatet i |
| saveMode | string | Nej | - | `new` eller `overwrite`, används med `fileId` |

Sessionsrutterna, det fullständiga schemat för redigeringsdokumentet och ett exempel finns i [REST API-referensen](/sv/api/rest#pdf-editor).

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

En sparning som inte hinner bli klar inom det synkrona väntefönstret returnerar `202` med en `jobId` och `progressUrl`. Anslut till `/api/v1/jobs/<jobId>/progress` och läs samma fält från slutresultatet.

## Notes {#notes}

- Godkänt indataformat: `.pdf`.
- `warnings` listar sådant som sparningen inte kunde göra exakt, till exempel en typsnittsersättning eller en befintlig digital signatur som redigeringarna gör ogiltig. Varje har en `code`, den `objectId` det gäller och ett meddelande.
- Gränser (sidor, objekt, redigeringsdokumentets storlek, tillagda filer, öppna sessioner) kommer från variablerna `PDF_EDITOR_*` i [Konfiguration](/sv/guide/configuration#processing-limits).
