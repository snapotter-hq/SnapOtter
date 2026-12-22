---
description: "Converteer audio tussen de formaten MP3, WAV, OGG, FLAC en M4A, of naar een doelbestandsgrootte."
i18n_source_hash: 181f374ac8f1
i18n_provenance: human
i18n_output_hash: bd84514cd0c2
i18n_hash_version: 2
---

# Audio converteren {#convert-audio}

Converteer audiobestanden tussen gangbare formaten waaronder MP3, WAV, OGG, FLAC en M4A, met instelbare uitvoerbitrate en samplefrequentie, of comprimeer naar een doelbestandsgrootte zodat het resultaat binnen een uploadlimiet past.

## API-endpoint {#api-endpoint}

`POST /api/v1/tools/audio/convert-audio`

Accepteert multipart-formuliergegevens met een audiobestand en een JSON `settings`-veld.

## Parameters {#parameters}

| Parameter | Type | Vereist | Standaard | Beschrijving |
|-----------|------|----------|---------|-------------|
| format | string | Nee | `"mp3"` | Uitvoerformaat: `mp3`, `wav`, `ogg`, `flac`, `m4a` |
| mode | string | Nee | `"bitrate"` | Conversiemodus: `bitrate` of `targetSize` |
| bitrateKbps | integer | Nee | `192` | Uitvoerbitrate in kbps (32 tot 320). Gebruikt wanneer de modus `bitrate` is |
| targetSizeKb | number | Nee | - | Doelbestandsgrootte in KB (1 KB = 1000 bytes). Vereist wanneer de modus `targetSize` is. Alleen `mp3` en `m4a` kunnen die halen |
| sampleRate | integer | Nee | bronfrequentie | Uitvoersamplefrequentie in Hz: `8000`, `16000`, `22050`, `32000`, `44100`, `48000` of `96000`. 96000 is beschikbaar voor andere formaten dan mp3; mp3 gaat tot maximaal 48000. Laat weg om de samplefrequentie van de bron te behouden |

## Voorbeeldverzoek {#example-request}

Converteer naar MP3 op 192 kbps:

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/convert-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.mp3" \
  -F 'settings={"format": "mp3", "bitrateKbps": 192, "sampleRate": 44100}'
```

Comprimeer naar een doel van 5 MB:

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/convert-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.wav" \
  -F 'settings={"format": "mp3", "mode": "targetSize", "targetSizeKb": 5000}'
```

## Voorbeeldrespons {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/audio.mp3",
  "originalSize": 4500000,
  "processedSize": 2800000
}
```

## Opmerkingen {#notes}

- Ondersteunde invoerformaten zijn onder meer MP3, WAV, OGG, FLAC, AAC, M4A, WMA, AIFF en OPUS.
- Bitrate is alleen van toepassing op lossy-formaten (MP3, OGG, M4A). Lossless-formaten zoals WAV en FLAC negeren deze instelling.
- MP3-uitvoer ondersteunt samplefrequenties tot 48000 Hz. De optie 96000 Hz is alleen van toepassing op WAV, OGG, FLAC en M4A.
- De MP3-bitrate wordt begrensd door de samplefrequentie: maximaal 64 kbps bij 8000 Hz en 160 kbps bij 16000 of 22050 Hz. Verzoeken boven deze limiet worden geweigerd in plaats van stilzwijgend verlaagd.
- De uitvoerbestandsnaam behoudt de oorspronkelijke naam met de nieuwe extensie.
- In de modus `targetSize` berekent de tool een constante bitrate uit het doel en de gemeten audioduur, zodat de uitvoer op of onder het doel blijft. Het taakresultaat voegt `targetKb`, `targetMet: true` en de gekozen `bitrateKbps` toe.
- De doelmodus vereist `mp3`- of `m4a`-uitvoer: dat zijn de CBR-encoders waarvan de grootte de bitrate volgt. `wav`, `flac` en `ogg` worden geweigerd met `AUDIO_TARGET_FORMAT_UNSUPPORTED`.
- De doelmodus gaat nooit onder 32 kbps. Een doel dat te klein is voor de clip bij die ondergrens wordt geweigerd met `AUDIO_TARGET_UNREACHABLE`, en het bericht noemt de kleinste grootte die de audio kan bereiken. Als de duur niet kan worden gemeten, mislukt het verzoek met `AUDIO_DURATION_UNKNOWN`.
- In de MP3-doelmodus wordt de berekende bitrate verlaagd naar de limiet van het formaat bij lage uitvoersamplefrequenties (64 kbps bij 8000 Hz, 160 kbps bij 16000 of 22050 Hz). Het bestand wordt dan alleen kleiner.
