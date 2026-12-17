---
description: Draw arrows, shapes, text callouts, highlights, and blur regions on an image.
---

# Annotate Image {#annotate}

Mark up an image with arrows, rectangles, circles, lines, text, freehand strokes, highlights, and blur regions. It opens straight onto a drawing canvas, with a red arrow as the default, so a screenshot can be marked up in a few seconds.

## Using the Canvas {#using-the-canvas}

Upload an image, pick a tool, and drag on the image to draw. The canvas reuses the image editor's drawing stage, so objects stay editable until you apply them.

| Tool | Shortcut | What it draws |
|------|----------|---------------|
| Arrow | `A` | An arrow from where you press to where you release |
| Rectangle | `R` | A rectangle |
| Circle | `O` or `E` | An ellipse. Hold Shift for a perfect circle |
| Line | `L` | A straight line. Hold Shift to snap it straight |
| Text | `T` | Click, then type |
| Draw | `D` | A freehand stroke |
| Highlight | `H` | A translucent marker stroke |
| Blur | `B` | A blurred region, for hiding sensitive details |
| Select | `V` | Selects, moves, and resizes placed objects |

Undo is `Ctrl+Z` (`Cmd+Z` on macOS) and redo is `Ctrl+Shift+Z` or `Ctrl+Y`. `Delete` or `Backspace` removes the selected objects. Shortcuts are ignored while you are typing in a text field.

### Panel controls {#panel-controls}

- **Color:** a row of swatches plus a custom color picker. The default is red (`#EF4444`).
- **Shape fill:** `Outline`, `Tint`, or `Solid`, for rectangles and circles.
- **Stroke width:** the line thickness. The default is 4 px.
- **Font size:** for the Text tool.
- **Blur size** and **Blur strength:** for the Blur tool.
- **Undo**, **Redo**, **Delete selected**, **Clear all**, and **Fit to view**.
- **Output format:** `Same as original`, PNG, JPEG, WebP, AVIF, or TIFF, with a **Quality** slider for the lossy formats.

**Apply Annotations** stays disabled until you have drawn at least one annotation.

### After you apply {#after-you-apply}

The server renders the annotations onto your original image at its full resolution, and the result opens in a before and after comparison. Click **Adjust settings** to return to the canvas with your objects still in place, then change them and apply again. Leaving the tool clears the canvas.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/image/annotate`

Accepts multipart form data with an image `file` and a JSON `settings` field. You can send one more `file` part: a transparent PNG that is composited over the image (see [Overlay mode](#overlay-mode)).

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| annotations | array | No | `[]` | Up to 200 annotation items, drawn in order (see below) |
| format | string | No | `"auto"` | `auto` keeps the input format. Otherwise `png`, `jpeg`, `jpg`, `webp`, `avif`, or `tiff` |
| quality | number | No | `95` | Output quality for lossy formats (1 to 100) |

### Annotation items {#annotation-items}

Coordinates and sizes are in pixels of the source image.

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| type | string | - | Required. `arrow`, `rect`, `ellipse`, `line`, `text`, or `blur` |
| x, y | number | `0` | Top-left corner (start point for `arrow` and `line`; text origin for `text`). 0 to 50000 |
| width, height | number | `100` | Size of the shape or blur region. 1 to 50000 |
| x2, y2 | number | - | End point for `arrow` and `line`. When omitted, the end is `x + width`, `y` |
| points | number[] | - | Flat list of coordinates. For `arrow` and `line`, the first four values (`x1, y1, x2, y2`) override the other position fields. Up to 2000 values |
| text | string | - | Text for a `text` item, up to 1000 characters |
| color | string | `"#EF4444"` | Stroke, arrow, or text color in hex format (`#RRGGBB`) |
| fill | string | - | Fill color for `rect` and `ellipse`. When omitted the shape is outline only. For arrows it colors the arrowhead only |
| strokeWidth | number | `4` | Line thickness (1 to 100) |
| fontSize | number | `28` | Text size in pixels (8 to 300) |
| opacity | number | `1` | From `0.05` to `1` |
| blurSigma | number | `12` | Blur strength for `blur` items (1 to 100) |

## Example Request {#example-request}

An arrow, a boxed region, and a caption:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/annotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@screenshot.png" \
  -F 'settings={"annotations": [
    {"type": "arrow", "x": 80, "y": 420, "x2": 300, "y2": 260, "color": "#EF4444", "strokeWidth": 6},
    {"type": "rect", "x": 280, "y": 200, "width": 240, "height": 90, "color": "#EF4444"},
    {"type": "text", "x": 280, "y": 160, "text": "Click here", "fontSize": 32, "color": "#EF4444"}
  ]}'
```

Blur a region, such as an email address:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/annotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@screenshot.png" \
  -F 'settings={"annotations": [{"type": "blur", "x": 120, "y": 64, "width": 320, "height": 36, "blurSigma": 16}], "format": "png"}'
```

### Overlay mode {#overlay-mode}

Send a second `file` part with a transparent PNG to composite your own drawing layer over the image. The overlay is stretched to the image size, so it should match the image's aspect ratio. This is how the web canvas submits its drawing. You can combine it with `annotations`.

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/annotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F "file=@markup-layer.png" \
  -F 'settings={"format": "jpeg", "quality": 90}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/screenshot.png",
  "originalSize": 812000,
  "processedSize": 845000
}
```

## Notes {#notes}

- Items are drawn in the order given, with blur regions applied to the original pixels first and the other items drawn on top. A blur never softens an arrow or text placed over it.
- Animated GIF, WebP, and APNG inputs keep every frame, and each frame gets the same annotations.
- Text uses the server's default sans-serif font and wraps at the right edge of the image. Text that would render too large is refused with a 400. Use a smaller font size or shorter text.
- Blur is destructive in the output file: the covered pixels cannot be recovered from the result.
- With `format` set to `auto`, the output matches the input format. HEIC, RAW, PSD, and SVG inputs are decoded before processing.
