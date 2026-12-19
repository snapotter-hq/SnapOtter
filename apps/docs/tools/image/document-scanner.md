---
description: Find the page edge in a photo, fix the perspective, and save the page as a flat scan.
---

# Scan Document {#document-scanner}

Turn a phone photo of a page into a flat scan. The tool finds the page edge, removes the perspective, and returns the page as an upright rectangle. You can also set the four page corners yourself.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/image/document-scanner`

Accepts multipart form data with an image file and a JSON `settings` field.

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| corners | array | No | - | Four page corners. Each corner is an object `{ "x": number, "y": number }` with values from 0 to 100, as percentages of the frame. When you do not set `corners`, the tool finds the page edge |
| mode | string | No | `"color"` | Output colors: `color`, `grayscale`, or `black-white` |
| maxDimension | integer | No | `2400` | Longest side of the scan, in pixels (400-6000). A smaller page keeps its size |

### Modes {#modes}

| Mode | Result |
|------|--------|
| `color` | Keeps the colors of the photo |
| `grayscale` | Changes the page to shades of gray |
| `black-white` | Changes each pixel to black or white. The tool calculates the cut point from the page, so text stays clear on a gray or yellow background |

## Example Request {#example-request}

Find the page edge automatically:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/document-scanner \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@receipt.jpg" \
  -F 'settings={"mode": "black-white"}'
```

Set the page corners yourself, as percentages of the frame:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/document-scanner \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.jpg" \
  -F 'settings={"corners": [{"x": 12, "y": 8}, {"x": 88, "y": 10}, {"x": 92, "y": 94}, {"x": 6, "y": 90}], "mode": "grayscale", "maxDimension": 3000}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/receipt.jpg",
  "originalSize": 3150000,
  "processedSize": 410000,
  "width": 1700,
  "height": 2400,
  "detected": true,
  "corners": [
    { "x": 0.12, "y": 0.08 },
    { "x": 0.88, "y": 0.1 },
    { "x": 0.92, "y": 0.94 },
    { "x": 0.06, "y": 0.9 }
  ]
}
```

- `width` and `height` are the dimensions of the scan, in pixels.
- `detected` is `true` when the tool found the page edge. It is `false` when the tool did not find a page edge, and also when you set `corners`.
- `corners` are the corners that the tool used, in the order top-left, top-right, bottom-right, bottom-left. The values are fractions of the frame from 0 to 1, not percentages. To use them again as the `corners` setting, multiply each value by 100.

## Notes {#notes}

- Automatic detection works best when the page is in front of a plain background that has a different brightness, for example a white page on a dark table.
- When the tool does not find a page edge, it uses the full frame. The request does not fail, and `detected` is `false`. To get a better result, set `corners` yourself.
- You can give the four corners in any order. The tool puts them in the order top-left, top-right, bottom-right, bottom-left.
- The four corners must be different points and must make a convex shape. Each side must be at least 2% of the frame, and the shape must cover at least 2% of the frame. If not, the request fails with a `400` error.
- The output size comes from the page edges in the photo. The tool makes the scan smaller until its longest side is not more than `maxDimension`. The tool does not make a scan larger.
- If the scan has more pixels than [`MAX_RESIZE_OUTPUT_PIXELS`](/guide/configuration#env-max-resize-output-pixels), the request fails with a `400` error.
- EXIF orientation is applied before detection, so corner values refer to the upright photo.
- Transparent areas become white. The output format is the same as the input format.
