---
description: Convert audio between MP3, WAV, OGG, FLAC, and M4A formats, or to a target file size.
---

# Convert Audio {#convert-audio}

Convert audio files between common formats including MP3, WAV, OGG, FLAC, and M4A, with configurable output bitrate and sample rate, or compress to a target file size so the result fits an upload limit.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/audio/convert-audio`

Accepts multipart form data with an audio file and a JSON `settings` field.

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| format | string | No | `"mp3"` | Output format: `mp3`, `wav`, `ogg`, `flac`, `m4a` |
| mode | string | No | `"bitrate"` | Conversion mode: `bitrate` or `targetSize` |
| bitrateKbps | integer | No | `192` | Output bitrate in kbps (32 to 320). Used when mode is `bitrate` |
| targetSizeKb | number | No | - | Target file size in KB (1 KB = 1000 bytes). Required when mode is `targetSize`. Only `mp3` and `m4a` can honour it |
| sampleRate | integer | No | source rate | Output sample rate in Hz: `8000`, `16000`, `22050`, `32000`, `44100`, `48000`, or `96000`. 96000 is available for formats other than mp3; mp3 tops out at 48000. Omit to keep the source rate |

## Example Request {#example-request}

Convert to MP3 at 192 kbps:

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/convert-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.mp3" \
  -F 'settings={"format": "mp3", "bitrateKbps": 192, "sampleRate": 44100}'
```

Compress to a 5 MB target:

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/convert-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.wav" \
  -F 'settings={"format": "mp3", "mode": "targetSize", "targetSizeKb": 5000}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/audio.mp3",
  "originalSize": 4500000,
  "processedSize": 2800000
}
```

## Notes {#notes}

- Supported input formats include MP3, WAV, OGG, FLAC, AAC, M4A, WMA, AIFF, and OPUS.
- Bitrate only applies to lossy formats (MP3, OGG, M4A). Lossless formats like WAV and FLAC ignore this setting.
- In `targetSize` mode, the tool computes a constant bitrate from the target and the audio's probed duration, so the output stays at or under the target. The job result adds `targetKb`, `targetMet: true`, and the chosen `bitrateKbps`.
- Target mode needs `mp3` or `m4a` output: those are the constant-bitrate encoders whose size follows the bitrate. `wav`, `flac`, and `ogg` are refused with `AUDIO_TARGET_FORMAT_UNSUPPORTED`.
- Target mode never goes below 32 kbps. A target too small for the clip at that floor is refused with `AUDIO_TARGET_UNREACHABLE`, and the message states the smallest size the audio can reach. If the length cannot be probed, the request fails with `AUDIO_DURATION_UNKNOWN`.
- In MP3 target mode the derived bitrate is lowered to the format's ceiling for low output sample rates (64 kbps at 8000 Hz, 160 kbps at 16000 or 22050 Hz). The file then only comes out smaller.
- MP3 output supports sample rates up to 48000 Hz. The 96000 Hz option applies to WAV, OGG, FLAC, and M4A only.
- In `bitrate` mode, MP3 bitrate is capped by the sample rate: at most 64 kbps at 8000 Hz and 160 kbps at 16000 or 22050 Hz. Requests above the cap are rejected instead of being silently lowered.
- The output filename keeps the original name with the new extension.
