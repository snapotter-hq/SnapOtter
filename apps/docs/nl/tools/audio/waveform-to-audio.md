---
description: "Bouw een audio-envelope opnieuw op uit een golfvormafbeelding."
i18n_source_hash: eaf78e23892e
i18n_provenance: machine
i18n_output_hash: 0b25331f31ae
i18n_hash_version: 2
---

# Golfvorm naar audio {#waveform-to-audio}

Zet een golfvormafbeelding terug om in geluid. Het resultaat volgt de amplitudeverloop van de afbeelding, niet de originele opname. Een golfvormafbeelding bewaart luidheid in de tijd en verliest de fase en frequentie-inhoud van het origineel, dus dit gereedschap schrijft een nieuwe toon of ruis die door dat verloop wordt gevormd.

## API-eindpunt {#api-endpoint}

`POST /api/v1/tools/audio/waveform-to-audio`

Accepteert multipart-formuliergegevens met een afbeeldingsbestand en een JSON-veld `settings`.

## Parameters {#parameters}

| Parameter | Type | Vereist | Standaard | Beschrijving |
|-----------|------|----------|---------|-------------|
| duration | number | Nee | `5` | Uitvoerduur in seconden (0.5 tot 120) |
| carrier | string | Nee | `"tone"` | `tone` of `noise`; het signaal dat het verloop vormt |
| frequency | number | Nee | `220` | Toonhoogte in Hz (40 tot 12000); genegeerd bij ruis |
| gainDb | number | Nee | `0` | Versterking in dB (-30 tot 24) |
| channelMode | string | Nee | `"mono"` | `mono` leest één golfvorm; `stereo` leest twee gestapelde golfvormen, boven links en onder rechts |

## Voorbeeldverzoek {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/waveform-to-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@waveform.png" \
  -F 'settings={"duration": 8, "carrier": "tone", "frequency": 180, "gainDb": -3}'
```

## Voorbeeldantwoord {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/waveform_waveform.wav",
  "originalSize": 180000,
  "processedSize": 705644
}
```

## Opmerkingen {#notes}

- Het gereedschap schat de basislijn als de rij met de meeste inkt, neemt één amplitude per afbeeldingskolom en spreidt die kolommen over de uitvoerduur.
- Een effen achtergrond werkt het best; de achtergrondkleur wordt uit de hoeken gelezen. Een afbeelding zonder leesbare golfvorm geeft 400 in plaats van een stil bestand.
- De uitvoer is altijd 16-bits PCM-WAV op 44,1 kHz. Mono is één kanaal; stereo verwacht twee gestapelde golfvormen.
- Dit is sonificatie van de afbeelding, geen restauratie. Gebruik het originele audiobestand als je het originele geluid nodig hebt.
