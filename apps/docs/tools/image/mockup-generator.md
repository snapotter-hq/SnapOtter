---
description: Place a design onto a phone, laptop, poster, mug, or t-shirt template with a perspective warp, or onto your own template image.
---

# Mockup Generator {#mockup-generator}

Place a design onto a product template. The design is warped onto the template's screen or print area with a perspective transform, then composited with an optional shadow and background. Built-in templates cover phones, tablets, laptops, a monitor, posters, a mug, and a t-shirt. Custom mode takes your own template image and the four corners of the print area.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/image/mockup-generator`

Accepts multipart form data with one image file (the design) and a JSON `settings` field. In custom mode, send two image files: the design first, then your template image.

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| template | string | No | `"iphone"` | Built-in template id, or `"custom"` |
| customCorners | array | No | 10% inset rectangle | Four `{x, y}` points, each 0-1, as fractions of the template image, clockwise from the top-left. Custom mode only |
| fit | string | No | `"cover"` | How the design fills the print area: `cover`, `contain`, or `stretch` |
| backgroundType | string | No | `"transparent"` | `transparent`, `solid`, `linear-gradient`, or `radial-gradient` |
| backgroundColor | string | No | `"#f3f4f6"` | Hex color for the solid background |
| gradientStops | array | No | purple gradient | Two or more `{color, position}` stops (position 0-100) |
| gradientAngle | number | No | `135` | Linear gradient angle (0-360) |
| padding | integer | No | `0` | Space around the mockup in pixels (0-256) |
| shadowPreset | string | No | `"none"` | `none`, `subtle`, `medium`, or `dramatic` |
| outputFormat | string | No | `"png"` | `png`, `jpeg`, or `webp` |

Built-in template ids: `iphone`, `iphone-dark`, `ipad`, `ipad-dark`, `macbook`, `macbook-dark`, `phone-tilted`, `monitor`, `poster-frame`, `poster-angled`, `mug`, `tshirt`.

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/mockup-generator \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@design.png" \
  -F 'settings={"template": "phone-tilted", "backgroundType": "solid", "padding": 48, "shadowPreset": "medium"}'
```

Custom template:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/mockup-generator \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@design.png" \
  -F "file=@my-template.jpg" \
  -F 'settings={"template": "custom", "customCorners": [{"x":0.2,"y":0.25},{"x":0.78,"y":0.22},{"x":0.8,"y":0.7},{"x":0.19,"y":0.72}]}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/design-mockup.png",
  "originalSize": 48000,
  "processedSize": 210000,
  "template": "phone-tilted",
  "width": 1600,
  "height": 1600,
  "designCorners": [
    { "x": 470, "y": 300 },
    { "x": 970, "y": 240 },
    { "x": 1030, "y": 1200 },
    { "x": 420, "y": 1270 }
  ]
}
```

## Notes {#notes}

- `designCorners` gives the output pixel position of the design's four corners (top-left, top-right, bottom-right, bottom-left), after padding and shadow are applied.
- The four custom corners must form a convex shape in that order. A bow-tie or concave shape is rejected with a 400.
- The mug and t-shirt templates use a flat print area with light shading. The design does not wrap around the mug's curve.
- With `contain`, any uncovered part of a device screen stays black and any uncovered part of a print area shows the product.
- Output size follows the template (or your template image) plus padding and shadow, and is held to the same output limits as Resize.
