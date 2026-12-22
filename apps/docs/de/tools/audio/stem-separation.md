---
description: "Teilt einen Song mit Demucs in Gesang, Schlagzeug, Bass und weitere Stems auf, als einzelne Dateien in einem ZIP."
i18n_source_hash: 8b70b6e6b39f
i18n_provenance: machine
i18n_output_hash: 91813aea36e9
i18n_hash_version: 2
---

# Stem-Trennung {#stem-separation}

Teilt einen Song in Stems auf, die du remixen, sampeln oder besingen kannst. Der Zwei-Stem-Modus liefert den Gesang und alles andere (ein Acapella und ein Instrumental). Der Vier-Stem-Modus liefert Schlagzeug, Bass, Sonstiges und Gesang. Die Trennung läuft mit Demucs auf deinem Server, der Track verlässt also nie dein Netzwerk.

## API-Endpunkt {#api-endpoint}

`POST /api/v1/tools/audio/stem-separation`

Akzeptiert Multipart-Formulardaten mit einer Audiodatei und einem optionalen JSON-String `settings`.

## Parameter {#parameters}

| Parameter | Typ | Erforderlich | Standard | Beschreibung |
|-----------|------|----------|---------|-------------|
| mode | string | Nein | `"two-stem"` | `two-stem` liefert `vocals` und `accompaniment`. `four-stem` liefert `drums`, `bass`, `other` und `vocals`. |
| model | string | Nein | `"htdemucs"` | `htdemucs` ist das Standardmodell. `htdemucs_ft` nutzt vier feinabgestimmte Modelle, braucht etwa viermal so lange und trennt etwas sauberer. |
| outputFormat | string | Nein | `"mp3"` | Format jedes Stems: `mp3` (320 kbps), `wav` (16 Bit) oder `flac` (16 Bit). |

## Beispielanfrage {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/stem-separation \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@song.mp3" \
  -F 'settings={"mode": "four-stem", "outputFormat": "wav"}'
```

## Beispielantwort {#example-response}

Dies ist ein asynchrones Tool. Die API gibt sofort `202 Accepted` zurück:

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

Verfolge den Fortschritt per SSE unter `GET /api/v1/jobs/{jobId}/progress`. Sobald der Job abgeschlossen ist, liefert der SSE-Stream das Endergebnis mit einer `downloadUrl`. Der Download ist ein ZIP mit dem Namen `<file>_stems.zip`, das eine Datei pro Stem enthält, zum Beispiel `song_vocals.wav` und `song_drums.wav`. Das Job-Ergebnis listet die Stem-Namen in `resultPayload.stems` auf.

## Hinweise {#notes}

- Erfordert, dass das Feature-Bundle **stem-separation** installiert ist. Ist das Bundle nicht verfügbar, wird `409` mit dem Code `FEATURE_NOT_INSTALLED`, dem fehlenden `feature`, `featureName` und `estimatedSize` zurückgegeben. Das Bundle ist etwa 2-3 GB groß und enthält beide Modellgewichte, daher wird zur Anfragezeit nichts heruntergeladen.
- Die Trennung ist auf einer CPU langsam: Rechne mit dem Mehrfachen der Songlänge, mit `htdemucs_ft` mit etwa dem Vierfachen davon. Eine NVIDIA GPU beschleunigt sie deutlich.
- Jede Eingabe, die der Server dekodieren kann, funktioniert. Die Trennung selbst läuft mit 44,1 kHz Stereo, daher ergibt eine Mono-Quelle pro Stem zwei identische Kanäle. Anschließend wird jeder Stem wieder auf die Abtastrate der Quelle umgerechnet (MP3-Stems erreichen höchstens 48 kHz).
- Titel, die länger als `STEM_MAX_DURATION_S` sind (standardmäßig 20 Minuten), erhalten ein `400`, weil das Modell den gesamten Titel mehrfach im Speicher hält. Erhöhe den Wert oder setze ihn auf 0 für kein Limit, aber nur, wenn der Container genug Speicher hat.
- Ein Stem kann schwache Spuren anderer Instrumente enthalten. Das liegt an der Funktionsweise des Modells und ist kein Fehler in der Datei.
- Die Stem-Trennung läuft immer auf dem lokalen KI-Sidecar und wird nicht an einen entfernten KI-Worker ausgelagert.
