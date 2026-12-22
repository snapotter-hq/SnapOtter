---
description: "फेस डिटेक्शन, बैकग्राउंड हटाने और प्रिंट शीट टाइलिंग के साथ AI-संचालित पासपोर्ट और ID फ़ोटो जनरेटर।"
i18n_source_hash: 95ef3e208b62
i18n_provenance: machine
i18n_output_hash: 3bf8d8790bde
i18n_hash_version: 2
---

# पासपोर्ट फोटो {#passport-photo}

AI-संचालित पासपोर्ट और ID फ़ोटो जनरेटर। दो-चरण वर्कफ़्लो: विश्लेषण (फेस डिटेक्शन + बैकग्राउंड हटाना) फिर जनरेट (क्रॉप, आकार बदलना और प्रिंटिंग के लिए टाइलिंग)।

## API एंडपॉइंट {#api-endpoints}

यह टूल विश्लेषण और जनरेशन के लिए अलग-अलग एंडपॉइंट्स के साथ दो-चरण प्रवाह का उपयोग करता है।

**Model bundles:** `background-removal` और `face-detection`

---

### चरण 1: विश्लेषण {#phase-1-analyze}

`POST /api/v1/tools/image/passport-photo/analyze`

फेस लैंडमार्क का पता लगाता है और बैकग्राउंड हटाता है। फ्रंटएंड को क्रॉप प्रीव्यू प्रदर्शित करने के लिए लैंडमार्क डेटा और एक प्रीव्यू लौटाता है।

#### पैरामीटर {#parameters}

| पैरामीटर | प्रकार | आवश्यक | डिफ़ॉल्ट | विवरण |
|-----------|------|----------|---------|-------------|
| file | file | हाँ | - | इमेज फ़ाइल (multipart) |
| clientJobId | string | नहीं | - | SSE के माध्यम से प्रगति ट्रैकिंग के लिए वैकल्पिक जॉब ID |

#### उदाहरण अनुरोध {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/passport-photo/analyze \
  -F "file=@headshot.jpg"
```

#### प्रतिक्रिया (200 OK) {#response-200-ok}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "filename": "headshot.jpg",
  "preview": "<base64-encoded PNG>",
  "previewWidth": 800,
  "previewHeight": 1067,
  "landmarks": {
    "leftEye": { "x": 0.42, "y": 0.35 },
    "rightEye": { "x": 0.58, "y": 0.35 },
    "eyeCenter": { "x": 0.50, "y": 0.35 },
    "chin": { "x": 0.50, "y": 0.65 },
    "forehead": { "x": 0.50, "y": 0.22 },
    "crown": { "x": 0.50, "y": 0.18 },
    "nose": { "x": 0.50, "y": 0.48 },
    "faceCenterX": 0.50
  },
  "imageWidth": 2400,
  "imageHeight": 3200
}
```

#### प्रगति (SSE, वैकल्पिक) {#progress-sse-optional}

यदि `clientJobId` प्रदान किया गया हो, तो प्रगति स्ट्रीम की जाती है (फेस डिटेक्शन के लिए 0-30%, बैकग्राउंड हटाने के लिए 30-95%)।

#### त्रुटि: कोई चेहरा नहीं मिला (422) {#error-no-face-detected-422}

```json
{
  "error": "No face detected",
  "details": "Could not detect a face in the uploaded image. Please upload a clear, front-facing photo with good lighting."
}
```

---

### चरण 2: जनरेट {#phase-2-generate}

`POST /api/v1/tools/image/passport-photo/generate`

फ़ोटो को क्रॉप, आकार बदलता है और वैकल्पिक रूप से एक प्रिंट शीट पर टाइल करता है। Phase 1 से कैश की गई इमेज का उपयोग करता है (कोई AI पुनः-रन नहीं)।

