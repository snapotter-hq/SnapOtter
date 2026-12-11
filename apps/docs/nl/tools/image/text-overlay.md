---
description: "Gestileerde tekstoverlays toevoegen met slagschaduwen en achtergrondvakken."
i18n_source_hash: b4ee89d77bca
i18n_provenance: human
i18n_output_hash: 5deaa30f8581
i18n_hash_version: 2
---

# Tekstoverlay {#text-overlay}

Voeg gestileerde tekst toe aan afbeeldingen met een optioneel slagschaduw en een semitransparant achtergrondvak. Geschikt voor titels, bijschriften of annotaties op foto's.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/image/text-overlay`

Accepteert multipart form data met een afbeeldingsbestand en een JSON-veld `settings`.

## Parameters {#parameters}

| Parameter | Type | Vereist | Standaard | Beschrijving |
|-----------|------|----------|---------|-------------|
| text | string | Ja | - | Over te leggen tekst. Er is geen vaste lengtelimiet; de grootte van de instellingenpayload is de grens. |
| fontSize | number | Nee | `48` | Lettergrootte in pixels (8 tot 200) |
| color | string | Nee | `"#FFFFFF"` | Tekstkleur in hex-formaat (`#RRGGBB`) |
| position | string | Nee | `"bottom"` | Plaatsing: `top`, `center`, `bottom`, of `custom` om de tekst op `x` en `y` te plaatsen |
| x | number | Nee | `50` | Horizontaal midden van het tekstblok als percentage van de afbeeldingsbreedte (0 tot 100). Wordt alleen gebruikt wanneer `position` `custom` is |
| y | number | Nee | `50` | Verticaal midden van het tekstblok als percentage van de afbeeldingshoogte (0 tot 100). Wordt alleen gebruikt wanneer `position` `custom` is |
| wrap | boolean | Nee | `true` | Lange tekst over meerdere regels laten lopen |
| maxWidth | number | Nee | `90` | Maximale breedte van een afgebroken regel, als percentage van de afbeeldingsbreedte (10 tot 100) |
| backgroundBox | boolean | Nee | `false` | Toon een semitransparante achtergrondrechthoek achter de tekst |
| backgroundColor | string | Nee | `"#000000"` | Kleur van het achtergrondvak in hex-formaat (`#RRGGBB`) |
| shadow | boolean | Nee | `true` | Pas een slagschaduw toe achter de tekst |

## Voorbeeldverzoek {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "Hello World", "fontSize": 64, "color": "#FFFFFF", "position": "bottom", "shadow": true}'
```

Op een aangepaste positie geplaatst, afgebroken op de helft van de afbeeldingsbreedte:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "A longer caption that wraps", "fontSize": 40, "position": "custom", "x": 30, "y": 20, "maxWidth": 50}'
```

Met een achtergrondvak:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "Caption", "fontSize": 36, "position": "bottom", "backgroundBox": true, "backgroundColor": "#000000"}'
```

## Voorbeeldrespons {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 2470000
}
```

## Opmerkingen {#notes}

- Bij `top`, `center` of `bottom` wordt de tekst horizontaal gecentreerd. `top` en `bottom` houden een marge ter grootte van het lettertype tot de rand aan.
- Bij `custom` wordt het blok gecentreerd op `x` en `y` en binnen de afbeelding gehouden als het past.
- Afgebroken regels worden gecentreerd. Een enkel woord dat breder is dan `maxWidth` wordt tussen tekens afgebroken.
- De slagschaduw gebruikt een offset van 2px met een blur van 3px bij 70% zwarte dekking.
- Het achtergrondvak beslaat de volledige afbeeldingsbreedte bij 70% dekking en omvat het tekstblok plus een opvulling van 0,4 keer de lettergrootte erboven en eronder.
- Tekst wordt weergegeven met het standaard schreefloze lettertype van de server.
- Bij geanimeerde GIF- en WebP-invoer wordt de tekst op elk frame geplaatst.
- Tekst die aan één kant groter dan 32767 pixels zou worden, wordt geweigerd met een 400. Gebruik een kleinere lettergrootte of kortere tekst.
- Het uitvoerformaat komt overeen met het invoerformaat. HEIC-, RAW-, PSD- en SVG-invoer wordt automatisch gedecodeerd vóór verwerking.
