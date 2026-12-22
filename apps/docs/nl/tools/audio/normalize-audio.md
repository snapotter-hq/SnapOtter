---
description: "Egaliseer luidheid naar -16 LUFS voor streaming en podcasts (EBU R128-luidheidsmeting)."
i18n_source_hash: a0f66bd9bdbe
i18n_provenance: human
i18n_output_hash: 9ee8b70aa5bb
---

# Audio normaliseren {#normalize-audio}

Egaliseer audioluidheid naar -16 LUFS met EBU R128-normalisatie, een doel voor streaming en podcasts.

## API-endpoint {#api-endpoint}

`POST /api/v1/tools/audio/normalize-audio`

Accepteert multipart-formuliergegevens met een audiobestand en een JSON `settings`-veld.

## Parameters {#parameters}

Deze tool heeft geen configureerbare parameters. Het past automatisch EBU R128-luidheidsnormalisatie op -16 LUFS toe.

## Voorbeeldverzoek {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/normalize-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.mp3"
```

## Voorbeeldrespons {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/audio.mp3",
  "originalSize": 4500000,
  "processedSize": 4500000
}
```

## Opmerkingen {#notes}

- Gebruikt EBU R128-luidheidsmeting, met -16 LUFS als doel voor streaming en podcasts.
- Ideaal voor podcasts, audioboeken en andere streamingcontent waar consistente luidheid belangrijk is.
- De samplefrequentie van de bron blijft behouden in de uitvoer.
- De uitvoer behoudt meestal de invoercontainer. AAC-invoer wordt geschreven als M4A, en niet-ondersteunde decode-only-invoer valt terug op MP3.
