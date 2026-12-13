---
description: Raise the frame rate of a video by generating new in-between frames.
---

# Interpolate Video {#interpolate-video}

Raise a video's frame rate by generating new in-between frames with motion estimation. A 30 fps clip can become 60 fps with real intermediate frames instead of duplicated pairs. This is CPU-heavy and much slower than [Change FPS](/tools/video/change-fps).

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/video/interpolate-video`

Accepts multipart form data with a video file and a JSON `settings` field.

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| mode | string | No | `fps` | `fps` sets an absolute target rate. `multiplier` multiplies the source rate |
| fps | number | No | `60` | Target frame rate (1-240), used when `mode` is `fps` |
| multiplier | number | No | `2` | Source-rate multiplier, either `2` or `4`, used when `mode` is `multiplier` |
| quality | string | No | `standard` | `standard` or `high`. `high` widens the motion search and costs considerably more CPU |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/interpolate-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"mode": "multiplier", "multiplier": 2}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip_interpolated.mp4",
  "originalSize": 12500000,
  "processedSize": 18400000
}
```

## Notes {#notes}

- Output keeps the container and audio of the source. The audio stream is copied, so its duration and sync do not change.
- Motion estimation struggles around occlusion and fast cuts, which can smear edges. `high` quality searches harder but does not remove that.
- A multiplier needs a readable source frame rate. A file with a missing or `0/0` frame rate answers 400 and asks for a target rate instead.
- This tool runs as a long job. A ten-minute 1080p clip at a 2x target can take many minutes.
