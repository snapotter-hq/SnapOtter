---
description: "Werkblad- en werkmapbeveiliging uit Office-bestanden verwijderen, of een bestand ontsleutelen met een bekend wachtwoord."
i18n_source_hash: bcf4e9fd1c0a
i18n_provenance: machine
i18n_output_hash: 4f91c7ef05c1
i18n_hash_version: 2
---

# Office-bestand ontgrendelen {#unlock-office}

Verwijder werkblad- en werkmapbeveiliging uit een Excel-bestand, of ontsleutel een .xlsx-, .docx- of .pptx-bestand als je het wachtwoord kent.

## API-endpoint {#api-endpoint}

`POST /api/v1/tools/files/unlock-office`

Accepteert multipart-formuliergegevens met een Office-bestand en een JSON-veld `settings`.

## Parameters {#parameters}

| Parameter | Type | Verplicht | Standaard | Beschrijving |
|-----------|------|----------|---------|-------------|
| password | string | Nee | - | Wachtwoord om een versleuteld bestand te ontsleutelen (1-256 tekens) |

## Voorbeeldverzoek {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/unlock-office \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@budget.xlsx" \
  -F 'settings={}'
```

## Voorbeeldantwoord {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/budget_unlocked.xlsx",
  "originalSize": 18200,
  "processedSize": 18140
}
```

## Opmerkingen {#notes}

- Werkblad- en werkmapbeveiliging is geen versleuteling. Laat het wachtwoord leeg om de beveiliging zonder wachtwoord te verwijderen.
- Voor een bestand dat met een openingswachtwoord is versleuteld, vul dat wachtwoord in bij de instellingen.
- Alleen de beveiligingselementen worden verwijderd. Celwaarden, formules, stijlen en relaties blijven ongewijzigd.
- Een verkeerd wachtwoord geeft een 400-fout en geen uitvoerbestand.
- Oude .xls-, .doc- en .ppt-bestanden gebruiken een ander binair formaat en worden niet ondersteund.
