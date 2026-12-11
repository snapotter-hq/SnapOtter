---
description: "Verklein of vergroot afbeeldingen op pixels, percentage of met fit-modi."
i18n_source_hash: 156bd44896ea
i18n_provenance: human
i18n_output_hash: 3d9aeb04a916
i18n_hash_version: 2
---

# Afbeelding herschalen {#resize}

Pas de grootte van afbeeldingen aan door exacte pixelafmetingen op te geven, een percentageschaalfactor of een fit-modus die bepaalt hoe de afbeelding zich aanpast aan de doelafmetingen.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/image/resize`

Accepteert multipart form data met een afbeeldingsbestand en een JSON `settings`-veld.

## Parameters {#parameters}

| Parameter | Type | Vereist | Standaard | Beschrijving |
|-----------|------|----------|---------|-------------|
| width | integer | Nee | - | Doelbreedte in pixels (max. 16383) |
| height | integer | Nee | - | Doelhoogte in pixels (max. 16383) |
| fit | string | Nee | `"contain"` | Hoe de afbeelding in de afmetingen past: `contain`, `cover`, `fill`, `inside`, `outside` |
| withoutEnlargement | boolean | Nee | `false` | Opschalen voorkomen als de afbeelding kleiner is dan het doel |
| percentage | number | Nee | - | Schalen met een percentage (bijv. 50 voor de helft van de grootte) |
| preset | string | Nee | - | ID van een social media-canvas uit de lijst hieronder. Stelt breedte en hoogte in en zet `fit` standaard op `cover` |
| background | string | Nee | - | Zescijferige hexkleur voor de opvulling bij `fit: "contain"` (bijv. `"#ffffff"`). Zonder deze waarde blijven formaten met alfakanaal transparant en wordt JPEG met zwart opgevuld |

Ten minste een van `width`, `height`, `percentage` of `preset` moet worden opgegeven. Een preset bepaalt de grootte, dus stuur die niet mee met `width`, `height` of `percentage`.

### Fit Modes {#fit-modes}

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

## Example Request {#example-request}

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

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 980000
}
```

## Notes {#notes}

- De maximale afmeting is 16383 pixels op beide assen (limiet van Sharp/libvips).
- Het uitvoerformaat komt overeen met het invoerformaat. HEIC-, RAW-, PSD- en SVG-invoer wordt automatisch gedecodeerd voordat deze wordt verwerkt.
- EXIF-oriëntatie wordt automatisch toegepast voordat de grootte wordt aangepast.
- De vlag `withoutEnlargement` is handig voor batchverwerking waarbij sommige afbeeldingen mogelijk al kleiner zijn dan het doel.
