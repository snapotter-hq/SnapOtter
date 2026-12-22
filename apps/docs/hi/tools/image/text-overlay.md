---
description: "ड्रॉप शैडो और बैकग्राउंड बॉक्स के साथ स्टाइल किए गए टेक्स्ट ओवरले जोड़ें।"
i18n_source_hash: b4ee89d77bca
i18n_provenance: human
i18n_output_hash: 9d0d90920336
i18n_hash_version: 2
---

# टेक्स्ट ओवरले {#text-overlay}

वैकल्पिक ड्रॉप शैडो और अर्ध-पारदर्शी बैकग्राउंड बॉक्स के साथ छवियों में स्टाइल किया गया टेक्स्ट जोड़ें। फ़ोटो पर शीर्षकों, कैप्शन, या एनोटेशन के लिए उपयुक्त।

## API एंडपॉइंट {#api-endpoint}

`POST /api/v1/tools/image/text-overlay`

एक image फ़ाइल और एक JSON `settings` फ़ील्ड के साथ multipart फ़ॉर्म डेटा स्वीकार करता है।

## पैरामीटर {#parameters}

| पैरामीटर | प्रकार | आवश्यक | डिफ़ॉल्ट | विवरण |
|-----------|------|----------|---------|-------------|
| text | string | हाँ | - | ओवरले करने के लिए टेक्स्ट। लंबाई की कोई निश्चित सीमा नहीं है; सेटिंग्स पेलोड का आकार सीमा है। |
| fontSize | number | नहीं | `48` | पिक्सेल में फ़ॉन्ट आकार (8 से 200) |
| color | string | नहीं | `"#FFFFFF"` | हेक्स फ़ॉर्मेट में टेक्स्ट रंग (`#RRGGBB`) |
| position | string | नहीं | `"bottom"` | स्थान: `top`, `center`, `bottom`, या टेक्स्ट को `x` और `y` पर रखने के लिए `custom` |
| x | number | नहीं | `50` | टेक्स्ट ब्लॉक का क्षैतिज केंद्र, छवि की चौड़ाई के प्रतिशत के रूप में (0 से 100)। केवल तब उपयोग होता है जब `position` `custom` हो |
| y | number | नहीं | `50` | टेक्स्ट ब्लॉक का लंबवत केंद्र, छवि की ऊँचाई के प्रतिशत के रूप में (0 से 100)। केवल तब उपयोग होता है जब `position` `custom` हो |
| wrap | boolean | नहीं | `true` | लंबे टेक्स्ट को कई पंक्तियों में लपेटें |
| maxWidth | number | नहीं | `90` | लपेटी गई पंक्ति की अधिकतम चौड़ाई, छवि की चौड़ाई के प्रतिशत के रूप में (10 से 100) |
| backgroundBox | boolean | नहीं | `false` | टेक्स्ट के पीछे एक अर्ध-पारदर्शी बैकग्राउंड आयत दिखाएँ |
| backgroundColor | string | नहीं | `"#000000"` | हेक्स फ़ॉर्मेट में बैकग्राउंड बॉक्स रंग (`#RRGGBB`) |
| shadow | boolean | नहीं | `true` | टेक्स्ट के पीछे एक ड्रॉप शैडो लागू करें |

## उदाहरण अनुरोध {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "Hello World", "fontSize": 64, "color": "#FFFFFF", "position": "bottom", "shadow": true}'
```

कस्टम स्थान पर रखा गया, छवि की आधी चौड़ाई में लपेटा गया:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "A longer caption that wraps", "fontSize": 40, "position": "custom", "x": 30, "y": 20, "maxWidth": 50}'
```

बैकग्राउंड बॉक्स के साथ:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "Caption", "fontSize": 36, "position": "bottom", "backgroundBox": true, "backgroundColor": "#000000"}'
```

## उदाहरण प्रतिक्रिया {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 2470000
}
```

## नोट्स {#notes}

- `top`, `center` या `bottom` के साथ टेक्स्ट क्षैतिज रूप से केंद्रित होता है। `top` और `bottom` किनारे से फ़ॉन्ट आकार के बराबर मार्जिन रखते हैं।
- `custom` के साथ ब्लॉक `x` और `y` पर केंद्रित होता है और, यदि समा सके, तो छवि के भीतर रखा जाता है।
- लपेटी गई पंक्तियाँ केंद्रित होती हैं। `maxWidth` से चौड़ा एकल शब्द वर्णों के बीच से तोड़ा जाता है।
- ड्रॉप शैडो 70% काली अपारदर्शिता पर 3px ब्लर के साथ 2px ऑफ़सेट का उपयोग करता है।
- बैकग्राउंड बॉक्स 70% अपारदर्शिता पर पूरी छवि चौड़ाई में फैला होता है और टेक्स्ट ब्लॉक के साथ ऊपर और नीचे फ़ॉन्ट आकार के 0.4 गुना पैडिंग को ढकता है।
- टेक्स्ट सर्वर के डिफ़ॉल्ट sans-serif फ़ॉन्ट से रेंडर किया जाता है।
- एनिमेटेड GIF और WebP इनपुट में टेक्स्ट हर फ़्रेम पर लगता है।
- जो टेक्स्ट किसी भी तरफ़ 32767 पिक्सेल से बड़ा रेंडर होगा, उसे 400 के साथ अस्वीकार कर दिया जाता है। छोटा फ़ॉन्ट आकार या छोटा टेक्स्ट उपयोग करें।
- आउटपुट फ़ॉर्मेट इनपुट फ़ॉर्मेट से मेल खाता है। HEIC, RAW, PSD, और SVG इनपुट प्रोसेसिंग से पहले स्वचालित रूप से डिकोड किए जाते हैं।
