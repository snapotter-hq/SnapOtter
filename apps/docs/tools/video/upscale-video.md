---
description: Enlarge a video 2x or 4x with Real-ESRGAN, frame by frame, keeping the original audio.
---

# Upscale Video {#upscale-video}

Enlarge a video to 2x or 4x its size. Each frame goes through the same Real-ESRGAN model as the [Upscale](/tools/image/upscale) image tool, and the video is rebuilt at its original frame rate with the original audio copied across. It needs a GPU.

## Requirements {#requirements}

- The Upscale & Enhance AI feature, installed from Settings > AI Features.
- An NVIDIA GPU available to the AI sidecar. On a CPU-only server the tool refuses to start (HTTP 400) rather than begin a job that would take hours per clip. The web page says so before you upload. The image Upscale tool still works on a CPU.
- Video upscaling always runs on the server's own sidecar, never on a [remote AI worker](/guide/configuration).

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/video/upscale-video`

Accepts multipart form data with a video file and a JSON `settings` field.

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| scale | number | No | `2` | Upscale factor, either `2` or `4` |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/upscale-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"scale": 2}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip_upscaled.mp4",
  "originalSize": 12500000,
  "processedSize": 48200000
}
```

## Limits {#limits}

Every limit is an environment variable, and `0` turns that limit off.

| Variable | Default | Limits |
|----------|---------|--------|
| `VIDEO_UPSCALE_MAX_DURATION_S` | `30` | Clip length in seconds |
| `VIDEO_UPSCALE_MAX_FRAMES` | `900` | Total frames after decoding |
| `VIDEO_UPSCALE_MAX_OUTPUT_PIXELS` | `8847360` | Width times height of each output frame (about 4K) |

A clip over a limit answers 400 before any job starts. The frames sit on disk as PNG files while the job runs, so raise these with the free disk space of the scratch directory in mind. `MAX_VIDEO_DURATION_S` and the job timeout still apply on top.

## Notes {#notes}

- Output keeps the container and frame rate of the source. Every audio stream is copied without re-encoding, so sync does not move. Subtitle and data streams are not carried over.
- Output is 8-bit H.264 (or the container's native codec). HDR and 10-bit sources come out as 8-bit SDR.
- Progress is reported per frame. The model loads once per clip, and a warm sidecar keeps it loaded for the next one.
- A source with no readable frame rate answers 400.
