---
description: "Real-ESRGAN से वीडियो को 2x या 4x बड़ा करता है, फ़्रेम दर फ़्रेम, और मूल ऑडियो रखता है।"
i18n_source_hash: 0ffb265e39f3
i18n_provenance: machine
i18n_output_hash: 03a6c61ca9ec
i18n_hash_version: 2
---

# वीडियो अपस्केलिंग {#upscale-video}

वीडियो को उसके आकार से 2x या 4x बड़ा करता है। हर फ़्रेम उसी Real-ESRGAN मॉडल से गुज़रता है जो इमेज टूल [अपस्केल](/hi/tools/image/upscale) में चलता है, और वीडियो अपनी मूल फ़्रेम दर पर दोबारा बनता है, मूल ऑडियो कॉपी होकर साथ आता है। इसे GPU चाहिए।

## Requirements {#requirements}

- Upscale & Enhance AI फ़ीचर, जो Settings > AI Features से इंस्टॉल होता है।
- AI sidecar के लिए उपलब्ध एक NVIDIA GPU। केवल CPU वाले सर्वर पर टूल शुरू होने से मना कर देता है (HTTP 400), क्योंकि हर क्लिप पर घंटों लगाने वाला जॉब शुरू करना ठीक नहीं। वेब पेज अपलोड से पहले यह बता देता है। इमेज अपस्केल टूल CPU पर अब भी चलता है।
- वीडियो अपस्केलिंग हमेशा सर्वर के अपने sidecar पर चलती है, [रिमोट AI वर्कर](/hi/guide/configuration) पर कभी नहीं।

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/video/upscale-video`

वीडियो फ़ाइल और JSON `settings` फ़ील्ड के साथ multipart फ़ॉर्म डेटा स्वीकार करता है।

## Parameters {#parameters}

| पैरामीटर | प्रकार | आवश्यक | डिफ़ॉल्ट | विवरण |
|-----------|------|----------|---------|-------------|
| scale | number | No | `2` | अपस्केल गुणक, `2` या `4` |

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

हर सीमा एक एनवायरनमेंट वेरिएबल है, और `0` उस सीमा को बंद कर देता है।

| वेरिएबल | डिफ़ॉल्ट | सीमा |
|----------|---------|--------|
| `VIDEO_UPSCALE_MAX_DURATION_S` | `30` | क्लिप की लंबाई, सेकंड में |
| `VIDEO_UPSCALE_MAX_FRAMES` | `900` | डीकोड होने के बाद कुल फ़्रेम |
| `VIDEO_UPSCALE_MAX_OUTPUT_PIXELS` | `8847360` | हर आउटपुट फ़्रेम की चौड़ाई गुणा ऊँचाई (लगभग 4K) |

सीमा से बड़ा क्लिप किसी जॉब के शुरू होने से पहले ही 400 लौटाता है। जॉब चलने तक फ़्रेम PNG फ़ाइलों के रूप में डिस्क पर रहते हैं, इसलिए इन्हें बढ़ाते समय स्क्रैच डायरेक्टरी की खाली डिस्क जगह का ध्यान रखें। `MAX_VIDEO_DURATION_S` और जॉब की समय-सीमा फिर भी ऊपर से लागू रहती हैं।

## Notes {#notes}

- आउटपुट स्रोत का कंटेनर और फ़्रेम दर रखता है। हर ऑडियो स्ट्रीम बिना दोबारा एन्कोड किए कॉपी होती है, इसलिए सिंक नहीं खिसकता। सबटाइटल और डेटा स्ट्रीम साथ नहीं आतीं।
- आउटपुट 8-बिट H.264 (या कंटेनर का मूल कोडेक) होता है। HDR और 10-बिट स्रोत 8-बिट SDR बनकर निकलते हैं।
- प्रगति हर फ़्रेम पर बताई जाती है। मॉडल हर क्लिप के लिए एक बार लोड होता है, और गर्म sidecar उसे अगले क्लिप के लिए लोड रखता है।
- जिस स्रोत की फ़्रेम दर पढ़ी न जा सके, वह 400 लौटाता है।
