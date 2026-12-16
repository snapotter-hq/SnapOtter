---
description: "Plaats een ontwerp met een perspectiefvervorming op een template voor een telefoon, laptop, poster, mok of t-shirt, of op je eigen templateafbeelding."
i18n_source_hash: fd56c74fd8d0
i18n_provenance: machine
i18n_output_hash: b4ac14cec89f
i18n_hash_version: 2
---

# Mockupgenerator {#mockup-generator}

Plaats een ontwerp op een producttemplate. Het ontwerp wordt met een perspectieftransformatie op het scherm of printgebied van het template gebogen en daarna samengesteld met een optionele schaduw en achtergrond. Ingebouwde templates omvatten telefoons, tablets, laptops, een monitor, posters, een mok en een t-shirt. De custom-modus neemt je eigen templateafbeelding en de vier hoeken van het printgebied.

## API-endpoint {#api-endpoint}

`POST /api/v1/tools/image/mockup-generator`

Accepteert multipart-formuliergegevens met één afbeeldingsbestand (het ontwerp) en een JSON-veld `settings`. Stuur in custom-modus twee afbeeldingsbestanden: eerst het ontwerp, daarna je templateafbeelding.

## Parameters {#parameters}

| Parameter | Type | Vereist | Standaard | Beschrijving |
|-----------|------|----------|---------|-------------|
| template | string | Nee | `"iphone"` | Ingebouwde template-id, of `"custom"` |
| customCorners | array | Nee | rechthoek met 10% inspringing | Vier `{x, y}`-punten, elk 0-1, als fracties van de templateafbeelding, met de klok mee vanaf linksboven. Alleen custom-modus |
| fit | string | Nee | `"cover"` | Hoe het ontwerp het printgebied vult: `cover`, `contain` of `stretch` |
| backgroundType | string | Nee | `"transparent"` | `transparent`, `solid`, `linear-gradient` of `radial-gradient` |
| backgroundColor | string | Nee | `"#f3f4f6"` | Hexkleur voor de effen achtergrond |
| gradientStops | array | Nee | paars verloop | Twee of meer `{color, position}`-stops (positie 0-100) |
| gradientAngle | number | Nee | `135` | Hoek van het lineaire verloop (0-360) |
| padding | integer | Nee | `0` | Ruimte rond de mockup in pixels (0-256) |
| shadowPreset | string | Nee | `"none"` | `none`, `subtle`, `medium` of `dramatic` |
| outputFormat | string | Nee | `"png"` | `png`, `jpeg` of `webp` |

Ingebouwde template-id's: `iphone`, `iphone-dark`, `ipad`, `ipad-dark`, `macbook`, `macbook-dark`, `phone-tilted`, `monitor`, `poster-frame`, `poster-angled`, `mug`, `tshirt`.

## Voorbeeldaanvraag {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/mockup-generator \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@design.png" \
  -F 'settings={"template": "phone-tilted", "backgroundType": "solid", "padding": 48, "shadowPreset": "medium"}'
```

Eigen template:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/mockup-generator \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@design.png" \
  -F "file=@my-template.jpg" \
  -F 'settings={"template": "custom", "customCorners": [{"x":0.2,"y":0.25},{"x":0.78,"y":0.22},{"x":0.8,"y":0.7},{"x":0.19,"y":0.72}]}'
```

## Voorbeeldantwoord {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/design-mockup.png",
  "originalSize": 48000,
  "processedSize": 210000,
  "template": "phone-tilted",
  "width": 1600,
  "height": 1600,
  "designCorners": [
    { "x": 470, "y": 300 },
    { "x": 970, "y": 240 },
    { "x": 1030, "y": 1200 },
    { "x": 420, "y": 1270 }
  ]
}
```

## Opmerkingen {#notes}

- `designCorners` geeft de pixelpositie in de uitvoer van de vier hoeken van het ontwerp (linksboven, rechtsboven, rechtsonder, linksonder), nadat padding en schaduw zijn toegepast.
- De vier custom-hoeken moeten in die volgorde een convexe vorm vormen. Een vlinderdasvorm of concave vorm wordt geweigerd met een 400.
- De templates voor de mok en het t-shirt gebruiken een vlak printgebied met lichte schaduwing. Het ontwerp volgt de kromming van de mok niet.
- Met `contain` blijft een onbedekt deel van een apparaatscherm zwart en toont een onbedekt deel van een printgebied het product.
- De uitvoergrootte volgt het template (of je templateafbeelding) plus padding en schaduw en valt onder dezelfde uitvoerlimieten als Resize.
