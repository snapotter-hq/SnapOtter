---
description: "Placera en design på en mall för telefon, bärbar dator, affisch, mugg eller t-shirt med perspektivförvrängning, eller på din egen mallbild."
i18n_source_hash: fd56c74fd8d0
i18n_provenance: machine
i18n_output_hash: 83b512b39bac
i18n_hash_version: 2
---

# Mockup-generator {#mockup-generator}

Placera en design på en produktmall. Designen förvrängs mot mallens skärm eller tryckyta med en perspektivtransformation och sätts sedan samman med valfri skugga och bakgrund. De inbyggda mallarna omfattar telefoner, surfplattor, bärbara datorer, en monitor, affischer, en mugg och en t-shirt. Custom-läget tar din egen mallbild och de fyra hörnen för tryckytan.

## API-slutpunkt {#api-endpoint}

`POST /api/v1/tools/image/mockup-generator`

Tar emot multipart form data med en bildfil (designen) och ett JSON-fält `settings`. I custom-läge skickar du två bildfiler: först designen, sedan mallbilden.

## Parametrar {#parameters}

| Parameter | Typ | Obligatorisk | Standard | Beskrivning |
|-----------|------|----------|---------|-------------|
| template | sträng | Nej | `"iphone"` | Inbyggt mall-id, eller `"custom"` |
| customCorners | array | Nej | rektangel med 10 % marginal | Fyra `{x, y}`-punkter, vardera 0-1, som andelar av mallbilden, medurs från övre vänstra hörnet. Endast custom-läge |
| fit | sträng | Nej | `"cover"` | Hur designen fyller tryckytan: `cover`, `contain` eller `stretch` |
| backgroundType | sträng | Nej | `"transparent"` | `transparent`, `solid`, `linear-gradient` eller `radial-gradient` |
| backgroundColor | sträng | Nej | `"#f3f4f6"` | Hexfärg för den enfärgade bakgrunden |
| gradientStops | array | Nej | lila gradient | Två eller fler `{color, position}`-stopp (position 0-100) |
| gradientAngle | tal | Nej | `135` | Vinkel för linjär gradient (0-360) |
| padding | heltal | Nej | `0` | Utrymme runt mockupen i pixlar (0-256) |
| shadowPreset | sträng | Nej | `"none"` | `none`, `subtle`, `medium` eller `dramatic` |
| outputFormat | sträng | Nej | `"png"` | `png`, `jpeg` eller `webp` |

Inbyggda mall-id: `iphone`, `iphone-dark`, `ipad`, `ipad-dark`, `macbook`, `macbook-dark`, `phone-tilted`, `monitor`, `poster-frame`, `poster-angled`, `mug`, `tshirt`.

## Exempelförfrågan {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/mockup-generator \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@design.png" \
  -F 'settings={"template": "phone-tilted", "backgroundType": "solid", "padding": 48, "shadowPreset": "medium"}'
```

Egen mall:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/mockup-generator \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@design.png" \
  -F "file=@my-template.jpg" \
  -F 'settings={"template": "custom", "customCorners": [{"x":0.2,"y":0.25},{"x":0.78,"y":0.22},{"x":0.8,"y":0.7},{"x":0.19,"y":0.72}]}'
```

## Exempelsvar {#example-response}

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

## Anteckningar {#notes}

- `designCorners` anger utdatapositionen i pixlar för designens fyra hörn (övre vänster, övre höger, nedre höger, nedre vänster), efter att utfyllnad och skugga har tillämpats.
- De fyra egna hörnen måste i den ordningen bilda en konvex form. En fjärilsformad eller konkav form avvisas med en 400.
- Mallarna för mugg och t-shirt använder en plan tryckyta med lätt skuggning. Designen sveper sig inte runt muggens kurva.
- Med `contain` förblir varje obetäckt del av en enhetsskärm svart och varje obetäckt del av en tryckyta visar produkten.
- Utdatastorleken följer mallen (eller din mallbild) plus utfyllnad och skugga, och omfattas av samma utdatagränser som Ändra storlek.
