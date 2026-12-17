---
description: Crop studio product photos around the object and lift the exposure per image, using AI background removal for the crop.
---

# Product Photo Finish {#product-photo-finish}

Finds the object in a studio product photo, crops around it with a margin, and lifts the exposure for each image. It is built for anything shot on a plain studio sweep: the crop follows the object rather than the backdrop, so gradient sweeps, soft shadows, and props touching the frame edge do not throw it off the way Smart Crop's Auto Trim can.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/image/product-photo-finish`

**Processing:** Asynchronous (returns 202, poll `/api/v1/jobs/{jobId}/progress` for status via SSE)

**Model bundle:** `background-removal` (4-5 GB), required for every image

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| file | file | Yes | - | Image file (multipart) |
| margin | integer | No | `6` | Space kept around the object, as a percent of the object's size, split across both sides (0-50). The default leaves 3% on each side. Same meaning as the margin in Smart Crop's trim mode |
| liftStrength | number | No | `1` | Multiplier on the exposure lift (0-2). `0` leaves the exposure alone and `1` is the calibrated rule |
| backdrop | string | No | `"keep"` | `keep` leaves the original backdrop in the crop. `color` flattens the object onto `backgroundColor` |
| backgroundColor | string | No | `"#ffffff"` | Six-digit hex color used when `backdrop` is `color` |
| outputFormat | string | No | `"png"` | `png`, `jpeg`, `webp`, or `avif` |
| quality | integer | No | `95` | Output quality for `jpeg`, `webp`, and `avif` (1-100). PNG is always lossless |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/product-photo-finish \
  -F "file=@teapot.jpg" \
  -F 'settings={"margin":6,"backdrop":"color","backgroundColor":"#ffffff","outputFormat":"jpeg"}'
```

## Response {#response}

### Initial Response (202 Accepted) {#initial-response-202-accepted}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

### Final Result (via SSE) {#final-result-via-sse}

```json
{
  "phase": "complete",
  "percent": 100,
  "result": {
    "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "downloadUrl": "/api/v1/download/{jobId}/teapot_finished.jpg",
    "originalSize": 2400000,
    "processedSize": 910000
  }
}
```

## How it works {#how-it-works}

1. Background removal gives a full-resolution mask. The box around every pixel with alpha of 40 or more is the object. Softer pixels, such as a shadow, stay outside it.
2. The box grows by `margin` and is cut from the original photo, so the margin is real backdrop and not a padded canvas.
3. The border median and centre mean luminance are measured on a downscale.
4. A gamma lift is applied at full resolution: `g = clamp(0.62 + 0.0011 * centreLuminance, 0.66, 0.88)`. Dark objects get the strongest lift and bright porcelain barely moves. `liftStrength` scales how far gamma moves from 1.
5. A backdrop with a border median under 60 is treated as black. It is never lifted. A small black-point pull, a quarter of the way to the backdrop level and never more than 20, deepens the blacks while keeping a little grey.
6. With `backdrop` set to `color`, the object is flattened onto the chosen color.

## Notes {#notes}

- Requires the **background-removal** feature bundle. Returns `409` with code `FEATURE_NOT_INSTALLED` if it is not installed.
- The job fails with an input error when no object is found in the image.
- Animated GIF, WebP, and APNG files and multi-page TIFFs are refused with a `400` and the code `MULTI_FRAME_UNSUPPORTED`, because the tool finishes one image at a time. Split the file into separate images first.
- A 16-bit PNG or TIFF stays 16-bit when the output format is PNG and `backdrop` is `keep`. With a color backdrop, or with JPEG, WebP, or AVIF output, the result is 8-bit.
- Everything except margin, lift strength, backdrop, and output format is derived per image. The defaults were calibrated against one set of hand-edited studio photos, so use `liftStrength` to taste.
