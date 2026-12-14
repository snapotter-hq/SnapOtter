---
description: "Tabellen uit een pdf naar een Excel-werkmap of CSV-bestanden exporteren."
i18n_source_hash: 1f892d38c233
i18n_provenance: machine
i18n_output_hash: 45d879b5dc2b
i18n_hash_version: 2
---

# PDF naar Excel {#pdf-to-excel}

Haal de tabellen uit een pdf naar een spreadsheet. Standaard wordt elke gevonden tabel een eigen blad in één `.xlsx`-werkmap, genoemd naar de pagina waar hij vandaan komt (bijvoorbeeld `Page 3 Table 1`).

## API-endpoint {#api-endpoint}

`POST /api/v1/tools/pdf/pdf-to-excel`

Accepteert multipart-formuliergegevens met een pdf-bestand en een JSON-veld `settings`.

## Parameters {#parameters}

| Parameter | Type | Standaard | Beschrijving |
| --- | --- | --- | --- |
| `mode` | `tables` \| `text` | `tables` | `tables` extraheert alleen gevonden tabellen. `text` schrijft een blad per pagina met een rij per tekstregel. |
| `output` | `xlsx` \| `csv` | `xlsx` | `xlsx` levert één werkmap met een blad per tabel of pagina. `csv` levert één `.csv` bij één blad, en anders een `.zip` met een bestand per blad. |
| `pages` | string | elke pagina | Te lezen pagina's, in dezelfde syntaxis als de andere paginatools: `1-3, 5, 8-10`. `z` is de laatste pagina. |

## Voorbeeldverzoek {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/pdf-to-excel \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@statement.pdf" \
  -F 'settings={"mode":"tables","output":"xlsx","pages":"1-5"}'
```

## Voorbeeldantwoord {#example-response}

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

## Opmerkingen {#notes}

- Geaccepteerd invoerformaat: `.pdf`.
- Dit is een langdurige tool: één bestand levert `202` met een `jobId`, en de voortgang komt van `/api/v1/jobs/{jobId}/progress`.
- Tabeldetectie leest de lijnen die een pdf rond cellen tekent. Een tabel die alleen met witruimte is gescheiden kan terugkomen met samengevoegde of gesplitste cellen, of helemaal niet; de modus `text` is voor zulke pagina's de eerlijke terugval. OCR hoort niet bij deze tool, dus een gescande pagina moet eerst door [PDF OCR](./ocr-pdf).
- Cellen worden als tekst geschreven, zodat voorloopnullen en lange rekeningnummers behouden blijven. Excel kan na het openen aanbieden om cellen die op getallen lijken om te zetten.
- Bij de uitvoer `csv` wordt een cel die begint met `=`, `+`, `-` of `@` met een apostrof ervoor geschreven, zodat Excel en LibreOffice die als tekst tonen in plaats van als formule uit te voeren. Gewone getallen zoals `-3` blijven ongewijzigd. De uitvoer `xlsx` slaat elke cel al als tekst op.
- Alleen pagina's met een tekstlaag en gevonden tabellen worden bladen. Als elke pagina een scan is, mislukt het verzoek met een `NO_TEXT_LAYER`-422 die OCR aanbiedt; als de pagina's tekst hebben maar geen omkaderde tabellen, mislukt het met een 422 die modus `text` noemt. Overgeslagen pagina's in een gemengd document worden geteld in het veld `scannedPages`.
- De velden `sheets`, `tables` en `pages` van het antwoord zeggen hoeveel er is geëxtraheerd.
