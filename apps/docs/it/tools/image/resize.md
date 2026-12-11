---
description: "Ridimensiona le immagini per pixel, percentuale o con modalità di adattamento."
i18n_source_hash: 156bd44896ea
i18n_provenance: human
i18n_output_hash: 78cef4a589cb
i18n_hash_version: 2
---

# Ridimensiona Immagine {#resize}

Ridimensiona le immagini specificando dimensioni esatte in pixel, un fattore di scala percentuale o una modalità di adattamento che controlla come l'immagine si adatta alle dimensioni target.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/image/resize`

Accetta dati form multipart con un file immagine e un campo JSON `settings`.

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| width | integer | No | - | Larghezza target in pixel (max 16383) |
| height | integer | No | - | Altezza target in pixel (max 16383) |
| fit | string | No | `"contain"` | Come l'immagine si adatta alle dimensioni: `contain`, `cover`, `fill`, `inside`, `outside` |
| withoutEnlargement | boolean | No | `false` | Impedisci l'ingrandimento se l'immagine è più piccola del target |
| percentage | number | No | - | Scala per percentuale (ad es. 50 per la metà della dimensione) |
| preset | string | No | - | ID di un canvas per i social media dall'elenco qui sotto. Imposta larghezza e altezza e porta `fit` a `cover` per impostazione predefinita |
| background | string | No | - | Colore esadecimale di sei cifre per il riempimento con `fit: "contain"` (ad es. `"#ffffff"`). Senza, i formati con alfa restano trasparenti e il JPEG viene riempito di nero |

Deve essere fornito almeno uno tra `width`, `height`, `percentage` o `preset`. Un preset imposta la dimensione, quindi non va inviato insieme a `width`, `height` o `percentage`.

### Fit Modes {#fit-modes}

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

## Example Request {#example-request}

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

- La dimensione massima è 16383 pixel su entrambi gli assi (limite di Sharp/libvips).
- Il formato di output corrisponde al formato di input. Gli input HEIC, RAW, PSD e SVG vengono decodificati automaticamente prima dell'elaborazione.
- L'orientamento EXIF viene applicato automaticamente prima del ridimensionamento.
- Il flag `withoutEnlargement` è utile per l'elaborazione in batch dove alcune immagini potrebbero già essere più piccole del target.
