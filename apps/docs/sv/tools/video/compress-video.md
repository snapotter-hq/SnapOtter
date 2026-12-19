---
description: "Krymp videofilstorleken med kvalitetskontroll eller till en målfilstorlek."
i18n_source_hash: 6716a522c29c
i18n_provenance: human
i18n_output_hash: dc5ec26ac0f6
i18n_hash_version: 2
---

# Komprimera video {#compress-video}

Krymp videofiler med inställbar komprimeringsstyrka och valfri nedskalning av upplösning, eller komprimera till en målfilstorlek så att resultatet ryms inom en uppladdningsgräns.

## API-slutpunkt {#api-endpoint}

`POST /api/v1/tools/video/compress-video`

Tar emot multipart-formulärdata med en videofil och ett JSON-fält `settings`. Detta är en asynkron slutpunkt - den returnerar `202 Accepted` omedelbart och förloppet strömmas via SSE på `GET /api/v1/jobs/{jobId}/progress`.

## Parametrar {#parameters}

| Parameter | Typ | Obligatorisk | Standard | Beskrivning |
|-----------|------|----------|---------|-------------|
| mode | string | Nej | `"quality"` | Komprimeringsläge: `quality` eller `targetSize` |
| quality | string | Nej | `"balanced"` | Komprimeringsstyrka: `light`, `balanced`, `strong`. Används när läget är `quality` |
| resolution | string | Nej | `"original"` | Utdataupplösning: `original`, `1080p`, `720p`, `480p` |
| targetSizeKb | number | Nej | - | Målfilstorlek i KB (1 KB = 1000 byte). Krävs när läget är `targetSize` |

## Exempelbegäran {#example-request}

Komprimera med en kvalitetsnivå och upplösning:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/compress-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"quality": "strong", "resolution": "720p"}'
```

Komprimera till ett mål på 10 MB:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/compress-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"mode": "targetSize", "targetSizeKb": 10000}'
```

## Exempelsvar {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

## Anteckningar {#notes}

- Förinställningen `light` bevarar nära originalkvalitet. Förinställningen `strong` minskar filstorleken aggressivt på bekostnad av visuell trohet.
- Nedskalning av upplösning (t.ex. från 4K till 720p) kombineras med komprimering för betydande storleksminskning.
- Förloppsuppdateringar finns tillgängliga via SSE på `GET /api/v1/jobs/{jobId}/progress` tills jobbet är klart.
- I läget `targetSize` härleder verktyget en videobithastighet från målet och videons avlästa längd, drar av ljudspårets andel och kodar H.264 MP4. Det mäter resultatet och försöker en gång till med lägre bithastighet om filen fortfarande är för stor; jobbresultatet lägger då till `targetKb` och `targetMet: true`.
- Målläget skriver alltid H.264 MP4. `quality` ignoreras och `resolution` gäller fortfarande.
- Webbgränssnittet erbjuder förinställningarna Discord (10 MB), WhatsApp (16 MB) och e-post (25 MB), som skickar `targetSizeKb` på 10000, 16000 och 25000.
- Ett mål som är för litet för en tittbar bild avvisas med `TARGET_SIZE_EXCEEDED` i stället för att returnera ett bildspel. En video vars längd inte kan läsas av misslyckas med `MEDIA_UNDECODABLE`.
