---
description: "किसी वीडियो से मेटाडेटा हटाएँ और जो मिला उसकी रिपोर्ट दें।"
i18n_source_hash: 9c0af022032a
i18n_provenance: machine
i18n_output_hash: 90e744eadf23
i18n_hash_version: 2
---

# वीडियो मेटाडेटा साफ़ करें {#clean-video-metadata}

किसी वीडियो से मेटाडेटा (निर्माण तिथि, GPS निर्देशांक, कैमरा मॉडल, सॉफ़्टवेयर टैग, आदि) हटाएँ और जो हटाया गया उसकी रिपोर्ट दें।

## API एंडपॉइंट {#api-endpoint}

`POST /api/v1/tools/video/video-metadata`

एक वीडियो फ़ाइल के साथ multipart form data स्वीकार करता है। इस टूल में कोई समायोज्य सेटिंग नहीं है।

## पैरामीटर {#parameters}

इस टूल में कोई पैरामीटर नहीं है। यह वीडियो कंटेनर से सभी मेटाडेटा हटा देता है।

## उदाहरण अनुरोध {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/video-metadata \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4"
```

## उदाहरण प्रतिक्रिया {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip_clean.mp4",
  "originalSize": 12500000,
  "processedSize": 12480000,
  "metadata": {
    "container": "mov,mp4,m4a,3gp,3g2,mj2",
    "durationS": 42.5,
    "bitrateKbps": 2350,
    "streams": [
      { "type": "video", "codec": "h264", "width": 1920, "height": 1080 },
      { "type": "audio", "codec": "aac", "sampleRate": 48000 }
    ],
    "removed": ["title", "comment", "location", "creation_time"]
  }
}
```

## नोट्स {#notes}

- `metadata.removed` हटाए गए कंटेनर टैग के नाम सूचीबद्ध करता है। मान नहीं लौटाए जाते। खाली ऐरे का मतलब है कि कुछ भी नहीं हटाया गया।
- हटाए गए मेटाडेटा में निर्माण टाइमस्टैम्प, GPS/स्थान डेटा, कैमरा/डिवाइस जानकारी, और सॉफ़्टवेयर टैग शामिल हैं।
- वीडियो और ऑडियो स्ट्रीम को फिर से एन्कोड किए बिना कॉपी किया जाता है, इसलिए कोई गुणवत्ता हानि नहीं होती।
- वीडियो सार्वजनिक रूप से साझा करने से पहले गोपनीयता के लिए उपयोगी।
