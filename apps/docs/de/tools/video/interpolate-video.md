---
description: "Erhöht die Bildrate eines Videos durch neu berechnete Zwischenbilder."
i18n_source_hash: 2c574cf3a950
i18n_provenance: machine
i18n_output_hash: 469172f5b671
i18n_hash_version: 2
---

# Video interpolieren {#interpolate-video}

Erhöht die Bildrate eines Videos durch neu berechnete Zwischenbilder mit Bewegungsausgleich. Aus einem Clip mit 30 fps werden echte 60 fps, statt jedes Bild zu verdoppeln. Das kostet viel CPU und dauert deutlich länger als [FPS ändern](/de/tools/video/change-fps).

## API-Endpunkt {#api-endpoint}

`POST /api/v1/tools/video/interpolate-video`

Nimmt Multipart-Formulardaten mit einer Videodatei und einem JSON-Feld `settings` an.

## Parameter {#parameters}

| Parameter | Typ | Erforderlich | Standard | Beschreibung |
|-----------|------|----------|---------|-------------|
| mode | string | Nein | `fps` | `fps` setzt eine absolute Zielrate. `multiplier` multipliziert die Quellrate |
| fps | number | Nein | `60` | Zielbildrate (1-240), verwendet wenn `mode` gleich `fps` ist |
| multiplier | number | Nein | `2` | Bildraten-Multiplikator, entweder `2` oder `4`, verwendet wenn `mode` gleich `multiplier` ist |
| quality | string | Nein | `standard` | `standard` oder `high`. `high` erweitert die Bewegungssuche und kostet deutlich mehr CPU |

## Beispielanfrage {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/interpolate-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"mode": "multiplier", "multiplier": 2}'
```

## Beispielantwort {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip_interpolated.mp4",
  "originalSize": 12500000,
  "processedSize": 18400000
}
```

## Hinweise {#notes}

- Die Ausgabe behält Container und Audio der Quelle. Die Audiospur wird kopiert, ihre Dauer und Synchronität bleiben unverändert.
- Die Bewegungsschätzung tut sich bei Verdeckungen und harten Schnitten schwer, was Kanten verschmieren kann. `high` sucht gründlicher, beseitigt das aber nicht.
- Ein Multiplikator braucht eine lesbare Quellbildrate. Eine Datei ohne oder mit `0/0` Bildrate antwortet mit 400 und verlangt stattdessen eine Zielrate.
- Dieses Tool läuft als langer Auftrag. Ein zehnminütiger 1080p-Clip mit 2x Ziel kann viele Minuten dauern.
