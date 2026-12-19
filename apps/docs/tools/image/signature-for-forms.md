---
description: Crop a signature to its ink, set the exact pixel box, and keep it under a KB cap.
---

# Signature for Forms {#signature-for-forms}

Turn a photo or scan of a signature into a clean, correctly sized image for an online form. The tool thresholds the scan into ink and paper, trims the empty margin, fits the ink inside a box you choose, and compresses the result under a size cap.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/image/signature-for-forms`

Accepts multipart form data with an image file and a JSON `settings` field.

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| width | integer | No | `140` | Width of the signature box in pixels |
| height | integer | No | `60` | Height of the signature box in pixels |
| background | string | No | `"white"` | `white` keeps an opaque white background; `transparent` keeps only the ink and forces PNG output |
| format | string | No | `"png"` | `png` or `jpeg`. A transparent background always returns PNG |
| maxSizeKb | number | No | `10` | Largest file size the tool may return, in KB (1 KB = 1000 bytes), up to 10240 |
| threshold | integer | No | `180` | Cut point from 1 to 254. Pixels darker than this count as ink |

### What the Tool Does {#what-the-tool-does}

- Flattens transparency onto white, converts the image to grayscale, and thresholds it at `threshold`.
- Finds the ink box and trims the surrounding paper.
- Fits the trimmed ink inside the `width` x `height` box without stretching it, so the aspect ratio is kept. The rest of the box stays white or transparent.
- Compresses the result under `maxSizeKb` without shrinking the box.

## Example Request {#example-request}

A transparent PNG in a 140 x 60 box, under 10 KB:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/signature-for-forms \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@signature-scan.jpg" \
  -F 'settings={"width": 140, "height": 60, "background": "transparent", "maxSizeKb": 10}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/signature-scan_signature.png",
  "originalSize": 1840000,
  "processedSize": 6800,
  "width": 140,
  "height": 60,
  "background": "transparent",
  "format": "png",
  "formatChanged": false,
  "maxSizeKb": 10,
  "byteSize": 6800,
  "trimmedTo": { "width": 812, "height": 304 }
}
```

- `trimmedTo` reports the ink box before it was fitted into the output.
- `formatChanged` is `true` when a JPEG request was overridden to PNG by a transparent background.

## Notes {#notes}

- If no pixel is dark enough at `threshold`, the request fails with `NO_SIGNATURE_INK`. Raise the threshold or upload a darker scan.
- If the box cannot get under `maxSizeKb` without shrinking, the request fails with `TARGET_SIZE_UNREACHABLE`. Raise `maxSizeKb` or use a smaller box.
- A `jpeg` request with `background: "transparent"` returns PNG and sets `formatChanged` to `true`.
