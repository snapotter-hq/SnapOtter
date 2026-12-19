---
description: Generate a one-sentence alt text for an image with a local BLIP captioning model.
---

# AI Alt Text {#ai-alt-text}

Describe an image in one sentence you can paste into an `alt` attribute. The caption runs on your server through a local Salesforce BLIP model, so the image never leaves your network.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/image/alt-text`

Accepts multipart form data with one image and an optional `settings` JSON string.

## Parameters {#parameters}

| Setting | Values | Default | Effect |
|---------|--------|---------|--------|
| `length` | `short`, `medium`, `detailed` | `short` | Caps the caption at about 80, 140, or 220 characters. |
| `style` | `neutral`, `descriptive` | `neutral` | Neutral gives a plain description. Descriptive asks the model for a fuller scene. |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/alt-text \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"length":"short","style":"neutral"}'
```

## What you get back {#what-you-get-back}

The result is a plain-text `.txt` file holding the caption. The job result also carries `caption`, `length`, `style`, and `truncated` fields.

## Notes {#notes}

- Captions are model-generated. Review and edit the text before you publish it.
- Requires the `blip-image-captioning` feature bundle. Without it the route answers `409 FEATURE_NOT_INSTALLED`.
- The first request loads the model and can take longer than later ones.
- Animated images are described from their first frame.
