---
description: "Metadata uit een video verwijderen en rapporteren wat er is gevonden."
i18n_source_hash: 9c0af022032a
i18n_provenance: machine
i18n_output_hash: b4232a6d93eb
i18n_hash_version: 2
---

# Videometadata opschonen {#clean-video-metadata}

Verwijder metadata (aanmaakdatum, GPS-coördinaten, cameramodel, softwaretags, enz.) uit een video en rapporteer wat er is verwijderd.

## API-endpoint {#api-endpoint}

`POST /api/v1/tools/video/video-metadata`

Accepteert multipart form data met een videobestand. Deze tool heeft geen instelbare opties.

## Parameters {#parameters}

Deze tool heeft geen parameters. Het verwijdert alle metadata uit de videocontainer.

## Voorbeeldverzoek {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/video-metadata \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4"
```

## Voorbeeldantwoord {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip_clean.mp4",
  "originalSize": 12500000,
  "processedSize": 12480000,
  "metadata": {
    "container": "mov,mp4,m4a,3gp,3g2,mj2",
    "durationS": 42.5,
    "bitrateKbps": 2350,
    "streams": [
      { "type": "video", "codec": "h264", "width": 1920, "height": 1080 },
      { "type": "audio", "codec": "aac", "sampleRate": 48000 }
    ],
    "removed": ["title", "comment", "location", "creation_time"]
  }
}
```

## Opmerkingen {#notes}

- `metadata.removed` geeft de namen van de containertags die zijn verwijderd. Waarden worden niet teruggegeven. Een lege array betekent dat er niets is verwijderd.
- Verwijderde metadata omvat aanmaaktijdstempels, GPS-/locatiegegevens, camera-/apparaatinfo en softwaretags.
- Het beeld- en audiospoor worden gekopieerd zonder opnieuw te encoderen, dus er is geen kwaliteitsverlies.
- Handig voor privacy voordat je video's openbaar deelt.
