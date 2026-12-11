---
description: "प्रति शीट कई PDF पृष्ठ व्यवस्थित करें (2-up, 4-up, आदि)।"
i18n_source_hash: 1035309b73d7
i18n_provenance: human
i18n_output_hash: 204686f860f3
i18n_hash_version: 2
---

# प्रति शीट पेज (N-up) {#n-up-pdf}

प्रिंट करते समय कागज़ बचाने के लिए प्रति शीट कई पृष्ठ व्यवस्थित करें, जैसे 2-up या 4-up लेआउट।

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/pdf/nup-pdf`

एक PDF फ़ाइल और एक JSON `settings` फ़ील्ड के साथ multipart form data स्वीकार करता है।

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| perSheet | integer | No | `2` | प्रति शीट पृष्ठ: `2`, `3`, `4`, `8`, `9`, `12`, या `16` |
| border | boolean | No | `true` | हर पृष्ठ के चारों ओर बॉर्डर बनाएं। पृष्ठों के बीच रेखाओं के बिना प्रिंट करने के लिए इसे `false` पर सेट करें |
| margin | number | No | `0` | हर व्यवस्थित पृष्ठ के चारों ओर की जगह, पॉइंट्स में (0-72)। `0` डिफ़ॉल्ट लेआउट बनाए रखता है |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/nup-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@document.pdf" \
  -F 'settings={"perSheet": 4}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/document.pdf",
  "originalSize": 2450000,
  "processedSize": 2300000
}
```

## Notes {#notes}

- पृष्ठ पढ़ने के क्रम में व्यवस्थित किए जाते हैं (बाएं से दाएं, ऊपर से नीचे)।
- आउटपुट पृष्ठ आकार मूल से मेल खाता है; अलग-अलग पृष्ठों को ग्रिड में फिट करने के लिए छोटा किया जाता है।
- `perSheet: 4` के साथ एक 20-पृष्ठ का दस्तावेज़ 5-पृष्ठ का आउटपुट बनाता है।
- हर व्यवस्थित पृष्ठ के चारों ओर फ़्रेम हटाने के लिए `"border": false` सेट करें।
- `margin` शीट पर हर पृष्ठ के चारों ओर पॉइंट्स में जगह जोड़ता है। एक पॉइंट 1/72 इंच होता है, इसलिए `18` पाव इंच का अंतर छोड़ता है। मान अधिकतम 72 पॉइंट तक सीमित है।
