---
description: "PDF पर कहीं भी टेक्स्ट बॉक्स, आयत और रेखाएं जोड़ें।"
i18n_source_hash: 0bce56abc159
i18n_provenance: machine
i18n_output_hash: 9ee3e752f614
i18n_hash_version: 2
---

# Annotate PDF {#annotate-pdf}

PDF के पृष्ठों में नया टेक्स्ट, आयत और रेखाएं जोड़ें। ऐप में **Add text and shapes** पर क्लिक करें, एक टूल चुनें और पृष्ठ पर ड्रैग करें। किसी आइटम को चुनकर उसका टेक्स्ट, फ़ॉन्ट, आकार, रंग, भराव या रेखा की मोटाई बदलें।

यह टूल केवल नई सामग्री जोड़ता है। PDF में पहले से मौजूद टेक्स्ट को संपादित करना समर्थित नहीं है। मौजूदा टेक्स्ट हटाने के लिए [Redact PDF](/hi/tools/pdf/redact-pdf) का उपयोग करें।

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/pdf/annotate-pdf`

एक PDF फ़ाइल और एक JSON `settings` फ़ील्ड के साथ multipart form data स्वीकार करता है।

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| items | object[] | Yes | - | बनाने के लिए 1-200 आइटम। प्रत्येक में `kind` होता है, जिसका मान `text`, `rect` या `line` है, साथ ही नीचे दिए गए प्लेसमेंट फ़ील्ड |

प्रत्येक आइटम के साथ एक प्लेसमेंट होता है, जिसमें [Sign PDF](/hi/tools/pdf/sign-pdf) जैसे ही पृष्ठ भिन्न उपयोग होते हैं:

| Field | Type | Description |
|-------|------|-------------|
| page | integer | शून्य-आधारित PDF पृष्ठ इंडेक्स |
| x, y | number | ऊपरी-बायां कोना, पृष्ठ के प्रदर्शित रूप के भिन्न के रूप में (पृष्ठ रोटेशन और क्रॉप बॉक्स लागू) |
| w, h | number | चौड़ाई और ऊंचाई, पृष्ठ के भिन्न के रूप में |

टेक्स्ट आइटम (`kind: "text"`):

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| text | string | - | 2000 अक्षरों तक। केवल लैटिन अक्षर, अंक और सामान्य विराम चिह्न |
| fontSize | number | `12` | पॉइंट में आकार, 4-144। जो टेक्स्ट अपने बॉक्स से बाहर निकलेगा, वह समाने तक छोटा हो जाता है |
| font | string | `"helv"` | `helv` (सैन्स-सेरिफ़), `tiro` (सेरिफ़) या `cour` (मोनोस्पेस) |
| bold | boolean | `false` | बोल्ड फ़ेस का उपयोग करें |
| color | string | `"#000000"` | हेक्स रंग |

आयत आइटम (`kind: "rect"`): `color` (रूपरेखा, डिफ़ॉल्ट `#000000`), `fill` (हेक्स रंग या `null`, डिफ़ॉल्ट `null`) और `strokeWidth` (पॉइंट, 0-24, डिफ़ॉल्ट `2`)।

रेखा आइटम (`kind: "line"`): `color`, `strokeWidth` (पॉइंट, 0.25-24, डिफ़ॉल्ट `2`) और `flip`। रेखा अपने बॉक्स के ऊपरी-बाएं कोने से निचले-दाएं कोने तक जाती है; `flip: true` उसे निचले-बाएं से ऊपरी-दाएं ले जाता है।

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/annotate-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"items": [
    {"kind": "text", "page": 0, "x": 0.1, "y": 0.05, "w": 0.4, "h": 0.05, "text": "Approved", "fontSize": 14, "color": "#0a7f2e"},
    {"kind": "rect", "page": 0, "x": 0.08, "y": 0.04, "w": 0.44, "h": 0.07, "color": "#0a7f2e"},
    {"kind": "line", "page": 0, "x": 0.1, "y": 0.9, "w": 0.3, "h": 0, "strokeWidth": 1}
  ]}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract_annotated.pdf",
  "originalSize": 245000,
  "processedSize": 247000,
  "placed": 3
}
```

## Notes {#notes}

- स्वीकृत इनपुट फ़ॉर्मेट: `.pdf`।
- यह एक तेज़ (सिंक्रोनस) टूल है जो परिणाम सीधे लौटाता है।
- आइटम पृष्ठ की सामग्री में लिखे जाते हैं, इसलिए उन्हें बाद में PDF व्यूअर में संपादित नहीं किया जा सकता।
- टेक्स्ट मानक PDF फ़ॉन्ट का उपयोग करता है, इसलिए कुछ भी सर्वर पर इंस्टॉल किए गए फ़ॉन्ट पर निर्भर नहीं करता। लैटिन दायरे से बाहर के अक्षर 400 के साथ अस्वीकार कर दिए जाते हैं।
- घुमाए गए पृष्ठ और ऑफ़सेट क्रॉप बॉक्स वाले पृष्ठ संभाले जाते हैं: प्लेसमेंट पृष्ठ के वे भिन्न हैं जैसा व्यूअर उसे दिखाता है।
