---
description: Resize images by pixels, percentage, or with fit modes.
---

# Resize Image {#resize}

Resize images by specifying exact pixel dimensions, a percentage scale factor, or a fit mode that controls how the image adapts to the target dimensions.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/image/resize`

Accepts multipart form data with an image file and a JSON `settings` field.

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| width | integer | No | - | Target width in pixels (max 16383) |
| height | integer | No | - | Target height in pixels (max 16383) |
| fit | string | No | `"contain"` | How the image fits the dimensions: `contain`, `cover`, `fill`, `inside`, `outside` |
| withoutEnlargement | boolean | No | `false` | Prevent upscaling if image is smaller than target |
| percentage | number | No | - | Scale by percentage (e.g. 50 for half size) |
| preset | string | No | - | Social media canvas id from the list below. Sets width and height, and defaults `fit` to `cover` |
| background | string | No | - | Six-digit hex padding colour for `fit: "contain"` (e.g. `"#ffffff"`). Without it, alpha formats stay transparent and JPEG pads with black |

At least one of `width`, `height`, `percentage`, or `preset` must be provided. A preset sets the size, so do not send it with `width`, `height`, or `percentage`.

### Fit Modes {#fit-modes}

- **contain** - Resize to fit within the dimensions, preserving aspect ratio (may leave empty space)
- **cover** - Resize to cover the dimensions, preserving aspect ratio (may crop)
- **fill** - Stretch to exactly match dimensions (ignores aspect ratio)
- **inside** - Like `contain`, but only downscales, never upscales
- **outside** - Like `cover`, but only downscales, never upscales

### Social Media Presets {#social-media-presets}

A `preset` names a platform canvas and supplies its exact width and height, so you do not work out the pixels yourself. A bare preset fills the canvas by cropping (`fit: "cover"`). Set `fit: "contain"` to letterbox instead, and set `background` to choose the padding colour. The API rejects an unknown preset id.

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

Resize by percentage:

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

- Maximum dimension is 16383 pixels on either axis (Sharp/libvips limit).
- Output format matches the input format. HEIC, RAW, PSD, and SVG inputs are automatically decoded before processing.
- EXIF orientation is auto-applied before resizing.
- The `withoutEnlargement` flag is useful for batch processing where some images may already be smaller than the target.
