---
description: "Dela upp en låt i sång, trummor, bas och övriga stems med Demucs, som separata filer i en ZIP."
i18n_source_hash: 8b70b6e6b39f
i18n_provenance: machine
i18n_output_hash: 9858c7d7ee16
i18n_hash_version: 2
---

# Stemseparering {#stem-separation}

Dela upp en låt i stems som du kan remixa, sampla eller sjunga över. Tvåstemsläget ger dig sången och allt annat (en a cappella och en instrumental). Fyrstemsläget ger dig trummor, bas, övrigt och sång. Separeringen körs på din server med Demucs, så spåret lämnar aldrig ditt nätverk.

## API-slutpunkt {#api-endpoint}

`POST /api/v1/tools/audio/stem-separation`

Tar emot multipart-formulärdata med en ljudfil och en valfri JSON-sträng `settings`.

## Parametrar {#parameters}

| Parameter | Typ | Obligatorisk | Standard | Beskrivning |
|-----------|------|----------|---------|-------------|
| mode | string | Nej | `"two-stem"` | `two-stem` returnerar `vocals` och `accompaniment`. `four-stem` returnerar `drums`, `bass`, `other` och `vocals`. |
| model | string | Nej | `"htdemucs"` | `htdemucs` är standardmodellen. `htdemucs_ft` kör fyra finjusterade modeller, tar ungefär fyra gånger så lång tid och separerar något renare. |
| outputFormat | string | Nej | `"mp3"` | Format för varje stem: `mp3` (320 kbps), `wav` (16 bitar) eller `flac` (16 bitar). |

## Exempelbegäran {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/stem-separation \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@song.mp3" \
  -F 'settings={"mode": "four-stem", "outputFormat": "wav"}'
```

## Exempelsvar {#example-response}

Det här är ett asynkront verktyg. API:et returnerar `202 Accepted` direkt:

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

Följ förloppet via SSE på `GET /api/v1/jobs/{jobId}/progress`. När jobbet är klart levererar SSE-strömmen det slutliga resultatet med en `downloadUrl`. Nedladdningen är en ZIP med namnet `<file>_stems.zip` som innehåller en fil per stem, till exempel `song_vocals.wav` och `song_drums.wav`. Jobbresultatet listar stemnamnen i `resultPayload.stems`.

## Anteckningar {#notes}

- Kräver att funktionspaketet **stem-separation** är installerat. Returnerar `409` med koden `FEATURE_NOT_INSTALLED`, det saknade `feature`, `featureName` och `estimatedSize` om paketet inte är tillgängligt. Paketet är cirka 2-3 GB och innehåller båda modellernas vikter, så inget laddas ned vid förfrågan.
- Separeringen är långsam på en CPU: räkna med flera gånger låtens längd, och ungefär fyra gånger det med `htdemucs_ft`. Ett NVIDIA GPU-kort gör den mycket snabbare.
- All indata som servern kan avkoda fungerar. Själva separeringen körs i stereo vid 44,1 kHz, så en monokälla ger två identiska kanaler per stam. Varje stam omsamplas sedan tillbaka till källans samplingsfrekvens (MP3-stammar når högst 48 kHz).
- Spår som är längre än `STEM_MAX_DURATION_S` (20 minuter som standard) får ett `400`, eftersom modellen håller hela spåret i minnet flera gånger om. Höj värdet, eller sätt det till 0 för ingen gräns, bara om containern har minnet för det.
- Ett stem kan innehålla svaga spår av andra instrument. Så fungerar modellen, det är inget fel i filen.
- Stemseparering körs alltid på den lokala AI-sidecaren och avlastas inte till en fjärransluten AI-worker.