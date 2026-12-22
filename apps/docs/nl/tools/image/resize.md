---
description: "Verklein of vergroot afbeeldingen op pixels, percentage, fysieke afmeting bij een gekozen DPI of met fit-modi."
i18n_source_hash: e46d9f139a0b
i18n_provenance: human
i18n_output_hash: cfb53a0d2445
i18n_hash_version: 2
---

# Afbeelding herschalen {#resize}

Pas de grootte van afbeeldingen aan door exacte pixelafmetingen op te geven, een fysieke afmeting in centimeters, millimeters of inches bij een gekozen DPI, een percentageschaalfactor of een fit-modus die bepaalt hoe de afbeelding zich aanpast aan de doelafmetingen.

## API-endpoint {#api-endpoint}

`POST /api/v1/tools/image/resize`

Accepteert multipart form data met een afbeeldingsbestand en een JSON `settings`-veld.

## Parameters {#parameters}

| Parameter | Type | Vereist | Standaard | Beschrijving |
|-----------|------|----------|---------|-------------|
| width | number | Nee | - | Doelbreedte in pixels wanneer `unit` `px` is (max. 16383), of een fysieke afmeting in de gekozen eenheid |
| height | number | Nee | - | Doelhoogte in pixels wanneer `unit` `px` is (max. 16383), of een fysieke afmeting in de gekozen eenheid |
| unit | string | Nee | `"px"` | Eenheid voor `width` en `height`: `px`, `cm`, `mm` of `in`. Fysieke eenheden worden bij `dpi` naar pixels omgerekend en kunnen niet worden gecombineerd met `percentage` of `preset` |
| dpi | integer | Nee | `300` | Drukresolutie waarmee fysieke eenheden worden omgerekend en die in de uitvoer wordt geschreven, van 1 tot 2400 |
| fit | string | Nee | `"contain"` | Hoe de afbeelding in de afmetingen past: `contain`, `cover`, `fill`, `inside`, `outside` |
| withoutEnlargement | boolean | Nee | `false` | Opschalen voorkomen als de afbeelding kleiner is dan het doel |
| percentage | number | Nee | - | Schalen met een percentage (bijv. 50 voor de helft van de grootte) |
| preset | string | Nee | - | ID van een social media-canvas uit de lijst hieronder. Stelt breedte en hoogte in en zet `fit` standaard op `cover` |
| background | string | Nee | - | Zescijferige hexkleur voor de opvulling bij `fit: "contain"` (bijv. `"#ffffff"`). Zonder deze waarde blijven formaten met alfakanaal transparant en wordt JPEG met zwart opgevuld |

Ten minste een van `width`, `height`, `percentage` of `preset` moet worden opgegeven. Een preset bepaalt de grootte, dus stuur die niet mee met `width`, `height` of `percentage`.

### Aanpassingsmodi {#fit-modes}

- **contain** - Pas de grootte aan zodat deze binnen de afmetingen past, met behoud van de beeldverhouding (kan lege ruimte overlaten)
- **cover** - Pas de grootte aan zodat de afmetingen worden gevuld, met behoud van de beeldverhouding (kan bijsnijden)
- **fill** - Uitrekken om exact overeen te komen met de afmetingen (negeert de beeldverhouding)
- **inside** - Zoals `contain`, maar verkleint alleen, vergroot nooit
- **outside** - Zoals `cover`, maar verkleint alleen, vergroot nooit

### Social media-presets {#social-media-presets}

Een `preset` noemt het canvas van een platform en levert de exacte breedte en hoogte, zodat je de pixels niet zelf hoeft uit te rekenen. Een losse preset vult het canvas door bij te snijden (`fit: "cover"`). Zet `fit: "contain"` om in plaats daarvan met randen te passen, en stel `background` in om de kleur van de opvulling te kiezen. De API weigert een onbekende preset-ID.

- Instagram: `instagram-post-square`, `instagram-story`, `instagram-profile`, `instagram-landscape-post`, `instagram-portrait-post`
- Twitter/X: `x-post-image`, `x-header`, `x-profile`
- Facebook: `facebook-post-image`, `facebook-cover`, `facebook-profile`, `facebook-event-cover`
- YouTube: `youtube-thumbnail`, `youtube-channel-banner`, `youtube-profile`
- LinkedIn: `linkedin-post-image`, `linkedin-banner`, `linkedin-profile`
- TikTok: `tiktok-video-cover`, `tiktok-profile`
- WhatsApp: `whatsapp-profile`
- Pinterest: `pinterest-pin`
- Threads: `threads-post-image`

### Fysieke afmetingen {#physical-sizes}

Zet `unit` op `cm`, `mm` of `in` om `width` en `height` als gedrukte afmeting op te geven in plaats van als pixelraster. Elke zijde wordt bij `dpi` met `Math.round` naar pixels omgerekend, dus 3,5 cm bij 300 DPI wordt 413 px. Geef één afmeting op en de andere volgt de beeldverhouding van de bron, precies zoals in de pixelmodus.

De fysieke modus past de limiet van 16383 pixels per zijde en het totale pixelplafond toe op de omgerekende afmeting, niet op het getal dat je hebt gestuurd. De DPI wordt in de dichtheidstag van de uitvoer geschreven, zodat het bestand op de gevraagde afmeting wordt afgedrukt. `dpi` is standaard 300 en accepteert hele getallen van 1 tot 2400.

Een fysieke afmeting kan niet worden gecombineerd met `percentage` of `preset`. Ze wordt ook geweigerd voor geanimeerde APNG's, TIFF's met meerdere pagina's en uitvoerformaten die geen dichtheidstag kunnen opslaan (WebP, GIF, AVIF, JXL). Converteer het bestand eerst naar PNG, JPEG of TIFF, of pas de grootte aan op pixels.

## Voorbeeldverzoek {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"width": 800, "height": 600, "fit": "contain"}'
```

Grootte aanpassen met een percentage:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"percentage": 50}'
```

Naar een gedrukte afmeting schalen:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"width": 3.5, "unit": "cm", "dpi": 300}'
```

## Voorbeeldantwoord {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 980000
}
```

## Opmerkingen {#notes}

- De maximale afmeting is 16383 pixels op beide assen (limiet van Sharp/libvips).
- Het uitvoerformaat komt overeen met het invoerformaat. HEIC-, RAW-, PSD- en SVG-invoer wordt automatisch gedecodeerd voordat deze wordt verwerkt.
- EXIF-oriëntatie wordt automatisch toegepast voordat de grootte wordt aangepast.
- De vlag `withoutEnlargement` is handig voor batchverwerking waarbij sommige afbeeldingen mogelijk al kleiner zijn dan het doel.
