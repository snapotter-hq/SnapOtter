---
description: "Ta bort kalkylblads- och arbetsboksskydd från Office-filer, eller dekryptera en fil med ett känt lösenord."
i18n_source_hash: bcf4e9fd1c0a
i18n_provenance: machine
i18n_output_hash: b9ed0d229dde
i18n_hash_version: 2
---

# Lås upp Office-fil {#unlock-office}

Ta bort kalkylblads- och arbetsboksskydd från en Excel-fil, eller dekryptera en .xlsx-, .docx- eller .pptx-fil när du kan lösenordet.

## API-slutpunkt {#api-endpoint}

`POST /api/v1/tools/files/unlock-office`

Tar emot multipart-formulärdata med en Office-fil och ett JSON-fält `settings`.

## Parametrar {#parameters}

| Parameter | Typ | Krävs | Standard | Beskrivning |
|-----------|------|----------|---------|-------------|
| password | string | Nej | - | Lösenord för att dekryptera en krypterad fil (1-256 tecken) |

## Exempelbegäran {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/unlock-office \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@budget.xlsx" \
  -F 'settings={}'
```

## Exempelsvar {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/budget_unlocked.xlsx",
  "originalSize": 18200,
  "processedSize": 18140
}
```

## Anteckningar {#notes}

- Kalkylblads- och arbetsboksskydd är inte kryptering. Lämna lösenordet tomt för att ta bort skyddet utan lösenord.
- För en fil som krypterats med ett öppningslösenord anger du det lösenordet i inställningsfältet.
- Endast skyddselementen tas bort. Cellvärden, formler, stilar och relationer är oförändrade.
- Ett felaktigt lösenord ger ett 400-fel och ingen utdatafil.
- Äldre .xls-, .doc- och .ppt-filer använder ett annat binärformat och stöds inte.