क्रॉप एक कतारबद्ध जॉब के रूप में चलता है। यदि यह सिंक्रोनस प्रतीक्षा अवधि के भीतर पूरा हो जाता है, तो आपको नीचे दिया परिणाम `200` के साथ मिलता है। धीमा जॉब `{"jobId":"...","async":true}` के साथ `202` लौटाता है, और परिणाम जॉब की प्रगति स्ट्रीम पर आता है; इसे [Progress Tracking](/hi/api/rest#progress-tracking) में बताए अनुसार फ़ॉलो करें। जॉब को `POST /api/v1/jobs/{jobId}/cancel` से रद्द किया जा सकता है। 2.3.0 तक यह endpoint हमेशा प्रतीक्षा करता था और `200` लौटाता था, इसलिए जो स्क्रिप्ट केवल `200` को संभालती हैं, उन्हें `202` भी संभालना चाहिए।

#### पैरामीटर (JSON body) {#parameters-json-body}

| पैरामीटर | प्रकार | आवश्यक | डिफ़ॉल्ट | विवरण |
|-----------|------|----------|---------|-------------|
| jobId | string | हाँ | - | Phase 1 से जॉब ID |
| filename | string | हाँ | - | Phase 1 से मूल फ़ाइल नाम |
| countryCode | string | हाँ | - | पासपोर्ट स्पेक के लिए देश कोड (उदा., `US`, `GB`, `IN`) |
| documentType | string | नहीं | `"passport"` | दस्तावेज़ प्रकार (देश स्पेक से) |
| bgColor | string | नहीं | `"#FFFFFF"` | बैकग्राउंड रंग hex |
| printLayout | string | नहीं | `"none"` | प्रिंट पेपर लेआउट: `none`, `4x6`, `a4` |
| maxFileSizeKb | number | नहीं | `0` | KB में अधिकतम फ़ाइल आकार सीमा, जहाँ 1 KB = 1000 बाइट (0 = कोई सीमा नहीं) |
| dpi | number | नहीं | `300` | आउटपुट DPI (72-1200) |
| customWidthMm | number | नहीं | - | mm में कस्टम फ़ोटो चौड़ाई (देश स्पेक को ओवरराइड करता है) |
| customHeightMm | number | नहीं | - | mm में कस्टम फ़ोटो ऊँचाई (देश स्पेक को ओवरराइड करता है) |
| zoom | number | नहीं | `1` | ज़ूम फ़ैक्टर (0.5-3)। 1 से अधिक मान अधिक कसकर क्रॉप करते हैं |
| adjustX | number | नहीं | `0` | क्षैतिज स्थिति समायोजन |
| adjustY | number | नहीं | `0` | ऊर्ध्वाधर स्थिति समायोजन |
| landmarks | object | हाँ | - | Phase 1 प्रतिक्रिया से लैंडमार्क ऑब्जेक्ट |
| imageWidth | number | हाँ | - | Phase 1 प्रतिक्रिया से इमेज चौड़ाई |
| imageHeight | number | हाँ | - | Phase 1 प्रतिक्रिया से इमेज ऊँचाई |
| clientJobId | string | नहीं | (generated) | आपकी अपनी जॉब ID, ताकि उत्तर आने से पहले ही आप प्रगति स्ट्रीम खोल सकें |

#### उदाहरण अनुरोध {#example-request-1}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/passport-photo/generate \
  -H "Content-Type: application/json" \
  -d '{
    "jobId": "a1b2c3d4-...",
    "filename": "headshot.jpg",
    "countryCode": "US",
    "documentType": "passport",
    "bgColor": "#FFFFFF",
    "printLayout": "4x6",
    "dpi": 300,
    "zoom": 1,
    "adjustX": 0,
    "adjustY": 0,
    "landmarks": { "leftEye": {"x":0.42,"y":0.35}, "rightEye": {"x":0.58,"y":0.35}, "eyeCenter": {"x":0.50,"y":0.35}, "chin": {"x":0.50,"y":0.65}, "forehead": {"x":0.50,"y":0.22}, "crown": {"x":0.50,"y":0.18}, "nose": {"x":0.50,"y":0.48}, "faceCenterX": 0.50 },
    "imageWidth": 2400,
    "imageHeight": 3200
  }'
