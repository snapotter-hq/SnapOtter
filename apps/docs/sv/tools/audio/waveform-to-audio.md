---
description: "Bygg om ett ljudkuvert från en vågformsbild."
i18n_source_hash: eaf78e23892e
i18n_provenance: machine
i18n_output_hash: b83072196342
i18n_hash_version: 2
---

# Vågform till ljud {#waveform-to-audio}

Gör om en vågformsbild till ljud. Resultatet följer bildens amplitudkuvert, inte den ursprungliga inspelningen. En vågformsbild bevarar ljudstyrka över tid och förlorar originalets fas och frekvensinnehåll, så verktyget skriver en ny ton eller brus som formas av kuvertet.

## API-slutpunkt {#api-endpoint}

`POST /api/v1/tools/audio/waveform-to-audio`

Tar emot multipart-formulärdata med en bildfil och ett JSON-fält `settings`.

## Parametrar {#parameters}

| Parameter | Typ | Obligatorisk | Standard | Beskrivning |
|-----------|------|----------|---------|-------------|
| duration | number | Nej | `5` | Utlängd i sekunder (0.5 till 120) |
| carrier | string | Nej | `"tone"` | `tone` eller `noise`; signalen som kuvertet formar |
| frequency | number | Nej | `220` | Tonhöjd i Hz (40 till 12000); ignoreras för brus |
| gainDb | number | Nej | `0` | Förstärkning i dB (-30 till 24) |
| channelMode | string | Nej | `"mono"` | `mono` läser en vågform; `stereo` läser två staplade vågformer, övre vänster och undre höger |

## Exempelbegäran {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/waveform-to-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@waveform.png" \
  -F 'settings={"duration": 8, "carrier": "tone", "frequency": 180, "gainDb": -3}'
```

## Exempelsvar {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/waveform_waveform.wav",
  "originalSize": 180000,
  "processedSize": 705644
}
```

## Anmärkningar {#notes}

- Verktyget uppskattar baslinjen som raden med mest färg, tar en amplitud per bildkolumn och sprider dessa kolumner över utlängden.
- En enfärgad bakgrund fungerar bäst; bakgrundsfärgen läses från bildens hörn. En bild utan läsbar vågform svarar 400 i stället för en tyst fil.
- Utdata är alltid 16-bitars PCM-WAV vid 44,1 kHz. Mono är en kanal; stereo förväntar sig två staplade vågformer.
- Det här är sonifiering av bilden, inte återställning. Använd den ursprungliga ljudfilen när du behöver originalljudet.
