---
description: Extract the pictures a PDF embeds at their native resolution.
---

# Extract Images from PDF {#extract-pdf-images}

Pull the image objects stored inside a PDF out as separate image files, at the resolution the publisher embedded them. This is different from [PDF to Image](/tools/pdf/pdf-to-image): that tool rasterizes whole pages at a DPI you choose, while this one returns the original pictures and leaves the page layout behind.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/pdf/extract-pdf-images`

Accepts multipart form data with a PDF file and an optional JSON `settings` field.

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| pages | string | No | `"all"` | Pages to read: `all`, or a list such as `1-3, 5, 8-10` |
| minSize | integer | No | `0` | Skip pictures narrower or shorter than this many pixels (0-16383). 0 keeps every size |
| format | string | No | `"original"` | `original` keeps the bytes stored in the PDF. `png` or `jpg` re-encodes every picture |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/extract-pdf-images \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@report.pdf" \
  -F 'settings={"minSize": 64}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/report_images.zip",
  "originalSize": 2400000,
  "processedSize": 810000,
  "count": 3,
  "pages": 4,
  "format": "original",
  "images": [
    { "page": 1, "name": "page-1-img-1.jpg", "width": 1600, "height": 1200, "size": 420000, "ext": "jpg" }
  ],
  "skippedSmall": 2,
  "skippedLarge": 0,
  "duplicates": 1
}
```

## Notes {#notes}

- One picture is often several image objects in the file, because a soft mask (transparency) is a second object. Masks are merged into the picture's alpha channel, so each visible picture comes out once.
- A picture placed on more than one page is extracted once. `duplicates` counts the repeats that were skipped.
- `original` keeps the publisher's bytes when they are usable on their own. CMYK streams, indexed colour, soft masks, and stream formats a viewer cannot open are decoded and written as PNG instead.
- The output is a ZIP when more than one image is extracted. A single image comes back as that image file.
- Each picture is capped at 100 megapixels, and a run stops at 1000 images or 512 MB of image data.
- This tool needs PyMuPDF in the server image. It ships in the official image, and the API answers `503 ENGINE_UNAVAILABLE` when a custom build leaves it out.
