---
description: "गुणवत्ता नियंत्रण के साथ, या लक्ष्य फ़ाइल आकार तक वीडियो फ़ाइल आकार सिकोड़ें।"
i18n_source_hash: 6716a522c29c
i18n_provenance: human
i18n_output_hash: cff646f7e46a
i18n_hash_version: 2
---

# Compress Video {#compress-video}

वीडियो फ़ाइलों का आकार कॉन्फ़िगर करने योग्य संपीड़न सामर्थ्य और वैकल्पिक रिज़ॉल्यूशन डाउनस्केलिंग के साथ घटाएँ, या लक्ष्य फ़ाइल आकार तक कंप्रेस करें ताकि परिणाम अपलोड सीमा में आ जाए।

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/video/compress-video`

एक वीडियो फ़ाइल और एक JSON `settings` फ़ील्ड के साथ multipart form data स्वीकार करता है। यह एक async endpoint है - यह तुरंत `202 Accepted` लौटाता है और प्रगति `GET /api/v1/jobs/{jobId}/progress` पर SSE के माध्यम से स्ट्रीम की जाती है।

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| mode | string | No | `"quality"` | संपीड़न मोड: `quality` या `targetSize` |
| quality | string | No | `"balanced"` | संपीड़न सामर्थ्य: `light`, `balanced`, `strong`। mode `quality` होने पर उपयोग होता है |
| resolution | string | No | `"original"` | आउटपुट रिज़ॉल्यूशन: `original`, `1080p`, `720p`, `480p` |
| targetSizeKb | number | No | - | KB में लक्ष्य फ़ाइल आकार (1 KB = 1000 बाइट)। mode `targetSize` होने पर आवश्यक |

## Example Request {#example-request}

गुणवत्ता स्तर और रिज़ॉल्यूशन के साथ कंप्रेस करें:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/compress-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"quality": "strong", "resolution": "720p"}'
```

10 MB लक्ष्य तक कंप्रेस करें:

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

- `light` प्रीसेट लगभग मूल गुणवत्ता को बनाए रखता है। `strong` प्रीसेट दृश्य निष्ठा की कीमत पर फ़ाइल आकार को आक्रामक रूप से घटाता है।
- रिज़ॉल्यूशन डाउनस्केल करना (जैसे 4K से 720p तक) महत्वपूर्ण आकार कमी के लिए संपीड़न के साथ मिलकर काम करता है।
- जॉब पूरा होने तक `GET /api/v1/jobs/{jobId}/progress` पर SSE के माध्यम से प्रगति अपडेट उपलब्ध रहते हैं।
- `targetSize` mode में टूल लक्ष्य और वीडियो की पहचानी गई अवधि से वीडियो बिटरेट निकालता है, audio ट्रैक का हिस्सा घटाता है, और H.264 MP4 एन्कोड करता है। यह परिणाम मापता है और यदि फ़ाइल अब भी अधिक हो तो कम बिटरेट पर एक बार पुनः प्रयास करता है; तब जॉब परिणाम में `targetKb` और `targetMet: true` जुड़ते हैं।
- लक्ष्य mode हमेशा H.264 MP4 लिखता है। `quality` अनदेखा होता है और `resolution` लागू रहता है।
- वेब इंटरफ़ेस Discord (10 MB), WhatsApp (16 MB), और ईमेल (25 MB) प्रीसेट देता है, जो क्रमशः 10000, 16000, और 25000 का `targetSizeKb` भेजते हैं।
- देखने योग्य चित्र के लिए बहुत छोटा लक्ष्य स्लाइडशो लौटाने के बजाय `TARGET_SIZE_EXCEEDED` के साथ अस्वीकार होता है। जिस वीडियो की अवधि नहीं पढ़ी जा सकती, वह `MEDIA_UNDECODABLE` के साथ विफल होता है।
