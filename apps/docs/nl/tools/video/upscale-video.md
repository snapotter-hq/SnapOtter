---
description: "Schaalt een video 2x of 4x op met Real-ESRGAN, frame voor frame, met behoud van de originele audio."
i18n_source_hash: 0ffb265e39f3
i18n_provenance: machine
i18n_output_hash: 2ae5fa8968e4
i18n_hash_version: 2
---

# Video opschalen {#upscale-video}

Schaalt een video op naar 2x of 4x de grootte. Elk frame gaat door hetzelfde Real-ESRGAN-model als de afbeeldingstool [Afbeelding opschalen](/nl/tools/image/upscale), en de video wordt opnieuw opgebouwd met de oorspronkelijke framerate, waarbij de originele audio wordt meegekopieerd. Hiervoor is een GPU nodig.

## Vereisten {#requirements}

- De AI-functie Upscale & Enhance, geïnstalleerd via Instellingen > AI-functies.
- Een NVIDIA-GPU die beschikbaar is voor de AI-sidecar. Op een server met alleen een CPU weigert de tool te starten (HTTP 400) in plaats van een job te beginnen die uren per clip zou duren. De webpagina meldt dit voordat je uploadt. De afbeeldingstool Afbeelding opschalen werkt nog steeds op een CPU.
- Video opschalen draait altijd op de eigen sidecar van de server, nooit op een [externe AI-worker](/nl/guide/configuration).

## API-endpoint {#api-endpoint}

`POST /api/v1/tools/video/upscale-video`

Accepteert multipart-formulierdata met een videobestand en een JSON-veld `settings`.

## Parameters {#parameters}

| Parameter | Type | Verplicht | Standaard | Beschrijving |
|-----------|------|----------|---------|-------------|
| scale | number | Nee | `2` | Opschaalfactor, `2` of `4` |

## Voorbeeldverzoek {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/upscale-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"scale": 2}'
```

## Voorbeeldantwoord {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip_upscaled.mp4",
  "originalSize": 12500000,
  "processedSize": 48200000
}
```

## Limieten {#limits}

Elke limiet is een omgevingsvariabele, en `0` schakelt die limiet uit.

| Variabele | Standaard | Beperkt |
|----------|---------|--------|
| `VIDEO_UPSCALE_MAX_DURATION_S` | `30` | Cliplengte in seconden |
| `VIDEO_UPSCALE_MAX_FRAMES` | `900` | Totaal aantal frames na het decoderen |
| `VIDEO_UPSCALE_MAX_OUTPUT_PIXELS` | `8847360` | Breedte maal hoogte van elk uitvoerframe (ongeveer 4K) |

Een clip boven een limiet krijgt 400 voordat er een job start. De frames staan als PNG-bestanden op schijf zolang de job loopt, houd er dus rekening mee dat je deze limieten verhoogt met de vrije schijfruimte van de scratchmap. `MAX_VIDEO_DURATION_S` en de jobtimeout blijven daarbovenop gelden.

## Opmerkingen {#notes}

- De uitvoer behoudt de container en framerate van de bron. Elke audiostream wordt zonder hercodering gekopieerd, dus de synchronisatie verschuift niet. Ondertitel- en datastreams worden niet overgenomen.
- De uitvoer is 8-bits H.264 (of de eigen codec van de container). HDR- en 10-bits bronnen komen eruit als 8-bits SDR.
- De voortgang wordt per frame gemeld. Het model wordt eenmaal per clip geladen, en een warme sidecar houdt het geladen voor de volgende.
- Een bron zonder leesbare framerate antwoordt 400.
