---
description: "Lägg till stilsatta textöverlägg med slagskuggor och bakgrundsrutor."
i18n_source_hash: b4ee89d77bca
i18n_provenance: human
i18n_output_hash: 26f696ce2d26
i18n_hash_version: 2
---

# Textöverlägg {#text-overlay}

Lägg till stilsatt text på bilder med valfri slagskugga och halvgenomskinlig bakgrundsruta. Lämpligt för titlar, bildtexter eller anteckningar på foton.

## API-slutpunkt {#api-endpoint}

`POST /api/v1/tools/image/text-overlay`

Tar emot multipart-formulärdata med en bildfil och ett JSON-fält `settings`.

## Parametrar {#parameters}

| Parameter | Typ | Obligatorisk | Standard | Beskrivning |
|-----------|------|----------|---------|-------------|
| text | string | Ja | - | Text att lägga över. Det finns ingen fast längdgräns; storleken på inställningsnyttolasten är gränsen. |
| fontSize | number | Nej | `48` | Teckenstorlek i pixlar (8 till 200) |
| color | string | Nej | `"#FFFFFF"` | Textfärg i hex-format (`#RRGGBB`) |
| position | string | Nej | `"bottom"` | Placering: `top`, `center`, `bottom` eller `custom` för att placera texten vid `x` och `y` |
| x | number | Nej | `50` | Textblockets horisontella mittpunkt som procent av bildbredden (0 till 100). Används bara när `position` är `custom` |
| y | number | Nej | `50` | Textblockets vertikala mittpunkt som procent av bildhöjden (0 till 100). Används bara när `position` är `custom` |
| wrap | boolean | Nej | `true` | Radbryt lång text till flera rader |
| maxWidth | number | Nej | `90` | Bredaste tillåtna radbrutna rad, som procent av bildbredden (10 till 100) |
| backgroundBox | boolean | Nej | `false` | Visa en halvgenomskinlig bakgrundsrektangel bakom texten |
| backgroundColor | string | Nej | `"#000000"` | Bakgrundsruteens färg i hex-format (`#RRGGBB`) |
| shadow | boolean | Nej | `true` | Lägg till en slagskugga bakom texten |

## Exempelbegäran {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "Hello World", "fontSize": 64, "color": "#FFFFFF", "position": "bottom", "shadow": true}'
```

Placerad på en anpassad position, radbruten vid halva bildbredden:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "A longer caption that wraps", "fontSize": 40, "position": "custom", "x": 30, "y": 20, "maxWidth": 50}'
```

Med en bakgrundsruta:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "Caption", "fontSize": 36, "position": "bottom", "backgroundBox": true, "backgroundColor": "#000000"}'
```

## Exempelsvar {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 2470000
}
```

## Anteckningar {#notes}

- Med `top`, `center` eller `bottom` centreras texten horisontellt. `top` och `bottom` behåller en marginal från kanten som motsvarar teckenstorleken.
- Med `custom` centreras blocket på `x` och `y` och hålls inom bilden när det ryms.
- Radbrutna rader centreras. Ett enskilt ord som är bredare än `maxWidth` bryts mellan tecken.
- Slagskuggan använder en 2px förskjutning med 3px oskärpa vid 70 % svart opacitet.
- Bakgrundsrutan täcker hela bildbredden vid 70 % opacitet och omfattar textblocket plus utfyllnad på 0,4 gånger teckenstorleken ovanför och under.
- Text renderas med serverns standardteckensnitt utan seriffer.
- Animerade GIF- och WebP-indata får texten på varje bildruta.
- Text som skulle renderas större än 32767 pixlar på någon sida avvisas med 400. Använd en mindre teckenstorlek eller kortare text.
- Utdataformatet matchar indataformatet. HEIC, RAW, PSD och SVG-indata avkodas automatiskt före bearbetning.
