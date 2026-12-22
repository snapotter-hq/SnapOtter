---
description: "किसी छवि को पारदर्शी कोनों के साथ एक केंद्रित वृत्त में क्रॉप करें।"
i18n_source_hash: 790a646f9af2
i18n_provenance: human
i18n_output_hash: 9789a3c6f3de
i18n_hash_version: 2
---

# गोल क्रॉप {#circle-crop}

किसी छवि को पारदर्शी कोनों के साथ एक केंद्रित वृत्त में क्रॉप करें। समायोज्य ज़ूम, ऑफसेट, बॉर्डर, और आउटपुट आकार का समर्थन करता है।

## API एंडपॉइंट {#api-endpoint}

`POST /api/v1/tools/image/circle-crop`

एक छवि फ़ाइल और एक JSON `settings` फ़ील्ड के साथ multipart form data स्वीकार करता है।

## पैरामीटर {#parameters}

| पैरामीटर | प्रकार | आवश्यक | डिफ़ॉल्ट | विवरण |
|-----------|------|----------|---------|-------------|
| zoom | number | नहीं | `1` | ज़ूम कारक (1-5); उच्च मान अधिक कसकर क्रॉप करते हैं |
| offsetX | number | नहीं | `0.5` | क्षैतिज केंद्र स्थिति (0-1) |
| offsetY | number | नहीं | `0.5` | ऊर्ध्वाधर केंद्र स्थिति (0-1) |
| borderWidth | integer | नहीं | `0` | पिक्सेल में बॉर्डर चौड़ाई (0-200) |
| borderColor | string | नहीं | `"#ffffff"` | बॉर्डर हेक्स रंग |
| background | string | नहीं | `"transparent"` | कोना फिल: `"transparent"` या एक हेक्स रंग |
| outputSize | integer | नहीं | - | पिक्सेल में अंतिम वर्गाकार आयाम (16-16383). आउटपुट आउटपुट पिक्सेल सीमा से भी सीमित है। |

## उदाहरण अनुरोध {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/circle-crop \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"zoom": 1.2, "borderWidth": 4, "borderColor": "#333333"}'
```

## उदाहरण प्रतिक्रिया {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo_circle.png",
  "originalSize": 2450000,
  "processedSize": 185000
}
```

## नोट्स {#notes}

- स्थिर छवियों के लिए आउटपुट PNG (`_circle.png`) और मल्टी-फ़्रेम इनपुट के लिए एनिमेटेड WebP (`_circle.webp`) होता है: दोनों पारदर्शी कोनों के लिए 8-बिट अल्फा को संरक्षित रखते हैं, जबकि WebP एनिमेशन के सभी फ़्रेम भी बनाए रखता है (फ़ाइल का एक्सटेंशन इनपुट की फ़्रेम संख्या के अनुसार बदलता है)।
- वृत्त छवि के छोटे आयाम के भीतर अंकित होता है। अधिक कसकर क्रॉप करने के लिए `zoom` का उपयोग करें और दृश्य क्षेत्र को स्थानांतरित करने के लिए `offsetX`/`offsetY` का उपयोग करें।
- जब `outputSize` प्रदान किया जाता है, तो क्रॉप करने के बाद परिणाम को उस वर्गाकार आयाम पर आकार बदला जाता है।
- HEIC, RAW, PSD, और SVG इनपुट को प्रोसेसिंग से पहले स्वचालित रूप से डिकोड किया जाता है।
