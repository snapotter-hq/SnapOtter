---
description: Reduce image file size by quality level or to a target file size.
---

# Compress Image {#compress}

Reduce image file size by specifying a quality level or a target file size in kilobytes. The tool uses iterative binary search to hit size targets accurately.

Target sizes count 1 KB as 1000 bytes, the way upload forms do, so a 20 KB target never returns more than 20,000 bytes. For formats with a quality setting, the tool lowers quality first and then scales the image down step by step, reporting the final width and height in `resizedTo`. Animated PNG (APNG) has no quality setting, so target-size mode first keeps fewer frames (folding dropped delays into the kept ones so total duration stays unchanged) and only then scales the frames down; GIF also has no quality setting and scales down directly. If even the smallest step can't reach the target, the request fails with a message saying so.

Minimum-size mode works the other way. Some upload forms reject a file that is too small. Set `mode` to `minSize` and `minSizeKb` to the floor: the tool keeps a file that already clears it, raises quality next, then upscales within the dimension limits, and finally pads a JPEG with a comment segment. The response reports `minSizeAlreadyAbove` when the input was already large enough, `minSizeUpscaledTo` when it upscaled, and `minSizePadded` when it padded.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/image/compress`

Accepts multipart form data with an image file and a JSON `settings` field.

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| mode | string | No | `"quality"` | Compression mode: `quality`, `targetSize`, or `minSize` |
| quality | number | No | `80` | Quality level (1-100). Used when mode is `quality`. |
| targetSizeKb | number | No | - | Target file size in KB (1 KB = 1000 bytes). Used when mode is `targetSize`. |
| minSizeKb | number | No | - | Floor file size in KB (1 KB = 1000 bytes). Required when mode is `minSize`. |

## Example Request {#example-request}

Compress to quality 60:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/compress \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"mode": "quality", "quality": 60}'
```

Compress to target size of 200 KB:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/compress \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"mode": "targetSize", "targetSizeKb": 200}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 204800
}
```

## Notes {#notes}

- In `quality` mode, lower values produce smaller files with more compression artifacts. A value of 80 is a good default for web use.
- In `targetSize` mode, the engine performs iterative compression to get as close to the target as possible without exceeding it. For animated PNG (APNG), which has no quality setting, it first reduces the frame count with total duration unchanged (folding dropped delays into the kept frames) and only then scales the frames down; `resizedTo` is reported only when dimensions are scaled down.
- In `minSize` mode, the tool raises the file to at least `minSizeKb`. A file already at or above the floor is returned unchanged. If no setting can reach the floor, the request fails with `MIN_SIZE_UNREACHABLE`.
- Output format matches the input format. The compression applies to the format's native encoding (e.g. JPEG quality for JPEG files, WebP quality for WebP files).
- If the default quality (80) is acceptable, you can omit the `quality` parameter entirely.
