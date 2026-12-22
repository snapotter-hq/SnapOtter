---
description: "Bewerk een pdf in de browser of via de API: wijzig tekst, annoteer, vul formulieren in, onderteken, redigeer en herschik pagina's."
i18n_source_hash: 0d4cfb7c3b69
i18n_provenance: machine
i18n_output_hash: 330f50d8eb5e
i18n_hash_version: 2
---

# PDF Editor {#edit-pdf}

Een volledige pdf-editor. In de webapp opent hij op `/pdf-editor` en dekt hij het bewerken van bestaande tekst, het toevoegen van tekst en afbeeldingen, annotaties en opmerkingen, formulieren invullen en bouwen, visuele en certificaathandtekeningen, redactie, paginabeheer, bladwijzers, metadata, kopteksten, voetteksten, Bates-nummers, watermerken, exportopties en het vergelijken van twee pdf's. Zie de [PDF Editor-gids](/nl/guide/pdf-editor) voor elke functie, de sneltoetsen en de limieten.

Elke opslagactie wordt op de server opgebouwd uit een bewerkingsdocument, dus de gedownloade pdf komt nooit uit de browser.

## API-endpoint {#api-endpoint}

`POST /api/v1/tools/pdf/edit-pdf`

Accepteert multipart-formuliergegevens. Dit is een aangepaste route: de bewerkingen gaan in een JSON-veld `ops` in plaats van het standaardveld `settings`.

## Parameters {#parameters}

| Parameter | Type | Vereist | Standaard | Beschrijving |
|-----------|------|---------|-----------|--------------|
| ops | JSON-string of bestandsonderdeel | Ja | - | Het bewerkingsdocument (versie 1). Stuur het als bestandsonderdeel wanneer het groter is dan 1 MB |
| sessionId | string | Een van `sessionId` of `file` | - | Een editorsessie aangemaakt met `POST /api/v1/tools/pdf/edit-pdf/session` |
| file | bestand | Een van `sessionId` of `file` | - | Een pdf voor een eenmalige bewerking, zonder sessie. Bewerkingen die toegevoegde afbeeldingen, pdf's of certificaten nodig hebben, vereisen een sessie |
| password | string | Nee | - | Openwachtwoord van een versleutelde `file` |
| clientJobId | string | Nee | - | Optionele ID voor voortgangsvolging via SSE |
| fileId | string | Nee | - | Optionele bestandsbibliotheek-ID om het bewerkte resultaat in op te slaan |
| saveMode | string | Nee | - | `new` of `overwrite`, gebruikt met `fileId` |

De sessieroutes, het volledige schema van het bewerkingsdocument en een voorbeeld staan in de [REST API-referentie](/nl/api/rest#pdf-editor).

## Voorbeeldverzoek {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/edit-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'ops={"version":1,"pages":[{"id":"p1","kind":"source","source":"base","index":0,"rotate":0}],"objects":[],"document":{},"export":{}}'
```

## Voorbeeldantwoord {#example-response}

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

Een opslagactie die niet binnen het synchrone wachtvenster kan worden afgerond, retourneert `202` met een `jobId` en `progressUrl`. Maak verbinding met `/api/v1/jobs/<jobId>/progress` en lees dezelfde velden uit het voltooiingsresultaat.

## Opmerkingen {#notes}

- Geaccepteerd invoerformaat: `.pdf`.
- `warnings` somt op wat de opslagactie niet exact kon uitvoeren, zoals een terugval op een ander lettertype of een bestaande digitale handtekening die door de bewerkingen ongeldig wordt. Elke waarschuwing heeft een `code`, de `objectId` waar het om gaat en een bericht.
- Limieten (pagina's, objecten, grootte van het bewerkingsdocument, toegevoegde bestanden, open sessies) komen uit de variabelen `PDF_EDITOR_*` in [Configuratie](/nl/guide/configuration#processing-limits).
