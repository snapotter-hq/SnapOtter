---
description: "Jämna ut ljudstyrkan till -16 LUFS för streaming och poddar (ljudstyrkemätning enligt EBU R128)."
i18n_source_hash: a0f66bd9bdbe
i18n_provenance: human
i18n_output_hash: d82bd91c99fc
---

# Normalisera ljud {#normalize-audio}

Jämna ut ljudstyrkan till -16 LUFS med EBU R128-normalisering, ett mål för streaming och poddar.

## API-slutpunkt {#api-endpoint}

`POST /api/v1/tools/audio/normalize-audio`

Accepterar multipart-formulärdata med en ljudfil och ett JSON `settings`-fält.

## Parametrar {#parameters}

Detta verktyg har inga konfigurerbara parametrar. Det tillämpar EBU R128-ljudstyrkenormalisering på -16 LUFS automatiskt.

## Exempelförfrågan {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/normalize-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.mp3"
```

## Exempelsvar {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/audio.mp3",
  "originalSize": 4500000,
  "processedSize": 4500000
}
```

## Anteckningar {#notes}

- Använder ljudstyrkemätning enligt EBU R128, med målet -16 LUFS för streaming och poddar.
- Idealisk för poddar, ljudböcker och annat streaminginnehåll där konsekvent ljudstyrka är viktig.
- Källans samplingsfrekvens bevaras i utdata.
- Utdata behåller vanligtvis inmatningens container. AAC-inmatning skrivs som M4A, och inmatningar som endast kan avkodas och inte stöds faller tillbaka till MP3.
