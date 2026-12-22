---
description: "Pas een video aan een sociale beeldverhouding aan met effen balken, een vervaagde vulling of een uitsnede."
i18n_source_hash: 85ecab94a80b
i18n_provenance: machine
i18n_output_hash: 219e2bbb524d
i18n_hash_version: 2
---

# Beeldverhouding opvullen {#aspect-pad}

Pas een video in een doelbeeldverhouding. De tool kan effen balken toevoegen, de extra ruimte vullen met een vervaagde kopie van de video of het beeld bijsnijden tot de doelvorm.

## API-endpoint {#api-endpoint}

`POST /api/v1/tools/video/aspect-pad`

Accepteert multipart-formuliergegevens met een videobestand en een JSON-veld `settings`.

## Parameters {#parameters}

| Parameter | Type | Vereist | Standaard | Beschrijving |
|-----------|------|----------|---------|-------------|
| target | string | Nee | `"9:16"` | Doelbeeldverhouding: `16:9`, `9:16`, `1:1`, `4:5`, `4:3`, `3:4` of `custom` |
| ratioW | integer | Nee | `1` | Breedte van de aangepaste verhouding (1-100), gebruikt wanneer `target` `custom` is |
| ratioH | integer | Nee | `1` | Hoogte van de aangepaste verhouding (1-100), gebruikt wanneer `target` `custom` is |
| fill | string | Nee | `"pad"` | Manier om de doelverhouding te bereiken: `pad`, `blur` of `crop` |
| color | string | Nee | `"#000000"` | Hex-kleur voor de balken wanneer `fill` `pad` is (bijv. `"#000000"` voor zwart) |
| blur | number | Nee | `20` | Gaussiaanse vervagingssigma voor de achtergrond wanneer `fill` `blur` is (2-50) |

## Presets en vulmodi {#presets-and-fill-modes}

Vier presets dekken de gangbare sociale formaten. De uitvoer behoudt de resolutie van de bron, dus het canvas groeit (of wordt bijgesneden) rond de video in plaats van op een vaste pixelgrootte te worden gerenderd.

| Preset | Gangbaar gebruik |
|--------|-------------|
| `9:16` | Reels, TikTok, Shorts, Stories |
| `4:5` | Instagram-feedberichten |
| `1:1` | Vierkante feedberichten |
| `16:9` | YouTube en andere liggende video |

Voor elke andere vorm stelt u `target` in op `custom` en geeft u `ratioW` en `ratioH` door als gehele getallen van 1 tot 100. Bijvoorbeeld `ratioW: 21` en `ratioH: 9` geven een 21:9 ultrawide beeld.

De instelling `fill` bepaalt wat er met de ruimte tussen de video en de doelverhouding gebeurt:

| Modus | Resultaat |
|------|--------|
| `pad` | Houdt het beeld op zijn oorspronkelijke formaat en voegt effen balken in `color` eromheen toe. |
| `blur` | Houdt het beeld op zijn oorspronkelijke formaat boven een vervaagde, geschaalde kopie van de video. `blur` stelt de vervagingssterkte in, van 2 tot 50. |
| `crop` | Schaalt de video om de doelvorm te bedekken en snijdt het overschot bij. Het canvas is de grootste doelverhouding die in de bron past, dus bijsnijden schaalt de video nooit op. |

Om bijvoorbeeld een liggende clip bij te snijden voor een Instagram-feedbericht:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/aspect-pad \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"target": "4:5", "fill": "crop"}'
```

## Voorbeeldverzoek {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/aspect-pad \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"target": "1:1", "color": "#ffffff"}'
```

## Voorbeeldantwoord {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip.mp4",
  "originalSize": 12500000,
  "processedSize": 13200000
}
```

## Opmerkingen {#notes}

- Als de bron al overeenkomt met de doelverhouding, zijn er geen balken toe te voegen en behoudt de uitvoer de afmetingen van de bron.
- Gebruik `9:16` voor verticale/portret-socialmedia-indelingen (TikTok, Reels, Shorts) en `4:5` voor Instagram-feedberichten, die meer verticale ruimte bieden dan 1:1 zonder de hoogte van een volledige Reel.
- De audiotrack wordt gekopieerd zonder opnieuw te coderen en de uitvoer behoudt de container van de invoer.
- Gebruik voor vervaagde opvulling in plaats van een effen kleur `fill` ingesteld op `blur`.
