---
description: Fit a video to a social aspect ratio with solid-color bars, a blurred fill, or a crop.
---

# Aspect Pad {#aspect-pad}

Fit a video into a target aspect ratio. The tool can add solid-color bars, fill the extra space with a blurred copy of the video, or crop the frame to the target shape.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/video/aspect-pad`

Accepts multipart form data with a video file and a JSON `settings` field.

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| target | string | No | `"9:16"` | Target aspect ratio: `16:9`, `9:16`, `1:1`, `4:5`, `4:3`, `3:4`, or `custom` |
| ratioW | integer | No | `1` | Custom ratio width (1-100), used when `target` is `custom` |
| ratioH | integer | No | `1` | Custom ratio height (1-100), used when `target` is `custom` |
| fill | string | No | `"pad"` | How to reach the target ratio: `pad`, `blur`, or `crop` |
| color | string | No | `"#000000"` | Hex color for the bars when `fill` is `pad` (e.g. `"#000000"` for black) |
| blur | number | No | `20` | Gaussian blur sigma for the background when `fill` is `blur` (2-50) |

## Presets and Fill Modes {#presets-and-fill-modes}

Four presets cover the common social formats. The output keeps the source resolution, so the canvas grows (or crops) around the video rather than rendering at a fixed pixel size.

| Preset | Typical use |
|--------|-------------|
| `9:16` | Reels, TikTok, Shorts, Stories |
| `4:5` | Instagram feed posts |
| `1:1` | Square feed posts |
| `16:9` | YouTube and other landscape video |

For any other shape, set `target` to `custom` and pass `ratioW` and `ratioH` as integers from 1 to 100. For example, `ratioW: 21` and `ratioH: 9` gives a 21:9 ultrawide frame.

The `fill` setting decides what happens to the space between the video and the target ratio:

| Fill | Result |
|------|--------|
| `pad` | Keeps the frame at its native size and adds solid-color bars in `color` around it. |
| `blur` | Keeps the frame at its native size over a blurred, scaled copy of the video. `blur` sets the blur strength, from 2 to 50. |
| `crop` | Scales the video to cover the target shape and crops the overflow. The canvas is the largest target ratio that fits inside the source, so cropping never upscales the video. |

For example, to crop a landscape clip to an Instagram feed post:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/aspect-pad \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"target": "4:5", "fill": "crop"}'
```

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/aspect-pad \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"target": "1:1", "color": "#ffffff"}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip.mp4",
  "originalSize": 12500000,
  "processedSize": 13200000
}
```

## Notes {#notes}

- If the source already matches the target ratio, there are no bars to add and the output keeps the source dimensions.
- Use `9:16` for vertical/portrait social media formats (TikTok, Reels, Shorts) and `4:5` for Instagram feed posts, which show more vertical space than 1:1 without the height of a full Reel.
- The audio track is copied without re-encoding, and the output keeps the input container.
- For blurred padding instead of solid color, set `fill` to `blur`.
