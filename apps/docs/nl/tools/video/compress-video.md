---
description: "Verklein de videobestandsgrootte met kwaliteitscontrole of naar een doelbestandsgrootte."
i18n_source_hash: 6716a522c29c
i18n_provenance: human
i18n_output_hash: c265e87cf158
i18n_hash_version: 2
---

# Video comprimeren {#compress-video}

Verklein videobestanden met instelbare compressiesterkte en optionele resolutieverlaging, of comprimeer naar een doelbestandsgrootte zodat het resultaat binnen een uploadlimiet past.

## API-endpoint {#api-endpoint}

`POST /api/v1/tools/video/compress-video`

Accepteert multipart form data met een videobestand en een JSON-veld `settings`. Dit is een async endpoint: het retourneert direct `202 Accepted` en de voortgang wordt via SSE gestreamd op `GET /api/v1/jobs/{jobId}/progress`.

## Parameters {#parameters}

| Parameter | Type | Vereist | Standaard | Beschrijving |
|-----------|------|----------|---------|-------------|
| mode | string | Nee | `"quality"` | Compressiemodus: `quality` of `targetSize` |
| quality | string | Nee | `"balanced"` | Compressiesterkte: `light`, `balanced`, `strong`. Gebruikt wanneer de modus `quality` is |
| resolution | string | Nee | `"original"` | Uitvoerresolutie: `original`, `1080p`, `720p`, `480p` |
| targetSizeKb | number | Nee | - | Doelbestandsgrootte in KB (1 KB = 1000 bytes). Vereist wanneer de modus `targetSize` is |

## Voorbeeldverzoek {#example-request}

Comprimeer met een kwaliteitsniveau en resolutie:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/compress-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"quality": "strong", "resolution": "720p"}'
```

Comprimeer naar een doel van 10 MB:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/compress-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"mode": "targetSize", "targetSizeKb": 10000}'
```

## Voorbeeldantwoord {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

## Opmerkingen {#notes}

- De preset `light` behoudt een kwaliteit die bijna gelijk is aan het origineel. De preset `strong` verkleint de bestandsgrootte agressief ten koste van de visuele getrouwheid.
- Het verlagen van de resolutie (bijvoorbeeld van 4K naar 720p) versterkt in combinatie met compressie de vermindering van de bestandsgrootte aanzienlijk.
- Voortgangsupdates zijn beschikbaar via SSE op `GET /api/v1/jobs/{jobId}/progress` totdat de taak is voltooid.
- In de modus `targetSize` leidt de tool een videobitrate af uit het doel en de gemeten videoduur, trekt het aandeel van de audiotrack af en codeert H.264 MP4. Hij meet het resultaat en probeert het één keer opnieuw met een lagere bitrate als het bestand nog te groot is; het taakresultaat voegt dan `targetKb` en `targetMet: true` toe.
- De doelmodus schrijft altijd H.264 MP4. `quality` wordt genegeerd en `resolution` geldt nog steeds.
- De webinterface biedt presets voor Discord (10 MB), WhatsApp (16 MB) en e-mail (25 MB), die `targetSizeKb` van 10000, 16000 en 25000 versturen.
- Een doel dat te klein is voor een kijkbaar beeld wordt geweigerd met `TARGET_SIZE_EXCEEDED` in plaats van een diavoorstelling terug te geven. Een video waarvan de duur niet kan worden gemeten, mislukt met `MEDIA_UNDECODABLE`.
