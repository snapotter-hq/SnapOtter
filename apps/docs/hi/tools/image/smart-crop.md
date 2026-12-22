---
description: "सब्जेक्ट-, फ़ेस-, और एन्ट्रॉपी-अवेयर क्रॉपिंग जो Sharp और AI फ़ेस डिटेक्शन का उपयोग करके छवियों को बुद्धिमानी से फ़्रेम करती है।"
i18n_source_hash: 7982e2c0ccf6
i18n_provenance: machine
i18n_output_hash: e5a4c6480f79
i18n_hash_version: 2
---

# स्मार्ट क्रॉप {#smart-crop}

स्मार्ट सब्जेक्ट-अवेयर, फ़ेस-अवेयर, या ट्रिम-आधारित क्रॉपिंग। बुद्धिमान फ़्रेमिंग के लिए Sharp की attention/entropy रणनीतियों और AI फ़ेस डिटेक्शन का उपयोग करती है।

## API एंडपॉइंट {#api-endpoint}

`POST /api/v1/tools/image/smart-crop`

**Processing:** असिंक्रोनस (202 लौटाता है, SSE के माध्यम से स्थिति के लिए `/api/v1/jobs/{jobId}/progress` को पोल करें)

**Model bundle:** `face-detection` (30-60 MB) - केवल `face` मोड के लिए आवश्यक

## पैरामीटर {#parameters}

| पैरामीटर | प्रकार | आवश्यक | डिफ़ॉल्ट | विवरण |
|-----------|------|----------|---------|-------------|
| file | file | हाँ | - | Image फ़ाइल (multipart) |
| mode | string | नहीं | `"subject"` | क्रॉप मोड: `subject`, `face`, `trim`। (लेगेसी मान `attention` और `content` `subject` और `trim` पर मैप होते हैं) |
| strategy | string | नहीं | `"attention"` | सब्जेक्ट मोड के लिए रणनीति: `attention` या `entropy` |
| width | integer | नहीं | - | पिक्सेल में लक्ष्य चौड़ाई |
| height | integer | नहीं | - | पिक्सेल में लक्ष्य ऊँचाई |
| padding | integer | नहीं | `0` | सब्जेक्ट के चारों ओर पैडिंग प्रतिशत (0-50)। `trim` मोड में यह ट्रिम की गई सामग्री के चारों ओर रखा जाने वाला मार्जिन है, जो मूल पिक्सेल से लिया जाता है |
| facePreset | string | नहीं | `"head-shoulders"` | फ़ेस फ़्रेमिंग प्रीसेट: `closeup`, `head-shoulders`, `upper-body`, `half-body` |
| sensitivity | number | नहीं | `0.5` | फ़ेस डिटेक्शन संवेदनशीलता (0-1) |
| threshold | integer | नहीं | `30` | बैकग्राउंड डिटेक्शन के लिए ट्रिम मोड थ्रेशोल्ड (0-255) |
| padToSquare | boolean | नहीं | `false` | ट्रिम किए गए परिणाम को वर्ग में पैड करें |
| padColor | string | नहीं | `"#ffffff"` | पैडिंग के लिए बैकग्राउंड रंग (`#rrggbb`) |
| targetSize | integer | नहीं | - | पैड किए गए आउटपुट के लिए लक्ष्य आकार (पिक्सेल) |
| quality | integer | नहीं | - | आउटपुट गुणवत्ता (1-100) |

## उदाहरण अनुरोध {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/smart-crop \
  -F "file=@portrait.jpg" \
  -F 'settings={"mode":"face","width":1080,"height":1080,"facePreset":"head-shoulders"}'
```

## प्रतिक्रिया {#response}

### प्रारंभिक प्रतिक्रिया (202 Accepted) {#initial-response-202-accepted}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

### प्रगति (`/api/v1/jobs/{jobId}/progress` पर SSE) {#progress-sse-at-api-v1-jobs-jobid-progress}

```
event: progress
data: {"phase":"processing","percent":50}
```

### अंतिम परिणाम (SSE के माध्यम से) {#final-result-via-sse}

```json
{
  "phase": "complete",
  "percent": 100,
  "result": {
    "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "downloadUrl": "/api/v1/download/{jobId}/portrait_smartcrop.jpg",
    "originalSize": 500000,
    "processedSize": 320000
  }
}
```

## मोड {#modes}

### सब्जेक्ट मोड {#subject-mode}
सबसे दृश्य रूप से रोचक क्षेत्र खोजने के लिए Sharp की attention या entropy रणनीति का उपयोग करता है और उसके चारों ओर क्रॉप करता है।

### चेहरा मोड {#face-mode}
AI का उपयोग करके चेहरों का पता लगाता है, फिर निर्दिष्ट `facePreset` का उपयोग करके पहचाने गए चेहरों के चारों ओर क्रॉप को फ़्रेम करता है। यदि कोई चेहरा नहीं मिलता है तो सब्जेक्ट मोड (attention रणनीति) पर वापस चला जाता है।

### ट्रिम मोड {#trim-mode}
छवि से एकसमान बॉर्डर/बैकग्राउंड को हटाता है। वैकल्पिक रूप से परिणाम को निर्दिष्ट बैकग्राउंड रंग और लक्ष्य आकार के साथ एक वर्ग में पैड करता है।

## नोट्स {#notes}

- यह टूल `createToolRoute` के साथ `executionHint: "long"` फ़ैक्टरी का उपयोग करता है, इसलिए यह SSE प्रगति के साथ 202 लौटाता है।
- फ़ेस मोड के लिए `face-detection` मॉडल बंडल (30-60 MB) आवश्यक है।
- सब्जेक्ट और ट्रिम मोड बिना किसी AI मॉडल बंडल के काम करते हैं।
- `facePreset` यह निर्धारित करता है कि क्रॉप पहचाने गए चेहरों को कितनी कसकर फ़्रेम करता है: `closeup` सबसे कसा हुआ है, `half-body` सबसे चौड़ा है।
- यदि कोई चौड़ाई/ऊँचाई निर्दिष्ट नहीं है, तो डिफ़ॉल्ट 1080x1080 है।
