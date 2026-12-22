---
description: "Ridimensiona le immagini per pixel, percentuale, dimensione fisica a un DPI scelto o con modalità di adattamento."
i18n_source_hash: e46d9f139a0b
i18n_provenance: human
i18n_output_hash: 2d2851b5181a
i18n_hash_version: 2
---

# Ridimensiona Immagine {#resize}

Ridimensiona le immagini specificando dimensioni esatte in pixel, una dimensione fisica in centimetri, millimetri o pollici a un DPI scelto, un fattore di scala percentuale o una modalità di adattamento che controlla come l'immagine si adatta alle dimensioni target.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/image/resize`

Accetta dati form multipart con un file immagine e un campo JSON `settings`.

## Parametri {#parameters}

| Parametro | Tipo | Obbligatorio | Predefinito | Descrizione |
|-----------|------|----------|---------|-------------|
| width | number | No | - | Larghezza target in pixel quando `unit` è `px` (max 16383), oppure una dimensione fisica nell'unità scelta |
| height | number | No | - | Altezza target in pixel quando `unit` è `px` (max 16383), oppure una dimensione fisica nell'unità scelta |
| unit | string | No | `"px"` | Unità per `width` e `height`: `px`, `cm`, `mm` o `in`. Le unità fisiche vengono convertite in pixel a `dpi` e non possono essere combinate con `percentage` o `preset` |
| dpi | integer | No | `300` | Risoluzione di stampa usata per convertire le unità fisiche e scritta nell'output, da 1 a 2400 |
| fit | string | No | `"contain"` | Come l'immagine si adatta alle dimensioni: `contain`, `cover`, `fill`, `inside`, `outside` |
| withoutEnlargement | boolean | No | `false` | Impedisci l'ingrandimento se l'immagine è più piccola del target |
| percentage | number | No | - | Scala per percentuale (ad es. 50 per la metà della dimensione) |
| preset | string | No | - | ID di un canvas per i social media dall'elenco qui sotto. Imposta larghezza e altezza e porta `fit` a `cover` per impostazione predefinita |
| background | string | No | - | Colore esadecimale di sei cifre per il riempimento con `fit: "contain"` (ad es. `"#ffffff"`). Senza, i formati con alfa restano trasparenti e il JPEG viene riempito di nero |

Deve essere fornito almeno uno tra `width`, `height`, `percentage` o `preset`. Un preset imposta la dimensione, quindi non va inviato insieme a `width`, `height` o `percentage`.

### Modalità di adattamento {#fit-modes}

- **contain** - Ridimensiona per rientrare nelle dimensioni, preservando il rapporto d'aspetto (può lasciare spazio vuoto)
- **cover** - Ridimensiona per coprire le dimensioni, preservando il rapporto d'aspetto (può ritagliare)
- **fill** - Deforma per corrispondere esattamente alle dimensioni (ignora il rapporto d'aspetto)
- **inside** - Come `contain`, ma riduce soltanto, non ingrandisce mai
- **outside** - Come `cover`, ma riduce soltanto, non ingrandisce mai

### Preset per i social media {#social-media-presets}

Un `preset` indica il canvas di una piattaforma e ne fornisce larghezza e altezza esatte, così non devi calcolare i pixel da solo. Un preset da solo riempie il canvas ritagliando (`fit: "cover"`). Imposta `fit: "contain"` per adattare con bande al suo posto e usa `background` per scegliere il colore del riempimento. L'API rifiuta un ID preset sconosciuto.

- Instagram: `instagram-post-square`, `instagram-story`, `instagram-profile`, `instagram-landscape-post`, `instagram-portrait-post`
- Twitter/X: `x-post-image`, `x-header`, `x-profile`
- Facebook: `facebook-post-image`, `facebook-cover`, `facebook-profile`, `facebook-event-cover`
- YouTube: `youtube-thumbnail`, `youtube-channel-banner`, `youtube-profile`
- LinkedIn: `linkedin-post-image`, `linkedin-banner`, `linkedin-profile`
- TikTok: `tiktok-video-cover`, `tiktok-profile`
- WhatsApp: `whatsapp-profile`
- Pinterest: `pinterest-pin`
- Threads: `threads-post-image`

### Dimensioni fisiche {#physical-sizes}

Imposta `unit` su `cm`, `mm` o `in` per indicare `width` e `height` come dimensione stampata anziché come griglia di pixel. Ogni lato viene convertito in pixel a `dpi` con `Math.round`, quindi 3,5 cm a 300 DPI diventano 413 px. Indica una dimensione e l'altra segue le proporzioni della sorgente, esattamente come in modalità pixel.

La modalità fisica applica il limite di 16383 pixel per lato e il tetto totale di pixel alla dimensione convertita, non al numero inviato. Scrive il DPI nel tag di densità dell'output, così il file viene stampato alla dimensione richiesta. `dpi` è 300 per impostazione predefinita e accetta numeri interi da 1 a 2400.

Una dimensione fisica non può essere combinata con `percentage` o `preset`. Viene inoltre rifiutata per APNG animati, TIFF multipagina e formati di output che non possono memorizzare un tag di densità (WebP, GIF, AVIF, JXL). Converti prima il file in PNG, JPEG o TIFF, oppure ridimensiona per pixel.

## Esempio di richiesta {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"width": 800, "height": 600, "fit": "contain"}'
```

Ridimensiona per percentuale:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"percentage": 50}'
```

Ridimensiona a una dimensione stampata:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"width": 3.5, "unit": "cm", "dpi": 300}'
```

## Esempio di risposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 980000
}
```

## Note {#notes}

- La dimensione massima è 16383 pixel su entrambi gli assi (limite di Sharp/libvips).
- Il formato di output corrisponde al formato di input. Gli input HEIC, RAW, PSD e SVG vengono decodificati automaticamente prima dell'elaborazione.
- L'orientamento EXIF viene applicato automaticamente prima del ridimensionamento.
- Il flag `withoutEnlargement` è utile per l'elaborazione in batch dove alcune immagini potrebbero già essere più piccole del target.