```

#### प्रतिक्रिया (200 OK) {#response-200-ok-1}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/{jobId}/headshot_passport.jpg",
  "originalSize": 1843200,
  "processedSize": 48213,
  "dimensions": {
    "widthMm": 51,
    "heightMm": 51,
    "widthPx": 602,
    "heightPx": 602,
    "dpi": 300
  },
  "spec": {
    "country": "United States",
    "countryCode": "US",
    "documentType": "passport",
    "documentLabel": "Passport"
  },
  "printDownloadUrl": "/api/v1/download/{jobId}/headshot_passport_print_4x6.jpg"
}
```

#### त्रुटि: विश्लेषण की अवधि समाप्त (410) {#error-analysis-expired-410}

Generate उस बैकग्राउंड-हटाई गई इमेज से काम करता है जिसे analyze ने `jobId` के लिए संग्रहीत किया था। संग्रहीत आउटपुट कुछ समय बाद साफ़ कर दिए जाते हैं, इसलिए यदि दोनों कॉलों के बीच बहुत अधिक समय बीत जाए, तो वह इमेज चली जाती है। उसी फ़ोटो के साथ analyze को फिर से कॉल करें और उसके द्वारा लौटाए गए `jobId` का उपयोग करें।

```json
{
  "error": "This photo's analysis has expired. Analyze it again, then generate.",
  "code": "ANALYSIS_EXPIRED"
}
```

ऐसा `jobId` या `filename` जो किसी संग्रहीत फ़ाइल को नाम नहीं दे सकता (पथ विभाजक, `..`, खाली स्ट्रिंग) 400 लौटाता है।

---

### मूल रूट {#base-route}

`POST /api/v1/tools/image/passport-photo`

सही सब-एंडपॉइंट का उपयोग करने के लिए मार्गदर्शन लौटाता है।

```json
{
  "error": "Use /api/v1/tools/image/passport-photo/analyze or /generate"
}
```

## नोट्स {#notes}

- `background-removal` और `face-detection` मॉडल बंडल का इंस्टॉल होना आवश्यक है।
- Phase 1 AI चलाता है (फेस लैंडमार्क + बैकग्राउंड हटाना) और परिणामों को कैश करता है। Phase 2 शुद्ध Sharp इमेज हेरफेर है (तेज़, कोई AI आवश्यक नहीं)।
- लैंडमार्क सामान्यीकृत निर्देशांक के रूप में लौटाए जाते हैं (इमेज आयामों के सापेक्ष 0-1 रेंज)।
- विश्लेषण प्रतिक्रिया में `preview` फ़ील्ड तेज़ प्रदर्शन के लिए एक base64-एन्कोडेड PNG (अधिकतम 800px चौड़ा) है।
- देश स्पेक में आधिकारिक पासपोर्ट फ़ोटो आवश्यकताओं के आधार पर दस्तावेज़ आयाम, सिर की ऊँचाई अनुपात और आँख-रेखा स्थिति शामिल है।
- `printLayout` विकल्प फ़ोटो के बीच 2mm गटर के साथ 4x6" या A4 पेपर पर एक टाइल की गई शीट जनरेट करता है।
- जब `maxFileSizeKb` सेट किया जाता है, तो आउटपुट की JPEG गुणवत्ता तब तक चरणबद्ध रूप से घटाई जाती है जब तक वह सीमा में फ़िट न हो जाए। पिक्सेल आकार देश स्पेक द्वारा तय होता है, इसलिए यदि फ़ोटो न्यूनतम गुणवत्ता पर भी फ़िट नहीं होती, तो `/generate` सीमा से बड़ी फ़ाइल के बजाय ऐसा बताने वाले संदेश के साथ 422 लौटाता है।
