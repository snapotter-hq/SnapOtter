---
description: "Audio zwischen den Formaten MP3, WAV, OGG, FLAC und M4A oder auf eine Zieldateigröße konvertieren."
i18n_source_hash: 181f374ac8f1
i18n_provenance: human
i18n_output_hash: af6ad65c196f
i18n_hash_version: 2
---

# Audio konvertieren {#convert-audio}

Audiodateien zwischen gängigen Formaten wie MP3, WAV, OGG, FLAC und M4A mit konfigurierbarer Ausgabe-Bitrate und Abtastrate konvertieren oder auf eine Zieldateigröße komprimieren, damit das Ergebnis in ein Upload-Limit passt.

## API-Endpunkt {#api-endpoint}

`POST /api/v1/tools/audio/convert-audio`

Akzeptiert Multipart-Formulardaten mit einer Audiodatei und einem JSON-Feld `settings`.

## Parameter {#parameters}

| Parameter | Typ | Erforderlich | Standard | Beschreibung |
|-----------|------|----------|---------|-------------|
| format | string | Nein | `"mp3"` | Ausgabeformat: `mp3`, `wav`, `ogg`, `flac`, `m4a` |
| mode | string | Nein | `"bitrate"` | Konvertierungsmodus: `bitrate` oder `targetSize` |
| bitrateKbps | integer | Nein | `192` | Ausgabe-Bitrate in kbps (32 bis 320). Wird verwendet, wenn der Modus `bitrate` ist |
| targetSizeKb | number | Nein | - | Zieldateigröße in KB (1 KB = 1000 Bytes). Erforderlich, wenn der Modus `targetSize` ist. Nur `mp3` und `m4a` können sie einhalten |
| sampleRate | integer | Nein | Quellrate | Ausgabe-Abtastrate in Hz: `8000`, `16000`, `22050`, `32000`, `44100`, `48000` oder `96000`. 96000 ist für andere Formate als mp3 verfügbar; mp3 endet bei 48000. Weglassen, um die Quellrate beizubehalten |

## Beispielanfrage {#example-request}

In MP3 mit 192 kbps konvertieren:

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/convert-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.mp3" \
  -F 'settings={"format": "mp3", "bitrateKbps": 192, "sampleRate": 44100}'
```

Auf eine Zielgröße von 5 MB komprimieren:

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/convert-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.wav" \
  -F 'settings={"format": "mp3", "mode": "targetSize", "targetSizeKb": 5000}'
```

## Beispielantwort {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/audio.mp3",
  "originalSize": 4500000,
  "processedSize": 2800000
}
```

## Hinweise {#notes}

- Zu den unterstützten Eingabeformaten gehören MP3, WAV, OGG, FLAC, AAC, M4A, WMA, AIFF und OPUS.
- Die Bitrate gilt nur für verlustbehaftete Formate (MP3, OGG, M4A). Verlustfreie Formate wie WAV und FLAC ignorieren diese Einstellung.
- Die MP3-Ausgabe unterstützt Abtastraten bis zu 48000 Hz. Die Option 96000 Hz gilt nur für WAV, OGG, FLAC und M4A.
- Die MP3-Bitrate ist durch die Abtastrate begrenzt: höchstens 64 kbps bei 8000 Hz und 160 kbps bei 16000 oder 22050 Hz. Anfragen über der Obergrenze werden abgelehnt, statt stillschweigend gesenkt zu werden.
- Der Ausgabedateiname behält den ursprünglichen Namen mit der neuen Erweiterung bei.
- Im Modus `targetSize` berechnet das Tool eine konstante Bitrate aus dem Ziel und der ermittelten Audiodauer, sodass die Ausgabe am oder unter dem Ziel bleibt. Das Aufgabenergebnis fügt `targetKb`, `targetMet: true` und die gewählte `bitrateKbps` hinzu.
- Der Zielmodus benötigt eine `mp3`- oder `m4a`-Ausgabe: Das sind die CBR-Encoder, deren Größe der Bitrate folgt. `wav`, `flac` und `ogg` werden mit `AUDIO_TARGET_FORMAT_UNSUPPORTED` abgelehnt.
- Der Zielmodus geht nie unter 32 kbps. Ein Ziel, das für den Clip bei dieser Untergrenze zu klein ist, wird mit `AUDIO_TARGET_UNREACHABLE` abgelehnt, und die Meldung nennt die kleinste erreichbare Größe. Lässt sich die Länge nicht ermitteln, schlägt die Anfrage mit `AUDIO_DURATION_UNKNOWN` fehl.
- Im MP3-Zielmodus wird die abgeleitete Bitrate bei niedrigen Ausgabe-Abtastraten auf die Obergrenze des Formats gesenkt (64 kbps bei 8000 Hz, 160 kbps bei 16000 oder 22050 Hz). Die Datei wird dann nur kleiner.
