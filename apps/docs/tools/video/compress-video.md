---
description: Shrink video file size with quality control or to a target file size.
---

# Compress Video {#compress-video}

Shrink video file size using configurable compression strength and optional resolution downscaling, or compress to a target file size so the result fits an upload limit.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/video/compress-video`

Accepts multipart form data with a video file and a JSON `settings` field. This is an async endpoint - it returns `202 Accepted` immediately and progress is streamed via SSE at `GET /api/v1/jobs/{jobId}/progress`.

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| mode | string | No | `"quality"` | Compression mode: `quality` or `targetSize` |
| quality | string | No | `"balanced"` | Compression strength: `light`, `balanced`, `strong`. Used when mode is `quality` |
| resolution | string | No | `"original"` | Output resolution: `original`, `1080p`, `720p`, `480p` |
| targetSizeKb | number | No | - | Target file size in KB (1 KB = 1000 bytes). Required when mode is `targetSize` |

## Example Request {#example-request}

Compress with a quality level and resolution:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/compress-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"quality": "strong", "resolution": "720p"}'
```

Compress to a 10 MB target:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/compress-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"mode": "targetSize", "targetSizeKb": 10000}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

## Notes {#notes}

- The `light` preset preserves near-original quality. The `strong` preset reduces file size aggressively at the cost of visual fidelity.
- Downscaling resolution (e.g. from 4K to 720p) compounds with compression for significant size reduction.
- In `targetSize` mode, the tool derives a video bitrate from the target and the video's probed duration, subtracts the audio track's share, and encodes H.264 MP4. It measures the result and retries once at a lower bitrate if the file is still over; the job result then adds `targetKb` and `targetMet: true`.
- Target mode always writes H.264 MP4. `quality` is ignored and `resolution` still applies.
- The web interface offers Discord (10 MB), WhatsApp (16 MB), and Email (25 MB) presets, which send `targetSizeKb` of 10000, 16000, and 25000.
- A target too small to fund a watchable picture is refused with `TARGET_SIZE_EXCEEDED` instead of returning a slideshow. A video whose duration cannot be probed fails with `MEDIA_UNDECODABLE`.
- Progress updates are available via SSE at `GET /api/v1/jobs/{jobId}/progress` until the job completes.
