---
description: "हस्ताक्षर को उसकी स्याही तक क्रॉप करें, सटीक पिक्सेल बॉक्स सेट करें, और उसे KB सीमा के नीचे रखें।"
i18n_source_hash: 5fefbe282325
i18n_provenance: machine
i18n_output_hash: 25b2d3fab0fc
i18n_hash_version: 2
---

# फ़ॉर्म के लिए हस्ताक्षर {#signature-for-forms}

हस्ताक्षर की फ़ोटो या स्कैन को ऑनलाइन फ़ॉर्म के लिए साफ़ और सही आकार वाली इमेज में बदलें। टूल स्कैन को स्याही और काग़ज़ में थ्रेशोल्ड करता है, खाली मार्जिन काटता है, स्याही को आपके चुने बॉक्स के भीतर फ़िट करता है, और नतीजे को आकार सीमा के नीचे कंप्रेस करता है।

## API एंडपॉइंट {#api-endpoint}

`POST /api/v1/tools/image/signature-for-forms`

एक इमेज फ़ाइल और एक JSON `settings` फ़ील्ड के साथ multipart form data स्वीकार करता है।

## पैरामीटर {#parameters}

| पैरामीटर | प्रकार | आवश्यक | डिफ़ॉल्ट | विवरण |
|-----------|------|----------|---------|-------------|
| width | integer | नहीं | `140` | पिक्सेल में हस्ताक्षर बॉक्स की चौड़ाई |
| height | integer | नहीं | `60` | पिक्सेल में हस्ताक्षर बॉक्स की ऊँचाई |
| background | string | नहीं | `"white"` | `white` अपारदर्शी सफ़ेद बैकग्राउंड रखता है; `transparent` केवल स्याही रखता है और PNG आउटपुट अनिवार्य कर देता है |
| format | string | नहीं | `"png"` | `png` या `jpeg`। पारदर्शी बैकग्राउंड हमेशा PNG लौटाता है |
| maxSizeKb | number | नहीं | `10` | टूल जो सबसे बड़ी फ़ाइल लौटा सकता है, KB में (1 KB = 1000 बाइट), अधिकतम 10240 |
| threshold | integer | नहीं | `180` | 1 से 254 तक कट-ऑफ़ बिंदु। इससे गहरे पिक्सेल स्याही माने जाते हैं |

### यह टूल क्या करता है {#what-the-tool-does}

- पारदर्शिता को सफ़ेद पर समतल करता है, इमेज को ग्रेस्केल में बदलता है, और उसे `threshold` पर थ्रेशोल्ड करता है।
- स्याही का बॉक्स ढूँढता है और आसपास का काग़ज़ काट देता है।
- कटी हुई स्याही को बिना खींचे `width` x `height` बॉक्स के भीतर फ़िट करता है, इसलिए आस्पेक्ट अनुपात बना रहता है। बाकी बॉक्स सफ़ेद या पारदर्शी रहता है।
- बॉक्स को छोटा किए बिना नतीजे को `maxSizeKb` के नीचे कंप्रेस करता है।

## उदाहरण अनुरोध {#example-request}

140 x 60 बॉक्स में एक पारदर्शी PNG, 10 KB से कम:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/signature-for-forms \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@signature-scan.jpg" \
  -F 'settings={"width": 140, "height": 60, "background": "transparent", "maxSizeKb": 10}'
```

## उदाहरण प्रतिक्रिया {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/signature-scan_signature.png",
  "originalSize": 1840000,
  "processedSize": 6800,
  "width": 140,
  "height": 60,
  "background": "transparent",
  "format": "png",
  "formatChanged": false,
  "maxSizeKb": 10,
  "byteSize": 6800,
  "trimmedTo": { "width": 812, "height": 304 }
}
```

- `trimmedTo` आउटपुट में फ़िट होने से पहले का स्याही बॉक्स बताता है।
- `formatChanged` तब `true` होता है जब पारदर्शी बैकग्राउंड के कारण JPEG अनुरोध को PNG में बदल दिया गया।

## नोट्स {#notes}

- अगर `threshold` पर कोई भी पिक्सेल पर्याप्त गहरा नहीं है, तो अनुरोध `NO_SIGNATURE_INK` के साथ विफल हो जाता है। थ्रेशोल्ड बढ़ाएँ या अधिक गहरा स्कैन अपलोड करें।
- अगर बॉक्स को छोटा किए बिना `maxSizeKb` के नीचे नहीं लाया जा सकता, तो अनुरोध `TARGET_SIZE_UNREACHABLE` के साथ विफल हो जाता है। `maxSizeKb` बढ़ाएँ या छोटा बॉक्स इस्तेमाल करें।
- `jpeg` अनुरोध, `background: "transparent"` के साथ, PNG लौटाता है और `formatChanged` को `true` पर सेट करता है।
