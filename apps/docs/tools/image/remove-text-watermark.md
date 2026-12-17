---
description: Erase text watermarks from images automatically, from fixed regions saved as a preset or by detecting the text with OCR, then fill the gap with LaMa inpainting.
---

# Remove Text Watermark {#remove-text-watermark}

Builds the erase mask for you and fills it in with the same LaMa inpainting that Object Eraser uses. There is nothing to paint by hand, so it runs over a whole batch and through the API.

Two ways to say where the watermark is, and they combine:

- **Fixed regions.** A rectangle given as fractions of the image, such as the bottom-right corner. The same region scales to every photo size, so one saved preset covers a supplier whose watermark always sits in the same place.
- **Detection.** OCR finds the text and only that text is erased. With regions set, detection stays inside them, which keeps it away from product labels elsewhere in the frame.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/image/remove-text-watermark`

**Processing:** Asynchronous (returns 202, poll `/api/v1/jobs/{jobId}/progress` for status via SSE)

**Model bundle:** `object-eraser-colorize` (1-2 GB), required. The `balanced` and `best` detectors also need the `ocr` pack. The `fast` detector uses the Tesseract that ships in the image.

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| file | file | Yes | - | Image file (multipart) |
| regions | array | No | `[]` | Up to 8 rectangles `{x, y, width, height}`, each a fraction from 0 to 1 of the image, measured from the top left. Needed unless `detect` is on |
| detect | boolean | No | `false` | `false` erases the regions as drawn. `true` finds text with OCR and erases only that, inside the regions when any are given |
| sensitivity | integer | No | `50` | 0-100. Higher also erases text the detector is less sure about. Applies to the `fast` detector, which reports a confidence per word |
| padding | integer | No | `20` | 0-100. Percent of each text box's height added on every side before erasing, so soft edges and anti-aliasing are covered |
| detector | string | No | `"fast"` | `fast`, `balanced`, or `best` |
| language | string | No | `"en"` | `auto`, `en`, `de`, `fr`, `es`, `zh`, `ja`, `ko`, or `ar`. `fast` supports `en`, `de`, `fr`, `es`, `zh`, and `ja` |
| outputFormat | string | No | `"png"` | `png`, `jpeg`, `webp`, or `avif` |
| quality | integer | No | `95` | Output quality for `jpeg`, `webp`, and `avif` (1-100). PNG is always lossless |

## Example Request {#example-request}

A fixed watermark in the bottom-right corner of every photo:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/remove-text-watermark \
  -F "file=@product.jpg" \
  -F 'settings={"regions":[{"x":0.6,"y":0.85,"width":0.4,"height":0.15}],"outputFormat":"jpeg"}'
```

Detection limited to the bottom strip:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/remove-text-watermark \
  -F "file=@product.jpg" \
  -F 'settings={"detect":true,"sensitivity":70,"regions":[{"x":0,"y":0.8,"width":1,"height":0.2}]}'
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
    "downloadUrl": "/api/v1/download/{jobId}/product_erased.jpg",
    "originalSize": 1800000,
    "processedSize": 640000
  }
}
```

## Presets and batches {#presets-and-batches}

On the tool page, **Presets** saves the regions and every other setting under a name. Because regions are fractions of the image, a preset made on one photo fits any other size. Add several files to run them as a batch, or call the endpoint once per file from a workflow such as n8n.

## Notes {#notes}

- Requires the **object-eraser-colorize** feature bundle. Returns `409` with code `FEATURE_NOT_INSTALLED` if it is not installed. `balanced` and `best` return `503` when the OCR pack is missing.
- When detection finds no text, the image comes back unchanged with a `warning` in the result.
- A detected box counts as inside a region when at least half its area is. A word that straddles the region edge is kept when most of it falls inside.
- Detection reads the whole image once and filters by region afterwards. Very faint or heavily stylized watermarks can be missed by OCR, so lower the sensitivity threshold (raise `sensitivity`) or use fixed regions for those.
- Animated GIF, WebP, and APNG files and multi-page TIFFs are refused with a `400` and the code `MULTI_FRAME_UNSUPPORTED`. Split the file into separate images first.
- Uses fast LaMa inpainting. The High-Quality diffusion mode in Object Eraser is not offered here.
