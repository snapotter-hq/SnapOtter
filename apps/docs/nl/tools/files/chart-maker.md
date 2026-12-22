---
description: "Maak staaf-, lijn- of taartdiagrammen van CSV- of JSON-data."
i18n_source_hash: 91941b1e86f7
i18n_provenance: machine
i18n_output_hash: e9b99077a781
i18n_hash_version: 2
---

# Grafiekmaker {#chart-maker}

Maak staaf-, lijn- of taartdiagrammen van CSV- of JSON-data. Retourneert een PNG-afbeelding van het weergegeven diagram.

## API-endpoint {#api-endpoint}

`POST /api/v1/tools/files/chart-maker`

Accepteert multipart-formulierdata met een CSV- of JSON-bestand en een JSON-veld `settings`.

## Parameters {#parameters}

| Parameter | Type | Vereist | Standaard | Beschrijving |
|-----------|------|----------|---------|-------------|
| kind | string | Nee | `"bar"` | Diagramtype: `bar`, `line`, `pie` |
| title | string | Nee | - | Diagramtitel (max. 120 tekens) |
| width | integer | Nee | `960` | Diagrambreedte in pixels (320-2048) |
| height | integer | Nee | `540` | Diagramhoogte in pixels (240-1536) |

## Voorbeeldverzoek {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/chart-maker \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@sales.csv" \
  -F 'settings={"kind": "line", "title": "Monthly Sales", "width": 960, "height": 540}'
```

## Voorbeeldantwoord {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/sales_chart.png",
  "originalSize": 1024,
  "processedSize": 48500
}
```

## Opmerkingen {#notes}

- Upload een `.csv`- of `.json`-bestand. Het gegevensformaat wordt uit de bestandsinhoud gelezen, dus een CSV-bestand met de naam `.json` wordt nog steeds verwerkt.
- De waardekolom is de meest rechtse kolom met getallen in meer dan de helft van de rijen. Een meest rechtse kolom met negatieve waarden wordt overgeslagen, omdat diagramwaarden niet negatief kunnen zijn.
- De labelkolom is de meest linkse kolom zonder getallen in meer dan de helft van de rijen.
- Wanneer elke kolom numeriek is, wordt de eerste kolom voor labels gebruikt en de laatste voor waarden.
- Een enkele kolom met getallen wordt in een diagram gezet met de rijen genummerd 1, 2, 3.
- De eerste rij wordt als koprij behandeld wanneer geen enkele cel erin een getal is.
- JSON-invoer kan een array van objecten zijn (`label` en `value` indien aanwezig, anders worden de kolommen zoals bij CSV gedetecteerd), een object van naam naar getal, of een array verpakt in één eigenschap, zoals `{"data": [...]}`.
- Getallen die voor weergave zijn geschreven, zoals `"1,200"` en `$40`, worden als getallen gelezen.
- Standaard maximaal 100 datapunten, te verhogen met `MAX_CHART_DATA_POINTS` (0 heft de limiet op). Alle waarden moeten nul of groter zijn.
- De uitvoer is altijd een PNG-afbeelding, ongeacht het invoerformaat.
