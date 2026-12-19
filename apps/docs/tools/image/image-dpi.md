---
description: Set or check the print resolution (DPI) of an image.
---

# Set Image DPI {#image-dpi}

Set the print resolution stored in an image, or resample its pixels so it keeps the same physical size at a new resolution. The response also reports the density the file carried before the change.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/image/image-dpi`

Accepts multipart form data with an image file and a JSON `settings` field.

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| dpi | integer | No | `300` | Print resolution in dots per inch (1-2400) |
| mode | string | No | `"metadataOnly"` | `metadataOnly` changes the tag only; `resample` scales the pixels so the print size stays the same |

### Modes {#modes}

- `metadataOnly` writes a new density tag and leaves every pixel alone. The print size changes, and the pixel count does not.
- `resample` scales the pixels to hold the physical size at the new resolution. If the input has no density, there is no physical size to preserve, so the tool writes the tag without resampling.

A 3000 x 2000 JPEG tagged at 72 DPI prints at 41.7 x 27.8 inches. Resampling it to 300 DPI would need 12,500 x 8,333 pixels, which is over the 67,108,864-pixel cap, so the useful direction is down. Resampling that file to 36 DPI gives 1,500 x 1,000 pixels and keeps the same print size.

PNG, JPEG, and TIFF store a density. WebP, GIF, AVIF, and JXL drop the value silently, so the tool refuses them with `DPI_UNSUPPORTED_FORMAT`.

A multi-page TIFF keeps every page in `metadataOnly` mode. `resample` is refused for a page stack because the density tag is global, and the request fails with `INVALID_SETTINGS`.

An animated APNG is refused because changing its density would flatten the animation to one frame. Convert it to a still PNG first.

## Example Request {#example-request}

Set the tag to 300 DPI without touching the pixels:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/image-dpi \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"dpi": 300, "mode": "metadataOnly"}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 2460000,
  "inputDpi": 72,
  "dpi": 300,
  "resampled": false,
  "width": 3000,
  "height": 2000,
  "sourceWidth": 3000,
  "sourceHeight": 2000
}
```

- `inputDpi` is `null` when the input carried no density.
- `resampled` is `true` only when `mode` was `resample` and the pixels were scaled.

## Notes {#notes}

- `metadataOnly` is the safe default: it never changes pixels and never recompresses the image.
- Resampling also respects the per-side limit of 16,383 pixels and the output pixel cap, and fails with `RESULT_TOO_LARGE` when the scaled image would cross either one.
- The maximum density is 2400 DPI.
- The output keeps the input format.
