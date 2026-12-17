---
description: Split a song into vocals, drums, bass, and other stems with Demucs, as separate files in a ZIP.
---

# Stem Separation {#stem-separation}

Split a song into stems you can remix, sample, or sing over. Two-stem mode gives you the vocals and everything else (an acapella and an instrumental). Four-stem mode gives you drums, bass, other, and vocals. The separation runs on your server with Demucs, so the track never leaves your network.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/audio/stem-separation`

Accepts multipart form data with one audio file and an optional `settings` JSON string.

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| mode | string | No | `"two-stem"` | `two-stem` returns `vocals` and `accompaniment`. `four-stem` returns `drums`, `bass`, `other`, and `vocals`. |
| model | string | No | `"htdemucs"` | `htdemucs` is the standard model. `htdemucs_ft` runs four fine-tuned models, takes about four times as long, and separates a little more cleanly. |
| outputFormat | string | No | `"mp3"` | Format of every stem: `mp3` (320 kbps), `wav` (16-bit), or `flac` (16-bit). |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/stem-separation \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@song.mp3" \
  -F 'settings={"mode": "four-stem", "outputFormat": "wav"}'
```

## Example Response {#example-response}

This is an async tool. The API returns `202 Accepted` immediately:

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

Track progress via SSE at `GET /api/v1/jobs/{jobId}/progress`. When the job completes, the SSE stream delivers the final result with a `downloadUrl`. The download is a ZIP named `<file>_stems.zip` holding one file per stem, such as `song_vocals.wav` and `song_drums.wav`. The job result lists the stem names in `resultPayload.stems`.

## Notes {#notes}

- Requires the **stem-separation** feature bundle to be installed. Returns `409` with code `FEATURE_NOT_INSTALLED`, the missing `feature`, `featureName`, and `estimatedSize` if the bundle is not available. The bundle is about 2-3 GB and includes both model weights, so nothing is downloaded at request time.
- Separation is slow on a CPU: expect several times the length of the song, and about four times that with `htdemucs_ft`. An NVIDIA GPU speeds it up a lot.
- Any input the server can decode works. The separation itself runs at 44.1 kHz stereo, so a mono source gives two identical channels per stem. Each stem is then resampled back to the source's sample rate (MP3 stems top out at 48 kHz).
- Tracks longer than `STEM_MAX_DURATION_S` (20 minutes by default) get a `400`, because the model holds the whole track in memory several times over. Raise it, or set it to 0 for no limit, only if the container has the memory.
- A stem can carry faint traces of other instruments. That is how the model works, not a bug in the file.
- Stem separation always runs on the local AI sidecar and is not offloaded to a remote AI worker.
