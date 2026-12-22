---
description: "Förstora en video 2x eller 4x med Real-ESRGAN, bildruta för bildruta, och behåll originalljudet."
i18n_source_hash: 0ffb265e39f3
i18n_provenance: machine
i18n_output_hash: 997ca5932632
i18n_hash_version: 2
---

# Uppskala video {#upscale-video}

Förstora en video till 2x eller 4x sin storlek. Varje bildruta går genom samma Real-ESRGAN-modell som bildverktyget [Bilduppskalning](/sv/tools/image/upscale), och videon byggs om med sin ursprungliga bildfrekvens med originalljudet kopierat. Det kräver en GPU.

## Krav {#requirements}

- AI-funktionen Upscale & Enhance, installerad från Inställningar > AI-funktioner.
- Ett NVIDIA-GPU som är tillgängligt för AI-sidecaren. På en server med enbart CPU vägrar verktyget att starta (HTTP 400) i stället för att påbörja ett jobb som skulle ta timmar per klipp. Webbsidan säger det innan du laddar upp. Bildverktyget Bilduppskalning fungerar fortfarande på en CPU.
- Videouppskalning körs alltid på serverns egen sidecar, aldrig på en [fjärransluten AI-worker](/sv/guide/configuration).

## API-slutpunkt {#api-endpoint}

`POST /api/v1/tools/video/upscale-video`

Tar emot multipart-data med en videofil och ett JSON-fält `settings`.

## Parametrar {#parameters}

| Parameter | Typ | Krävs | Standard | Beskrivning |
|-----------|------|----------|---------|-------------|
| scale | number | Nej | `2` | Uppskalningsfaktor, antingen `2` eller `4` |

## Exempelbegäran {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/upscale-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"scale": 2}'
```

## Exempelsvar {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip_upscaled.mp4",
  "originalSize": 12500000,
  "processedSize": 48200000
}
```

## Gränser {#limits}

Varje gräns är en miljövariabel, och `0` stänger av den gränsen.

| Variabel | Standard | Begränsar |
|----------|---------|--------|
| `VIDEO_UPSCALE_MAX_DURATION_S` | `30` | Klippets längd i sekunder |
| `VIDEO_UPSCALE_MAX_FRAMES` | `900` | Totalt antal bildrutor efter avkodning |
| `VIDEO_UPSCALE_MAX_OUTPUT_PIXELS` | `8847360` | Bredd gånger höjd för varje utdatabildruta (cirka 4K) |

Ett klipp över en gräns får svaret 400 innan något jobb startar. Bildrutorna ligger på disk som PNG-filer medan jobbet körs, så tänk på det lediga diskutrymmet i scratch-katalogen när du höjer gränserna. `MAX_VIDEO_DURATION_S` och jobbets tidsgräns gäller fortfarande ovanpå.

## Anteckningar {#notes}

- Utdata behåller källans container och bildfrekvens. Varje ljudström kopieras utan omkodning, så synken ändras inte. Undertext- och dataströmmar tas inte med.
- Utdata är 8-bitars H.264 (eller containerns egen codec). HDR- och 10-bitarskällor blir 8-bitars SDR.
- Förloppet rapporteras per bildruta. Modellen laddas en gång per klipp, och en varm sidecar håller den laddad till nästa.
- En källa utan läsbar bildfrekvens får svaret 400.
