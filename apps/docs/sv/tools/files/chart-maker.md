---
description: "Skapa stapel-, linje- eller cirkeldiagram från CSV- eller JSON-data."
i18n_source_hash: 91941b1e86f7
i18n_provenance: machine
i18n_output_hash: 23ab9bdb6678
i18n_hash_version: 2
---

# Diagramskapare {#chart-maker}

Skapa stapel-, linje- eller cirkeldiagram från CSV- eller JSON-data. Returnerar en PNG-bild av det renderade diagrammet.

## API-slutpunkt {#api-endpoint}

`POST /api/v1/tools/files/chart-maker`

Tar emot multipart-formulärdata med en CSV- eller JSON-fil och ett JSON-fält `settings`.

## Parametrar {#parameters}

| Parameter | Typ | Obligatorisk | Standard | Beskrivning |
|-----------|------|----------|---------|-------------|
| kind | string | Nej | `"bar"` | Diagramtyp: `bar`, `line`, `pie` |
| title | string | Nej | - | Diagramtitel (max 120 tecken) |
| width | integer | Nej | `960` | Diagrambredd i pixlar (320-2048) |
| height | integer | Nej | `540` | Diagramhöjd i pixlar (240-1536) |

## Exempelbegäran {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/chart-maker \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@sales.csv" \
  -F 'settings={"kind": "line", "title": "Monthly Sales", "width": 960, "height": 540}'
```

## Exempelsvar {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/sales_chart.png",
  "originalSize": 1024,
  "processedSize": 48500
}
```

## Anteckningar {#notes}

- Ladda upp en `.csv`- eller `.json`-fil. Dataformatet läses från filens innehåll, så en CSV-fil med namnet `.json` bearbetas ändå.
- Värdekolumnen är den kolumn längst till höger som innehåller tal i mer än hälften av sina rader. En kolumn längst till höger med negativa värden hoppas över, eftersom diagramvärden inte kan vara negativa.
- Etikettkolumnen är den kolumn längst till vänster som inte innehåller tal i mer än hälften av sina rader.
- När varje kolumn är numerisk används den första kolumnen för etiketter och den sista för värden.
- En enda kolumn med tal ritas med raderna numrerade 1, 2, 3.
- Den första raden behandlas som en rubrikrad när ingen av dess celler är ett tal.
- JSON-indata kan vara en array av objekt (`label` och `value` om de finns, annars identifieras kolumnerna som för CSV), ett objekt från namn till tal, eller en array inslagen i en egenskap, som `{"data": [...]}`.
- Tal skrivna för visning, som `"1,200"` och `$40`, läses som tal.
- Högst 100 datapunkter som standard, höjs med `MAX_CHART_DATA_POINTS` (0 tar bort gränsen). Alla värden måste vara noll eller större.
- Utdata är alltid en PNG-bild oavsett indataformat.
