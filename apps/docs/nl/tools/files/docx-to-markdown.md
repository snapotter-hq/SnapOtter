---
description: "Zet een Word-document om naar Markdown, met afbeeldingen in een mediamap."
i18n_source_hash: 5914acfdd8cd
i18n_provenance: human
i18n_output_hash: 4fce3a091649
i18n_hash_version: 2
---

# Word naar Markdown {#word-to-markdown}

Zet een Word-document (DOCX) om naar Markdown dat je in een wiki, een documentatiesite of een Git-repository kunt bewaren.

## API-endpoint {#api-endpoint}

`POST /api/v1/tools/files/docx-to-markdown`

Accepteert multipart-formuliergegevens met een `.docx`-bestand.

## Parameters {#parameters}

Deze tool heeft geen instelbare parameters. Upload een Word-document en je krijgt Markdown terug.

## Voorbeeldverzoek {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/docx-to-markdown \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@report.docx"
```

## Voorbeeldantwoord {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/report.zip",
  "originalSize": 240000,
  "processedSize": 118000
}
```

## Wat je terugkrijgt {#what-you-get-back}

Een document zonder afbeeldingen komt terug als één `.md`-bestand. Een document met afbeeldingen komt terug als `.zip` met `<name>.md` en een map `media/`. De afbeeldingslinks in de Markdown zijn relatief, dus houd de map naast het bestand.

Koppen, lijsten, vet, cursief, links, codeblokken en tabellen worden Markdown. De conversie draait op de server in Pandoc.

## Opmerkingen {#notes}

- Geaccepteerd invoerformaat: `.docx`.
- Een beschadigd of onleesbaar DOCX wordt geweigerd met `400` en de code `DOCUMENT_UNREADABLE` in plaats van een leeg bestand terug te geven.
- Voor de terugweg leest [Markdown naar Word](./markdown-to-docx) `.md`-bestanden.
- [PDF naar Markdown](../pdf/pdf-to-markdown) doet hetzelfde voor pdf's.
