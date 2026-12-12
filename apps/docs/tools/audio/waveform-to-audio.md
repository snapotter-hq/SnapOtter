---
description: Rebuild an audio envelope from a waveform image.
---

# Waveform to Audio {#waveform-to-audio}

Turn a waveform picture back into sound. The result follows the picture's amplitude envelope, not the original recording. A waveform image keeps loudness over time and drops the original phase and frequency content, so this tool writes a new tone or noise shaped by that envelope.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/audio/waveform-to-audio`

Accepts multipart form data with an image file and a JSON `settings` field.

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| duration | number | No | `5` | Output length in seconds (0.5 to 120) |
| carrier | string | No | `"tone"` | `"tone"` or `"noise"`; the signal the envelope shapes |
| frequency | number | No | `220` | Tone pitch in Hz (40 to 12000); ignored for noise |
| gainDb | number | No | `0` | Gain in dB (-30 to 24) |
| channelMode | string | No | `"mono"` | `"mono"` reads one waveform; `"stereo"` reads two stacked waveforms, top left and bottom right |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/waveform-to-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@waveform.png" \
  -F 'settings={"duration": 8, "carrier": "tone", "frequency": 180, "gainDb": -3}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/waveform_waveform.wav",
  "originalSize": 180000,
  "processedSize": 705644
}
```

## Notes {#notes}

- The tool estimates the waveform's baseline as the row with the most ink, samples one amplitude per image column, and spreads those columns across the output duration.
- A plain background works best; the background color is sampled from the image corners. A picture with no readable waveform returns a 400 instead of a silent file.
- The output is always 16-bit PCM WAV at 44.1 kHz. Mono is one channel; stereo expects two stacked waveforms.
- This is sonification of the picture, not a restoration. Use the original audio file when you need the original sound.
