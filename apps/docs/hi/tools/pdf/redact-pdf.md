---
description: "एक PDF से टेक्स्ट, या आपके द्वारा बनाए गए किसी भी क्षेत्र को स्थायी रूप से हटाएं (सत्यापित सच्ची रिडैक्शन)।"
i18n_source_hash: 786c1fd9f36e
i18n_provenance: machine
i18n_output_hash: 74fda54850d9
i18n_hash_version: 2
---

# Redact PDF {#redact-pdf}

सत्यापित सच्ची रिडैक्शन का उपयोग करके एक PDF से निर्दिष्ट टेक्स्ट, या पेज के किसी भी चिह्नित क्षेत्र को स्थायी रूप से हटाएं। रिडैक्ट की गई सामग्री फ़ाइल से पूरी तरह हटा दी जाती है, न कि केवल एक काले बॉक्स से ढकी जाती है।

ऐप में, पेज खोलने के लिए **Draw areas** पर क्लिक करें और हर उस चीज़ पर बॉक्स खींचें जिसे हटाना है: टेक्स्ट, इमेज, स्कैन की गई सामग्री, हस्ताक्षर। किसी बॉक्स को ले जाने के लिए उसे खींचें, या आकार बदलने के लिए उसका कोना खींचें। चिह्नित क्षेत्र एक समय में एक फ़ाइल पर लागू होते हैं।

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/pdf/redact-pdf`

एक PDF फ़ाइल और एक JSON `settings` फ़ील्ड के साथ multipart form data स्वीकार करता है।

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| terms | string[] | `terms` या `areas` में से एक | `[]` | रिडैक्ट करने के लिए टेक्स्ट स्ट्रिंग (50 शब्दों तक, प्रत्येक 200 अक्षरों तक) |
| areas | object[] | `terms` या `areas` में से एक | `[]` | रिडैक्ट करने के क्षेत्र, 200 तक। प्रत्येक `{page, x, y, w, h}` है: `page` 0 से शुरू होता है, और `x`, `y`, `w`, `h` दिखाए गए पेज के अंश हैं (ऊपर-बाएं मूल बिंदु, पेज रोटेशन और क्रॉप बॉक्स लागू) |
| fill | string | No | `"black"` | पीछे छोड़े गए बॉक्स का रंग: `black` या `white` |
| caseSensitive | boolean | No | `false` | क्या मिलान केस-संवेदनशील है |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/redact-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"terms": ["John Doe", "555-0123"], "caseSensitive": false}'
```

स्थिति के आधार पर किसी क्षेत्र को काला करें (यहाँ पेज 1 के ऊपरी हिस्से के पास एक बॉक्स):

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/redact-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"areas": [{"page": 0, "x": 0.1, "y": 0.08, "w": 0.35, "h": 0.04}], "fill": "black"}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract.pdf",
  "originalSize": 245000,
  "processedSize": 243000,
  "found": 7,
  "areas": 1
}
```

## Notes {#notes}

- स्वीकृत इनपुट फ़ॉर्मेट: `.pdf`।
- यह एक फ़ास्ट (सिंक्रोनस) टूल है जो परिणाम सीधे लौटाता है।
- यह सच्ची रिडैक्शन करता है: मिलान किया गया टेक्स्ट PDF कंटेंट स्ट्रीम से हटा दिया जाता है, न कि केवल दृश्य रूप से छिपाया जाता है।
- रिस्पॉन्स में `found` फ़ील्ड दर्शाता है कि कितने शब्द-occurrences रिडैक्ट किए गए; `areas` बताता है कि कितने क्षेत्र लागू किए गए।
- किसी क्षेत्र के नीचे की टेक्स्ट और इमेज सामग्री हटा दी जाती है: क्षेत्र का टेक्स्ट पेज से मिटा दिया जाता है और वहाँ के इमेज पिक्सेल खाली कर दिए जाते हैं। परिणाम को फिर से खोलकर जाँचा जाता है, और यदि किसी क्षेत्र में कोई टेक्स्ट अब भी निकाला जा सकता है तो अनुरोध विफल हो जाता है।
- आप एक ही अनुरोध में 50 शब्दों और 200 क्षेत्रों तक को रिडैक्ट कर सकते हैं। अनुरोध में दोनों में से कम से कम एक आवश्यक है।
