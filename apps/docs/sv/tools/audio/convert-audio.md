---
description: "Konvertera ljud mellan formaten MP3, WAV, OGG, FLAC och M4A, eller till en målfilstorlek."
i18n_source_hash: 181f374ac8f1
i18n_provenance: human
i18n_output_hash: e6852da6f9f1
i18n_hash_version: 2
---

# Konvertera ljud {#convert-audio}

Konvertera ljudfiler mellan vanliga format inklusive MP3, WAV, OGG, FLAC och M4A, med inställbar utdatabithastighet och samplingsfrekvens, eller komprimera till en målfilstorlek så att resultatet ryms inom en uppladdningsgräns.

## API-slutpunkt {#api-endpoint}

`POST /api/v1/tools/audio/convert-audio`

Accepterar multipart-formulärdata med en ljudfil och ett JSON `settings`-fält.

## Parametrar {#parameters}

| Parameter | Typ | Obligatorisk | Standard | Beskrivning |
|-----------|------|----------|---------|-------------|
| format | string | Nej | `"mp3"` | Utdataformat: `mp3`, `wav`, `ogg`, `flac`, `m4a` |
| mode | string | Nej | `"bitrate"` | Konverteringsläge: `bitrate` eller `targetSize` |
| bitrateKbps | integer | Nej | `192` | Utdatabithastighet i kbps (32 till 320). Används när läget är `bitrate` |
| targetSizeKb | number | Nej | - | Målfilstorlek i KB (1 KB = 1000 byte). Krävs när läget är `targetSize`. Endast `mp3` och `m4a` kan uppfylla den |
| sampleRate | integer | Nej | källans frekvens | Utdatasamplingsfrekvens i Hz: `8000`, `16000`, `22050`, `32000`, `44100`, `48000` eller `96000`. 96000 är tillgängligt för andra format än mp3; mp3 går som högst till 48000. Utelämna för att behålla källans frekvens |

## Exempelförfrågan {#example-request}

Konvertera till MP3 med 192 kbps:

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/convert-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.mp3" \
  -F 'settings={"format": "mp3", "bitrateKbps": 192, "sampleRate": 44100}'
```

Komprimera till ett mål på 5 MB:

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/convert-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.wav" \
  -F 'settings={"format": "mp3", "mode": "targetSize", "targetSizeKb": 5000}'
```

## Exempelsvar {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/audio.mp3",
  "originalSize": 4500000,
  "processedSize": 2800000
}
```

## Anteckningar {#notes}

- Inmatningsformat som stöds inkluderar MP3, WAV, OGG, FLAC, AAC, M4A, WMA, AIFF och OPUS.
- Bithastighet gäller endast förlustkomprimerade format (MP3, OGG, M4A). Förlustfria format som WAV och FLAC ignorerar den här inställningen.
- MP3-utdata stöder samplingsfrekvenser upp till 48000 Hz. Alternativet 96000 Hz gäller endast WAV, OGG, FLAC och M4A.
- MP3-bithastigheten begränsas av samplingsfrekvensen: högst 64 kbps vid 8000 Hz och 160 kbps vid 16000 eller 22050 Hz. Förfrågningar över gränsen avvisas i stället för att tyst sänkas.
- Utdatafilnamnet behåller det ursprungliga namnet med den nya filändelsen.
- I läget `targetSize` beräknar verktyget en konstant bithastighet från målet och ljudets avlästa längd, så att utdata håller sig på eller under målet. Jobbresultatet lägger till `targetKb`, `targetMet: true` och den valda `bitrateKbps`.
- Målläget kräver `mp3`- eller `m4a`-utdata: det är CBR-kodarna vars storlek följer bithastigheten. `wav`, `flac` och `ogg` avvisas med `AUDIO_TARGET_FORMAT_UNSUPPORTED`.
- Målläget går aldrig under 32 kbps. Ett mål som är för litet för klippet vid den gränsen avvisas med `AUDIO_TARGET_UNREACHABLE`, och meddelandet anger den minsta storlek ljudet kan nå. Om längden inte kan läsas av misslyckas begäran med `AUDIO_DURATION_UNKNOWN`.
- I MP3-målläget sänks den beräknade bithastigheten till formatets tak vid låga utdatasamplingsfrekvenser (64 kbps vid 8000 Hz, 160 kbps vid 16000 eller 22050 Hz). Filen blir då bara mindre.
