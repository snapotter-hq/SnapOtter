---
description: "Ändra storlek på bilder efter pixlar, procent, fysisk storlek vid ett valt DPI eller med anpassningslägen."
i18n_source_hash: e46d9f139a0b
i18n_provenance: human
i18n_output_hash: a71a3bd0e1be
i18n_hash_version: 2
---

# Ändra bildstorlek {#resize}

Ändra storlek på bilder genom att ange exakta pixeldimensioner, en fysisk storlek i centimeter, millimeter eller tum vid ett valt DPI, en procentuell skalfaktor eller ett anpassningsläge som styr hur bilden anpassas till måldimensionerna.

## API-slutpunkt {#api-endpoint}

`POST /api/v1/tools/image/resize`

Tar emot multipart-formulärdata med en bildfil och ett JSON-fält `settings`.

## Parametrar {#parameters}

| Parameter | Typ | Obligatorisk | Standard | Beskrivning |
|-----------|------|----------|---------|-------------|
| width | number | Nej | - | Målbredd i pixlar när `unit` är `px` (max 16383), eller en fysisk storlek i den valda enheten |
| height | number | Nej | - | Målhöjd i pixlar när `unit` är `px` (max 16383), eller en fysisk storlek i den valda enheten |
| unit | string | Nej | `"px"` | Enhet för `width` och `height`: `px`, `cm`, `mm` eller `in`. Fysiska enheter räknas om till pixlar vid `dpi` och kan inte kombineras med `percentage` eller `preset` |
| dpi | integer | Nej | `300` | Upplösning för utskrift som används för att räkna om fysiska enheter och skrivs in i utdata, från 1 till 2400 |
| fit | string | Nej | `"contain"` | Hur bilden anpassas till dimensionerna: `contain`, `cover`, `fill`, `inside`, `outside` |
| withoutEnlargement | boolean | Nej | `false` | Förhindra uppskalning om bilden är mindre än målet |
| percentage | number | Nej | - | Skala med procent (t.ex. 50 för halv storlek) |
| preset | string | Nej | - | ID för en canvas för sociala medier från listan nedan. Anger bredd och höjd och sätter `fit` till `cover` som standard |
| background | string | Nej | - | Sexsiffrig hexfärg för utfyllnad vid `fit: "contain"` (t.ex. `"#ffffff"`). Utan den förblir format med alfakanal transparenta och JPEG fylls ut med svart |

Minst en av `width`, `height`, `percentage` eller `preset` måste anges. En förinställning anger storleken, så skicka den inte tillsammans med `width`, `height` eller `percentage`.

### Anpassningslägen {#fit-modes}

- **contain** - Ändra storlek för att rymmas inom dimensionerna, med bevarat bildförhållande (kan lämna tomt utrymme)
- **cover** - Ändra storlek för att täcka dimensionerna, med bevarat bildförhållande (kan beskära)
- **fill** - Sträck ut för att exakt matcha dimensionerna (ignorerar bildförhållande)
- **inside** - Som `contain`, men skalar bara ned, aldrig upp
- **outside** - Som `cover`, men skalar bara ned, aldrig upp

### Förinställningar för sociala medier {#social-media-presets}

En `preset` namnger en plattforms canvas och anger dess exakta bredd och höjd, så du slipper räkna ut pixlarna själv. En ensam förinställning fyller canvasen genom beskärning (`fit: "cover"`). Ställ in `fit: "contain"` för att i stället anpassa med kanter, och använd `background` för att välja utfyllnadsfärg. API:et avvisar ett okänt förinställnings-ID.

- Instagram: `instagram-post-square`, `instagram-story`, `instagram-profile`, `instagram-landscape-post`, `instagram-portrait-post`
- Twitter/X: `x-post-image`, `x-header`, `x-profile`
- Facebook: `facebook-post-image`, `facebook-cover`, `facebook-profile`, `facebook-event-cover`
- YouTube: `youtube-thumbnail`, `youtube-channel-banner`, `youtube-profile`
- LinkedIn: `linkedin-post-image`, `linkedin-banner`, `linkedin-profile`
- TikTok: `tiktok-video-cover`, `tiktok-profile`
- WhatsApp: `whatsapp-profile`
- Pinterest: `pinterest-pin`
- Threads: `threads-post-image`

### Fysiska storlekar {#physical-sizes}

Ställ in `unit` på `cm`, `mm` eller `in` för att ange `width` och `height` som en tryckt storlek i stället för ett pixelrutnät. Varje sida räknas om till pixlar vid `dpi` med `Math.round`, så 3,5 cm vid 300 DPI blir 413 px. Ange en dimension och den andra följer källans bildförhållande, precis som i pixelläget.

Det fysiska läget tillämpar gränsen på 16383 pixlar per sida och det totala pixeltaket på den omräknade storleken, inte på talet du skickade. Det skriver DPI i utdatans densitetstag så att filen skrivs ut i den storlek du bad om. `dpi` är 300 som standard och accepterar heltal från 1 till 2400.

En fysisk storlek kan inte kombineras med `percentage` eller `preset`. Den avvisas också för animerade APNG:er, flersidiga TIFF:ar och utdataformat som inte kan lagra en densitetstag (WebP, GIF, AVIF, JXL). Konvertera filen till PNG, JPEG eller TIFF först, eller ändra storlek i pixlar.

## Exempelförfrågan {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"width": 800, "height": 600, "fit": "contain"}'
```

Ändra storlek med procent:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"percentage": 50}'
```

Ändra storlek till en tryckt storlek:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"width": 3.5, "unit": "cm", "dpi": 300}'
```

## Exempelsvar {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 980000
}
```

## Anteckningar {#notes}

- Maximal dimension är 16383 pixlar på vardera axeln (Sharp/libvips-gräns).
- Utdataformatet matchar indataformatet. HEIC-, RAW-, PSD- och SVG-indata avkodas automatiskt före bearbetning.
- EXIF-orientering appliceras automatiskt före storleksändring.
- Flaggan `withoutEnlargement` är användbar för batchbearbetning där vissa bilder redan kan vara mindre än målet.
