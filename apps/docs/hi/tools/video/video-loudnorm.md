---
description: "वीडियो ऑडियो वॉल्यूम को -16 LUFS स्ट्रीमिंग लक्ष्य पर सामान्यीकृत करें।"
i18n_source_hash: 29e0d52b3f79
i18n_provenance: human
i18n_output_hash: eca43bafba90
---

# वीडियो ऑडियो नॉर्मलाइज़ {#normalize-audio}

वीडियो ऑडियो वॉल्यूम को -16 LUFS पर सामान्यीकृत करें, जो स्ट्रीमिंग और पॉडकास्ट के लिए लक्ष्य है, EBU R128 लाउडनेस माप के साथ।

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/video/video-loudnorm`

एक वीडियो फ़ाइल के साथ multipart form data स्वीकार करता है। इस टूल में कोई समायोज्य सेटिंग नहीं है।

## Parameters {#parameters}

इस टूल में कोई पैरामीटर नहीं है। यह ऑडियो ट्रैक पर -16 LUFS पर EBU R128 लाउडनेस सामान्यीकरण लागू करता है।

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/video-loudnorm \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4"
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip.mp4",
  "originalSize": 12500000,
  "processedSize": 12500000
}
```

## Notes {#notes}

- FFmpeg के `loudnorm` फ़िल्टर का उपयोग करता है, जो -16 LUFS एकीकृत लाउडनेस को -1.5 dBTP true peak और 11 LU लाउडनेस रेंज के साथ लक्षित करता है। EBU R128 लाउडनेस माप है, और -16 LUFS स्ट्रीमिंग और पॉडकास्ट के लिए लक्ष्य है।
- स्रोत ऑडियो sample rate आउटपुट में सुरक्षित रहती है।
- यदि वीडियो में कोई ऑडियो ट्रैक नहीं है, तो अनुरोध 400 त्रुटि लौटाता है।
