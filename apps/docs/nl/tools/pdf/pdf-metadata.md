---
description: "Lees en schrijf PDF-documentmetadata."
i18n_source_hash: 11de4f7991e4
i18n_provenance: machine
i18n_output_hash: a13aeda92ef6
i18n_hash_version: 2
---

# PDF-metadata {#pdf-metadata}

Lees en werk metadatavelden van een PDF-document bij, zoals titel, auteur, onderwerp en trefwoorden, of verwijder de metadata van het document helemaal. Wanneer er geen instellingen worden opgegeven, wordt de bestaande metadata zonder wijziging teruggegeven.

## API-endpoint {#api-endpoint}

`POST /api/v1/tools/pdf/pdf-metadata`

Accepteert multipart-formuliergegevens met een PDF-bestand en een optioneel JSON-veld `settings`.

## Parameters {#parameters}

| Parameter | Type | Vereist | Standaard | Beschrijving |
|-----------|------|----------|---------|-------------|
| title | string | Nee | - | Documenttitel (max. 500 tekens) |
| author | string | Nee | - | Documentauteur (max. 500 tekens) |
| subject | string | Nee | - | Documentonderwerp (max. 500 tekens) |
| keywords | string | Nee | - | Documenttrefwoorden (max. 500 tekens) |
| stripAll | boolean | Nee | false | Verwijder het hele Info-dictionary (datums, Creator, Producer, aangepaste sleutels), elke XMP-stream (document, pagina's, afbeeldingen) en alle PieceInfo-applicatiegegevens, en schrijf daarna de hierboven opgegeven velden |
| removeAttachments | boolean | Nee | false | Verwijder ook ingesloten bestanden: de bijlagenlijst van het document, bestandsbijlage-annotaties en bijbehorende bestanden (`/AF`). Vereist `stripAll` |

Alle parameters zijn optioneel. Weggelaten velden blijven ongewijzigd, tenzij `stripAll` is ingesteld.

## Voorbeeldverzoek {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/pdf-metadata \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@report.pdf" \
  -F 'settings={"title": "Q2 Report", "author": "Finance Team"}'
```

## Voorbeeldantwoord {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/report.pdf",
  "originalSize": 245000,
  "processedSize": 245200,
  "metadata": {
    "title": "Q2 Report",
    "author": "Finance Team",
    "subject": "",
    "keywords": ""
  }
}
```

## Opmerkingen {#notes}

- Geaccepteerd invoerformaat: `.pdf`.
- Dit is een snel (synchroon) hulpmiddel dat het resultaat direct teruggeeft.
- Het veld `metadata` in het antwoord bevat de resulterende metadata na eventuele updates.
- Om metadata te lezen zonder deze te wijzigen, laat je het veld `settings` weg of stuur je een leeg object.
- Elk metadataveld is beperkt tot 500 tekens.
- Met `stripAll` bevat het antwoord ook `stripped`: de Info-sleutels die zijn verwijderd (`removed`), of de XMP-stream van het document is verwijderd (`xmpRemoved`), het PDF/A-niveau dat de invoer aangaf (`pdfa`, of `null`), hoeveel XMP-streams van pagina's, afbeeldingen en andere objecten zijn gehaald (`objectXmpRemoved`), hoeveel PieceInfo-dictionaries zijn verwijderd (`pieceInfoRemoved`) en hoeveel ingesloten bestanden zijn verwijderd (`attachmentsRemoved`, altijd `0` zonder `removeAttachments`). Het verwijderen van XMP breekt PDF/A-conformiteit.
- `stripAll` alleen laat ingesloten bestandsbijlagen staan, omdat het verwijderen ervan de inhoud van het document wijzigt. Voeg `removeAttachments` toe om ze ook te verwijderen. Dat verwijdert de bijgevoegde XML van ZUGFeRD- en Factur-X-e-facturen en breekt PDF/A-3-conformiteit.
- `removeAttachments` zonder `stripAll` versturen geeft 400 terug.
