---
description: "Balken mit einer unscharfen Kopie des Videos füllen."
i18n_source_hash: e63392321f5e
i18n_provenance: machine
i18n_output_hash: 8fcb7f0cba70
i18n_hash_version: 2
---

# Weichzeichner-Auffüllung {#blur-pad}

Passen Sie ein Video in ein Zielseitenverhältnis ein, indem Sie den Auffüllbereich mit einer unscharfen, skalierten Kopie des Videos statt mit einfarbigen Balken füllen.

## API-Endpunkt {#api-endpoint}

`POST /api/v1/tools/video/blur-pad`

Akzeptiert Multipart-Formulardaten mit einer Videodatei und einem JSON-Feld `settings`.

## Parameter {#parameters}

| Parameter | Typ | Erforderlich | Standard | Beschreibung |
|-----------|------|----------|---------|-------------|
| target | string | Nein | `"16:9"` | Zielseitenverhältnis: `16:9`, `9:16`, `1:1`, `4:3`, `3:4` |
| blur | number | Nein | `20` | Gaußsches Weichzeichnen-Sigma für den Hintergrund (2-50) |

## Beispielanfrage {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/blur-pad \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"target": "16:9", "blur": 30}'
```

## Beispielantwort {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip.mp4",
  "originalSize": 12500000,
  "processedSize": 14100000
}
```

## Hinweise {#notes}

- Höhere Weichzeichnen-Werte erzeugen einen weicheren, abstrakteren Hintergrund. Niedrigere Werte lassen mehr Details sichtbar.
- Wenn die Quelle bereits dem Zielverhältnis entspricht, gibt es keine Balken zu füllen und die Ausgabe behält die Abmessungen der Quelle.
- Für einfarbige Auffüllung verwenden Sie stattdessen das Tool Aspect Pad.
