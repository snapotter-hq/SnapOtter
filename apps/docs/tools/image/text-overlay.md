---
description: Add styled text overlays with drop shadows and background boxes.
---

# Text Overlay {#text-overlay}

Add styled text to images with optional drop shadow and semi-transparent background box. Suitable for titles, captions, or annotations on photos.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/image/text-overlay`

Accepts multipart form data with an image file and a JSON `settings` field.

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| text | string | Yes | - | Text to overlay. There is no fixed length limit; the settings payload size is the bound |
| fontSize | number | No | `48` | Font size in pixels (8 to 200) |
| color | string | No | `"#FFFFFF"` | Text color in hex format (`#RRGGBB`) |
| position | string | No | `"bottom"` | Placement: `top`, `center`, `bottom`, or `custom` to place the text at `x` and `y` |
| x | number | No | `50` | Horizontal centre of the text block as a percentage of the image width (0 to 100). Used only when `position` is `custom` |
| y | number | No | `50` | Vertical centre of the text block as a percentage of the image height (0 to 100). Used only when `position` is `custom` |
| wrap | boolean | No | `true` | Wrap long text onto several lines |
| maxWidth | number | No | `90` | Widest a wrapped line may get, as a percentage of the image width (10 to 100) |
| backgroundBox | boolean | No | `false` | Show a semi-transparent background rectangle behind the text |
| backgroundColor | string | No | `"#000000"` | Background box color in hex format (`#RRGGBB`) |
| shadow | boolean | No | `true` | Apply a drop shadow behind the text |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "Hello World", "fontSize": 64, "color": "#FFFFFF", "position": "bottom", "shadow": true}'
```

Placed at a custom position, wrapped to half the image width:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "A longer caption that wraps", "fontSize": 40, "position": "custom", "x": 30, "y": 20, "maxWidth": 50}'
```

With a background box:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "Caption", "fontSize": 36, "position": "bottom", "backgroundBox": true, "backgroundColor": "#000000"}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 2470000
}
```

## Notes {#notes}

- With `top`, `center` or `bottom`, the text is centred horizontally. `top` and `bottom` keep a margin equal to the font size from the edge.
- With `custom`, the block is centred on `x` and `y` and kept inside the image when it fits.
- Wrapped lines are centred. A single word wider than `maxWidth` breaks between characters.
- The drop shadow uses a 2px offset with a 3px blur at 70% black opacity.
- The background box spans the full image width at 70% opacity and covers the text block plus padding of 0.4 times the font size above and below.
- Text is rendered with the server's default sans-serif font.
- Animated GIF and WebP inputs get the text on every frame.
- Text that would render larger than 32767 pixels on a side is refused with a 400. Use a smaller font size or shorter text.
- Output format matches the input format. HEIC, RAW, PSD, and SVG inputs are automatically decoded before processing.
