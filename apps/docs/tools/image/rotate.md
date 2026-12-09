---
description: Rotate images by any angle and flip horizontally or vertically.
---

# Rotate & Flip Image {#rotate-flip}

Rotate images by an arbitrary angle and/or flip them horizontally or vertically. Rotation and flip operations can be combined in a single request.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/image/rotate`

Accepts multipart form data with an image file and a JSON `settings` field.

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| angle | number | No | `0` | Rotation angle in degrees (clockwise). Accepts any numeric value. |
| horizontal | boolean | No | `false` | Flip the image horizontally (mirror) |
| vertical | boolean | No | `false` | Flip the image vertically |
| transparent | boolean | No | `false` | Fill the corners a non-right-angle rotation adds with transparency. Only PNG, WebP, AVIF, TIFF and JXL output can carry alpha; JPEG and GIF stay opaque black. An explicit background color still wins. |

## Example Request {#example-request}

Rotate 90 degrees clockwise:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/rotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"angle": 90}'
```

Flip horizontally:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/rotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"horizontal": true}'
```

Rotate and flip together:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/rotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"angle": 45, "vertical": true}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 2480000
}
```

## Notes {#notes}

- Rotation is applied first, then flip operations.
- Non-90-degree rotations (e.g. 45 degrees) will enlarge the canvas to fit the rotated image. The exposed corners are transparent when `transparent` is true and the output format supports alpha (PNG, WebP, AVIF, TIFF, JXL); JPEG and GIF keep the opaque black corners.
- Common values: 90, 180, 270 for quarter-turn rotations.
- EXIF orientation is auto-applied before processing, so the rotation is relative to the visual orientation.
