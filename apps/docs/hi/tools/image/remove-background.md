---
description: "वैकल्पिक प्रभावों (ब्लर, शैडो, ग्रेडिएंट, कस्टम बैकग्राउंड) के साथ AI-संचालित बैकग्राउंड हटाना।"
i18n_source_hash: 0814cd471fc1
i18n_provenance: human
i18n_output_hash: c97f1cecf59d
---

# बैकग्राउंड हटाएं {#remove-background}

वैकल्पिक प्रभावों (ब्लर, शैडो, ग्रेडिएंट, कस्टम बैकग्राउंड) के साथ AI-संचालित बैकग्राउंड हटाना।

## API एंडपॉइंट {#api-endpoint}

`POST /api/v1/tools/image/remove-background`

**Processing:** असिंक्रोनस (202 लौटाता है, SSE के माध्यम से स्थिति के लिए `/api/v1/jobs/{jobId}/progress` पोल करें)

**Model bundle:** `background-removal` (4-5 GB)

## पैरामीटर {#parameters}

Phase 1 बैकग्राउंड हटाता है और पारदर्शी PNG मास्क तथा मूल इमेज को कैश करता है। बैकग्राउंड प्रतिस्थापन, ब्लर, ड्रॉप शैडो और आउटपुट प्रारूप रूपांतरण [Phase 2 (`/api/v1/tools/image/remove-background/effects`)](#effects-endpoint-phase-2) में लागू किए जाते हैं (या जब `remove-background` को पाइपलाइन चरण या बैच जॉब के रूप में चलाया जाता है); उन फ़ील्ड को Phase 1 को भेजने पर 400 लौटता है।

| पैरामीटर | प्रकार | आवश्यक | डिफ़ॉल्ट | विवरण |
|-----------|------|----------|---------|-------------|
| file | file | हाँ | - | इमेज फ़ाइल (multipart) |
| model | string | नहीं | - | उपयोग करने के लिए AI मॉडल संस्करण |
| edgeRefine | integer | नहीं | - | एज परिशोधन स्तर (0-3) |
| decontaminate | boolean | नहीं | - | किनारों से रंग रिसाव हटाएँ |

## उदाहरण अनुरोध {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/remove-background \
  -F "file=@photo.jpg" \
  -F 'settings={"model":"birefnet-portrait","edgeRefine":2,"decontaminate":true}'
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
data: {"phase":"processing","stage":"Removing background...","percent":50}
```

### अंतिम परिणाम (SSE के माध्यम से) {#final-result-via-sse}

```json
{
  "phase": "complete",
  "percent": 100,
  "result": {
    "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "downloadUrl": "/api/v1/download/{jobId}/photo_mask.png",
    "maskUrl": "/api/v1/download/{jobId}/photo_mask.png",
    "originalSize": 245000,
    "processedSize": 180000,
    "filename": "photo.jpg",
    "model": "rembg"
  }
}
```

## इफ़ेक्ट एंडपॉइंट (चरण 2) {#effects-endpoint-phase-2}

`POST /api/v1/tools/image/remove-background/effects`

AI मॉडल को पुनः चलाए बिना बैकग्राउंड प्रभावों को फिर से लागू करता है। Phase 1 से कैश किए गए मास्क और मूल का उपयोग करता है।

### पैरामीटर {#parameters-1}

| पैरामीटर | प्रकार | आवश्यक | डिफ़ॉल्ट | विवरण |
|-----------|------|----------|---------|-------------|
| settings | JSON | हाँ | - | प्रभाव सेटिंग्स के साथ JSON (नीचे देखें) |
| backgroundImage | file | Required when `backgroundType` is `image` | - | कस्टम बैकग्राउंड इमेज |

#### सेटिंग JSON के फ़ील्ड {#settings-json-fields}

| फ़ील्ड | प्रकार | आवश्यक | डिफ़ॉल्ट | विवरण |
|-------|------|----------|---------|-------------|
| jobId | string | हाँ | - | Phase 1 से जॉब ID |
| filename | string | हाँ | - | Phase 1 से मूल फ़ाइल नाम |
| backgroundType | string | नहीं | `"transparent"` | इनमें से एक: `transparent`, `color`, `gradient`, `blur`, `image` |
| backgroundColor | string | Required when `backgroundType` is `color` | - | Hex रंग: `#RRGGBB` या `#RGB` (`#` वैकल्पिक है) |
| gradientColor1 | string | Required when `backgroundType` is `gradient` | - | पहला ग्रेडिएंट रंग, `backgroundColor` जैसा hex |
| gradientColor2 | string | Required when `backgroundType` is `gradient` | - | दूसरा ग्रेडिएंट रंग, `backgroundColor` जैसा hex |
| gradientAngle | number | नहीं | - | डिग्री में ग्रेडिएंट कोण |
| blurEnabled | boolean | नहीं | - | विषय के पीछे मूल बैकग्राउंड को ब्लर करें (`backgroundType: "blur"` इसे स्वतः लागू करता है) |
| blurIntensity | number | नहीं | - | ब्लर तीव्रता (0-100) |
| shadowEnabled | boolean | नहीं | - | विषय पर ड्रॉप शैडो सक्षम करें |
| shadowOpacity | number | नहीं | `35` | शैडो अपारदर्शिता (0-100), जब `shadowEnabled` true हो तब उपयोग होती है |
| outputFormat | string | नहीं | `"png"` | आउटपुट प्रारूप: `png`, `webp`, या `avif` |

### उदाहरण अनुरोध {#example-request-1}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/remove-background/effects \
  -F 'settings={"jobId":"a1b2c3d4-...","filename":"photo.jpg","backgroundType":"color","backgroundColor":"#FF5500","outputFormat":"png"}'
```

### प्रतिक्रिया (200 OK) {#response-200-ok}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/{jobId}/photo_nobg.png",
  "processedSize": 195000
}
```

#### त्रुटि: बैकग्राउंड हटाना समाप्त (410) {#error-background-removal-expired-410}

effects endpoint उस मास्क और मूल से काम करता है जिसे Phase 1 ने `jobId` के लिए संग्रहीत किया था। संग्रहीत आउटपुट कुछ समय बाद साफ़ कर दिए जाते हैं, इसलिए यदि दोनों कॉलों के बीच बहुत अधिक समय बीत जाए, तो वे चले जाते हैं। उसी इमेज के साथ Phase 1 फिर से चलाएँ और उसके द्वारा लौटाए गए `jobId` का उपयोग करें।

```json
{
  "error": "This image's background removal has expired. Remove the background again.",
  "code": "BACKGROUND_REMOVAL_EXPIRED"
}
```

ऐसा `jobId` या `filename` जो किसी संग्रहीत फ़ाइल को नाम नहीं दे सकता (पथ विभाजक, `..`, खाली स्ट्रिंग) 400 लौटाता है।

## नोट्स {#notes}

- `background-removal` मॉडल बंडल का इंस्टॉल होना आवश्यक है (4-5 GB)।
- Phase 1 पारदर्शी मास्क और मूल इमेज को कैश करता है ताकि Phase 2 (प्रभाव) AI मॉडल को पुनः चलाए बिना तुरंत अलग-अलग बैकग्राउंड को फिर से लागू कर सके।
- स्वचालित डिकोडिंग के माध्यम से HEIC/HEIF, RAW, TGA, PSD, EXR और HDR इनपुट प्रारूपों का समर्थन करता है।
- प्रोसेसिंग से पहले EXIF रोटेशन स्वतः सुधारा जाता है।
