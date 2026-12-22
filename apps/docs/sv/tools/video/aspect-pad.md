---
description: "Anpassa en video till ett socialt bildförhållande med enfärgade fält, en suddig fyllning eller en beskärning."
i18n_source_hash: 85ecab94a80b
i18n_provenance: machine
i18n_output_hash: c0036d51d18e
i18n_hash_version: 2
---

# Bildförhållandefyllnad {#aspect-pad}

Anpassa en video till ett målbildförhållande. Verktyget kan lägga till enfärgade fält, fylla det extra utrymmet med en suddig kopia av videon eller beskära bilden till målformen.

## API-slutpunkt {#api-endpoint}

`POST /api/v1/tools/video/aspect-pad`

Tar emot multipart-formulärdata med en videofil och ett JSON-fält `settings`.

## Parametrar {#parameters}

| Parameter | Typ | Obligatorisk | Standard | Beskrivning |
|-----------|------|----------|---------|-------------|
| target | string | Nej | `"9:16"` | Målbildförhållande: `16:9`, `9:16`, `1:1`, `4:5`, `4:3`, `3:4` eller `custom` |
| ratioW | integer | Nej | `1` | Bredd för anpassat förhållande (1-100), används när `target` är `custom` |
| ratioH | integer | Nej | `1` | Höjd för anpassat förhållande (1-100), används när `target` är `custom` |
| fill | string | Nej | `"pad"` | Hur målförhållandet uppnås: `pad`, `blur` eller `crop` |
| color | string | Nej | `"#000000"` | Hex-färg för fälten när `fill` är `pad` (t.ex. `"#000000"` för svart) |
| blur | number | Nej | `20` | Gaussisk suddighetssigma för bakgrunden när `fill` är `blur` (2-50) |

## Förval och fyllningslägen {#presets-and-fill-modes}

Fyra förval täcker de vanligaste sociala formaten. Utdata behåller källans upplösning, så ritytan växer (eller beskärs) runt videon i stället för att renderas i en fast pixelstorlek.

| Förval | Vanlig användning |
|--------|-------------|
| `9:16` | Reels, TikTok, Shorts, Stories |
| `4:5` | Instagram-flödesinlägg |
| `1:1` | Kvadratiska flödesinlägg |
| `16:9` | YouTube och annan liggande video |

För alla andra former ställer du in `target` på `custom` och anger `ratioW` och `ratioH` som heltal från 1 till 100. Till exempel ger `ratioW: 21` och `ratioH: 9` en ultrabred 21:9-bild.

Inställningen `fill` avgör vad som händer med utrymmet mellan videon och målförhållandet:

| Läge | Resultat |
|------|--------|
| `pad` | Behåller bilden i sin ursprungliga storlek och lägger till enfärgade fält i `color` runt den. |
| `blur` | Behåller bilden i sin ursprungliga storlek ovanpå en suddig, skalad kopia av videon. `blur` anger suddighetens styrka, från 2 till 50. |
| `crop` | Skalar videon så att den täcker målformen och beskär det som sticker ut. Ritytan är det största målförhållande som får plats i källan, så beskärningen skalar aldrig upp videon. |

Till exempel, för att beskära ett liggande klipp till ett Instagram-flödesinlägg:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/aspect-pad \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"target": "4:5", "fill": "crop"}'
```

## Exempelbegäran {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/aspect-pad \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"target": "1:1", "color": "#ffffff"}'
```

## Exempelsvar {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip.mp4",
  "originalSize": 12500000,
  "processedSize": 13200000
}
```

## Anteckningar {#notes}

- Om källan redan matchar målförhållandet finns det inga fält att lägga till och utdata behåller källans mått.
- Använd `9:16` för vertikala/porträttformat för sociala medier (TikTok, Reels, Shorts) och `4:5` för Instagram-flödesinlägg, som visar mer vertikalt utrymme än 1:1 utan höjden av en hel Reel.
- Ljudspåret kopieras utan omkodning och utdata behåller indatans container.
- För suddig utfyllnad i stället för enfärgad, ställ in `fill` på `blur`.
