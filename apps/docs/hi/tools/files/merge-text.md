---
description: "अपनी चुनी हुई क्रम में कई टेक्स्ट, Markdown या ईमेल फ़ाइलों को एक में जोड़ें।"
i18n_source_hash: 8d6dfe233283
i18n_provenance: machine
i18n_output_hash: 0efc4d462c77
i18n_hash_version: 2
---

# टेक्स्ट फ़ाइलें मर्ज {#merge-text}

कई टेक्स्ट, Markdown या ईमेल फ़ाइलों को एक ही फ़ाइल में जोड़ें। फ़ाइलें अपलोड के क्रम में जोड़ी जाती हैं, इसलिए क्रम महत्वपूर्ण होने पर चलाने से पहले फ़ाइल सूची में उन्हें फिर से क्रमबद्ध करें।

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/files/merge-text`

दो या अधिक टेक्स्ट फ़ाइलों और वैकल्पिक `settings` JSON स्ट्रिंग वाला multipart फ़ॉर्म डेटा स्वीकार करता है।

## Parameters {#parameters}

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `separator` | string | `"blank-line"` | फ़ाइलों के बीच क्या रखा जाए: `"blank-line"`, `"rule"` (`---` पंक्ति) या `"filename-heading"` (हर फ़ाइल का नाम शीर्षक के रूप में) |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/merge-text \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@chapter-1.md" \
  -F "file=@chapter-2.md" \
  -F 'settings={"separator":"filename-heading"}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/merged.md",
  "originalSize": 8200,
  "processedSize": 8240
}
```

## Notes {#notes}

- `.txt`, `.md`, `.markdown`, `.csv`, `.log` और `.eml` फ़ाइलें स्वीकार करता है, प्रति अनुरोध 2 से 50 के बीच।
- हर टेक्स्ट फ़ाइल UTF-8 टेक्स्ट होनी चाहिए। बाइनरी या गैर-UTF-8 टेक्स्ट फ़ाइल अस्वीकार कर दी जाती है और त्रुटि में उसका नाम दिखता है।
- हर `.eml` फ़ाइल जोड़ने से पहले सपाट की जाती है: केवल वे हेडर रखने वाला एक छोटा `From`, `To`, `Date` और `Subject` ब्लॉक जो संदेश में हैं, अटैचमेंट होने पर उनके फ़ाइल नाम वाली `Attachments` पंक्ति, और फिर संदेश का मुख्य भाग। अटैचमेंट की सामग्री शामिल नहीं की जाती।
- ईमेल का `text/plain` भाग प्राथमिकता लेता है; केवल HTML वाला संदेश पढ़ने योग्य टेक्स्ट में बदल दिया जाता है। जिस `.eml` को पढ़ा नहीं जा सकता वह अस्वीकार कर दिया जाता है और त्रुटि में उसका नाम दिखता है।
- जब सभी इनपुट का एक्सटेंशन समान हो, तो आउटपुट उसे बनाए रखता है (`merged.md`, `merged.log`)। मिश्रित इनपुट और `.eml` वाला कोई भी अपलोड `merged.txt` बनाते हैं।
- `filename-heading` के साथ, Markdown आउटपुट `# name.md` शीर्षकों का उपयोग करता है; सादा टेक्स्ट आउटपुट `==> name.txt <==` मार्कर पंक्तियों का उपयोग करता है।
- हर फ़ाइल के अंत की खाली पंक्तियाँ हटा दी जाती हैं ताकि विभाजक दस्तावेज़ों के बीच साफ़ बैठे। शुरुआती बाइट-ऑर्डर मार्क हटा दिया जाता है।
- CSV फ़ाइलें सादे टेक्स्ट के रूप में जोड़ी जाती हैं। एक ही हेडर पंक्ति के साथ तालिकाओं को मिलाने के लिए [Merge CSVs](./merge-csvs) का उपयोग करें।
