---
description: "Wandelt Sprache mit KI-gestützter Transkription in Text um."
i18n_source_hash: 359eab312bad
i18n_provenance: human
i18n_output_hash: 15ccae3956c6
i18n_hash_version: 2
---

# Audio transkribieren {#transcribe-audio}

Wandelt Sprache mithilfe KI-gestützter Transkription (faster-whisper) in Text um. Unterstützt die Ausgabeformate Klartext, SRT und VTT mit automatischer oder manueller Sprachauswahl.

## API-Endpunkt {#api-endpoint}

`POST /api/v1/tools/audio/transcribe-audio`

Akzeptiert Multipart-Formulardaten mit einer Audiodatei und einem JSON-Feld `settings`.

## Parameter {#parameters}

| Parameter | Typ | Erforderlich | Standard | Beschreibung |
|-----------|------|----------|---------|-------------|
| language | string | Nein | `"auto"` | Sprache: `auto`, `en`, `de`, `fr`, `es`, `zh`, `ja`, `ko`, `id`, `th`, `vi` |
| model | string | Nein | `"small"` | Whisper-Modellgröße: `tiny`, `base`, `small`, `medium`. Nur `small` wird im Transkriptions-Bundle mitgeliefert; die anderen Größen benötigen ein Verzeichnis unter `<MODELS_PATH>/faster-whisper-<size>` oder `SNAPOTTER_ALLOW_MODEL_DOWNLOAD=1` und sind auf einer CPU langsamer |
| outputFormat | string | Nein | `"txt"` | Ausgabeformat: `txt`, `srt`, `vtt` |

## Beispielanfrage {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/transcribe-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.mp3" \
  -F 'settings={"language": "en", "outputFormat": "srt"}'
```

## Beispielantwort {#example-response}

Dies ist ein asynchrones Tool. Die API gibt sofort `202 Accepted` zurück:

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

Verfolge den Fortschritt per SSE unter `GET /api/v1/jobs/{jobId}/progress`. Sobald der Job abgeschlossen ist, liefert der SSE-Stream das Endergebnis mit einer `downloadUrl`.

## Hinweise {#notes}

- Erfordert die Installation des Feature-Bundles **transcription**. Gibt `409` mit dem Code `FEATURE_NOT_INSTALLED`, dem fehlenden `feature`, `featureName` und `estimatedSize` zurück, wenn das Bundle nicht verfügbar ist.
- Verwendet faster-whisper für die Transkription. Die Sprache `auto` erkennt die gesprochene Sprache automatisch.
- Die Formate `srt` und `vtt` enthalten Zeitstempel für jedes Segment und eignen sich für Untertitel.
- Das Format `txt` gibt Klartext ohne Zeitstempel zurück.
- Dies ist ein länger laufendes KI-Tool; die Verarbeitungszeit hängt von der Audiolänge und der Server-Hardware ab.
