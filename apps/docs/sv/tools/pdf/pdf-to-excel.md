---
description: "Extrahera tabellerna i en PDF till en Excel-arbetsbok eller CSV-filer."
i18n_source_hash: 1f892d38c233
i18n_provenance: machine
i18n_output_hash: c5ee1865e2c7
i18n_hash_version: 2
---

# PDF till Excel {#pdf-to-excel}

Ta tabellerna ur en PDF till ett kalkylark. Som standard blir varje hittad tabell ett eget blad i en `.xlsx`-arbetsbok, namngivet efter sidan den kom från (till exempel `Page 3 Table 1`).

## API-slutpunkt {#api-endpoint}

`POST /api/v1/tools/pdf/pdf-to-excel`

Tar emot multipart-formulärdata med en PDF-fil och ett JSON-fält `settings`.

## Parametrar {#parameters}

| Parameter | Typ | Standard | Beskrivning |
| --- | --- | --- | --- |
| `mode` | `tables` \| `text` | `tables` | `tables` extraherar bara hittade tabeller. `text` skriver ett blad per sida med en rad per textrad. |
| `output` | `xlsx` \| `csv` | `xlsx` | `xlsx` ger en arbetsbok med ett blad per tabell eller sida. `csv` ger en enda `.csv` när det finns ett blad, annars en `.zip` med en fil per blad. |
| `pages` | string | alla sidor | Sidor att läsa, i samma syntax som de andra sidverktygen: `1-3, 5, 8-10`. `z` är den sista sidan. |

## Exempelbegäran {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/pdf-to-excel \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@statement.pdf" \
  -F 'settings={"mode":"tables","output":"xlsx","pages":"1-5"}'
```

## Exempelsvar {#example-response}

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

## Anteckningar {#notes}

- Godkänt indataformat: `.pdf`.
- Det här är ett långvarigt verktyg: en enskild fil ger `202` med ett `jobId`, och förloppet strömmas från `/api/v1/jobs/{jobId}/progress`.
- Tabelldetekteringen läser de linjer som PDF:en ritar runt celler. En tabell som bara skiljs av blanksteg kan komma tillbaka med sammanfogade eller delade celler, eller inte alls; läget `text` är den ärliga reservlösningen för sådana sidor. OCR ingår inte i det här verktyget, så en skannad sida måste först gå genom [PDF OCR](./ocr-pdf).
- Celler skrivs som text, så inledande nollor och långa kontonummer överlever. Efter att filen öppnats kan Excel erbjuda att konvertera celler som ser numeriska ut.
- Vid utdata `csv` skrivs en cell som börjar med `=`, `+`, `-` eller `@` med ett inledande apostrof, så att Excel och LibreOffice visar den som text i stället för att köra den som en formel. Vanliga tal som `-3` lämnas som de är. Utdata `xlsx` lagrar redan varje cell som text.
- Bara sidor med textlager och hittade tabeller blir blad. När varje sida är en skanning misslyckas begäran med en `NO_TEXT_LAYER`-422 som erbjuder OCR; när sidorna har text men inga tabeller med linjer misslyckas den med en 422 som nämner läget `text`. Sidor som hoppades över i ett blandat dokument räknas i fältet `scannedPages`.
- Svarens fält `sheets`, `tables` och `pages` anger hur mycket som extraherades.
