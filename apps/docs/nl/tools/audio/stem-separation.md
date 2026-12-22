---
description: "Splits een nummer met Demucs in stems voor zang, drums, bas en overig, als losse bestanden in een ZIP."
i18n_source_hash: 8b70b6e6b39f
i18n_provenance: machine
i18n_output_hash: d15e8a41ab16
i18n_hash_version: 2
---

# Stems scheiden {#stem-separation}

Splits een nummer in stems die je kunt remixen, samplen of waaroverheen je kunt zingen. In de modus met twee stems krijg je de zang en al het andere (een acapella en een instrumentale versie). In de modus met vier stems krijg je drums, bas, other en zang. De scheiding draait met Demucs op je eigen server, dus de track verlaat je netwerk nooit.

## API-endpoint {#api-endpoint}

`POST /api/v1/tools/audio/stem-separation`

Accepteert multipart-formulierdata met één audiobestand en een optionele JSON-string `settings`.

## Parameters {#parameters}

| Parameter | Type | Vereist | Standaard | Beschrijving |
|-----------|------|----------|---------|-------------|
| mode | string | Nee | `"two-stem"` | `two-stem` geeft `vocals` en `accompaniment` terug. `four-stem` geeft `drums`, `bass`, `other` en `vocals` terug. |
| model | string | Nee | `"htdemucs"` | `htdemucs` is het standaardmodel. `htdemucs_ft` draait vier fijn afgestemde modellen, duurt ongeveer vier keer zo lang en scheidt iets zuiverder. |
| outputFormat | string | Nee | `"mp3"` | Formaat van elke stem: `mp3` (320 kbps), `wav` (16-bit) of `flac` (16-bit). |

## Voorbeeldverzoek {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/stem-separation \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@song.mp3" \
  -F 'settings={"mode": "four-stem", "outputFormat": "wav"}'
```

## Voorbeeldantwoord {#example-response}

Dit is een asynchrone tool. De API retourneert direct `202 Accepted`:

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

Volg de voortgang via SSE op `GET /api/v1/jobs/{jobId}/progress`. Zodra de job klaar is, levert de SSE-stream het eindresultaat met een `downloadUrl`. De download is een ZIP met de naam `<file>_stems.zip` met één bestand per stem, zoals `song_vocals.wav` en `song_drums.wav`. Het jobresultaat vermeldt de namen van de stems in `resultPayload.stems`.

## Opmerkingen {#notes}

- Vereist dat de functiebundel **stem-separation** is geïnstalleerd. Als de bundel niet beschikbaar is, retourneert de API `409` met code `FEATURE_NOT_INSTALLED`, de ontbrekende `feature`, `featureName` en `estimatedSize`. De bundel is ongeveer 2-3 GB groot en bevat de gewichten van beide modellen, dus er wordt niets gedownload op het moment van het verzoek.
- Scheiden is langzaam op een CPU: reken op meerdere keren de lengte van het nummer, en ongeveer vier keer dat met `htdemucs_ft`. Een NVIDIA GPU maakt het een stuk sneller.
- Elke invoer die de server kan decoderen werkt. De scheiding zelf draait op 44,1 kHz stereo, dus een monobron levert per stem twee identieke kanalen op. Daarna wordt elke stem teruggebracht naar de samplefrequentie van de bron (MP3-stems komen niet hoger dan 48 kHz).
- Nummers die langer zijn dan `STEM_MAX_DURATION_S` (standaard 20 minuten) krijgen een `400`, omdat het model het hele nummer meerdere keren in het geheugen houdt. Verhoog de waarde, of zet hem op 0 voor geen limiet, alleen als de container genoeg geheugen heeft.
- Een stem kan zwakke sporen van andere instrumenten bevatten. Zo werkt het model, het is geen fout in het bestand.
- Stemscheiding draait altijd op de lokale AI-sidecar en wordt niet uitbesteed aan een externe AI-worker.
