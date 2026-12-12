---
description: "Eine Audio-Hüllkurve aus einem Wellenformbild neu aufbauen."
i18n_source_hash: eaf78e23892e
i18n_provenance: machine
i18n_output_hash: c89feb088638
i18n_hash_version: 2
---

# Wellenform zu Audio {#waveform-to-audio}

Ein Wellenformbild wieder in Klang verwandeln. Das Ergebnis folgt der Amplitudenhüllkurve des Bildes, nicht der Originalaufnahme. Ein Wellenformbild speichert Lautstärke über die Zeit und verliert Phase und Frequenzgehalt des Originals, deshalb schreibt dieses Werkzeug einen neuen Ton oder ein Rauschen, das diese Hüllkurve formt.

## API-Endpunkt {#api-endpoint}

`POST /api/v1/tools/audio/waveform-to-audio`

Nimmt Multipart-Formulardaten mit einer Bilddatei und einem JSON-Feld `settings` an.

## Parameter {#parameters}

| Parameter | Typ | Erforderlich | Standard | Beschreibung |
|-----------|------|----------|---------|-------------|
| duration | number | Nein | `5` | Länge der Ausgabe in Sekunden (0.5 bis 120) |
| carrier | string | Nein | `"tone"` | `tone` oder `noise`; das Signal, das die Hüllkurve formt |
| frequency | number | Nein | `220` | Tonhöhe in Hz (40 bis 12000); bei Rauschen ignoriert |
| gainDb | number | Nein | `0` | Verstärkung in dB (-30 bis 24) |
| channelMode | string | Nein | `"mono"` | `mono` liest eine Wellenform; `stereo` liest zwei gestapelte Wellenformen, oben links und unten rechts |

## Beispielanfrage {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/waveform-to-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@waveform.png" \
  -F 'settings={"duration": 8, "carrier": "tone", "frequency": 180, "gainDb": -3}'
```

## Beispielantwort {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/waveform_waveform.wav",
  "originalSize": 180000,
  "processedSize": 705644
}
```

## Hinweise {#notes}

- Das Werkzeug schätzt die Grundlinie als Zeile mit der meisten Tinte, nimmt eine Amplitude pro Bildspalte und verteilt diese Spalten über die Ausgabedauer.
- Ein einfacher Hintergrund ist am besten; die Hintergrundfarbe wird aus den Bildecken gelesen. Ein Bild ohne lesbare Wellenform antwortet mit 400 statt mit einer stillen Datei.
- Die Ausgabe ist immer 16-Bit-PCM-WAV mit 44.1 kHz. Mono ist ein Kanal; Stereo erwartet zwei gestapelte Wellenformen.
- Das ist eine Vertonung des Bildes, keine Wiederherstellung. Nimm die Originaldatei, wenn du den Originalklang brauchst.
