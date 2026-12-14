---
description: Resize images by pixels, percentage, physical size at a chosen DPI, or with fit modes.
---

# Resize Image {#resize}

Resize images by specifying exact pixel dimensions, a physical size in centimetres, millimetres, or inches at a chosen DPI, a percentage scale factor, or a fit mode that controls how the image adapts to the target dimensions.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/image/resize`

Accepts multipart form data with an image file and a JSON `settings` field.

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| width | number | No | - | Target width in pixels when `unit` is `px` (max 16383), or a physical size in the chosen unit |
| height | number | No | - | Target height in pixels when `unit` is `px` (max 16383), or a physical size in the chosen unit |
| unit | string | No | `"px"` | Unit for `width` and `height`: `px`, `cm`, `mm`, or `in`. Physical units convert to pixels at `dpi` and cannot be combined with `percentage` or `preset` |
| dpi | integer | No | `300` | Print resolution used to convert physical units and written into the output, from 1 to 2400 |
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

### Physical Sizes {#physical-sizes}

Set `unit` to `cm`, `mm`, or `in` to give `width` and `height` as a printed size instead of a pixel grid. Each side converts to pixels at `dpi` with `Math.round`, so 3.5 cm at 300 DPI becomes 413 px. Give one dimension and the other follows the source aspect ratio, exactly as it does in pixel mode.

Physical mode applies the 16383-pixel side limit and the total pixel cap to the converted size, not to the number you sent. It writes the DPI into the output's density tag, so the file prints at the size you asked for. `dpi` defaults to 300 and accepts whole numbers from 1 to 2400.

A physical size cannot be combined with `percentage` or `preset`. It is also refused for animated APNGs, multi-page TIFFs, and output formats that cannot store a density tag (WebP, GIF, AVIF, JXL). Convert the file to PNG, JPEG, or TIFF first, or resize by pixels.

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

Resize to a printed size:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"width": 3.5, "unit": "cm", "dpi": 300}'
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
