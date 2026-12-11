---
description: "CSV या JSON डेटा से बार, लाइन, या पाई चार्ट बनाएं।"
i18n_source_hash: 91941b1e86f7
i18n_provenance: machine
i18n_output_hash: c4527dc10477
i18n_hash_version: 2
---

# Chart Maker {#chart-maker}

CSV या JSON डेटा से बार, लाइन, या पाई चार्ट बनाएं। रेंडर किए गए चार्ट की एक PNG इमेज लौटाता है।

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/files/chart-maker`

एक CSV या JSON फ़ाइल और एक JSON `settings` फ़ील्ड के साथ multipart form data स्वीकार करता है।

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| kind | string | No | `"bar"` | चार्ट प्रकार: `bar`, `line`, `pie` |
| title | string | No | - | चार्ट शीर्षक (अधिकतम 120 वर्ण) |
| width | integer | No | `960` | पिक्सेल में चार्ट की चौड़ाई (320-2048) |
| height | integer | No | `540` | पिक्सेल में चार्ट की ऊंचाई (240-1536) |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/chart-maker \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@sales.csv" \
  -F 'settings={"kind": "line", "title": "Monthly Sales", "width": 960, "height": 540}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/sales_chart.png",
  "originalSize": 1024,
  "processedSize": 48500
}
```

## Notes {#notes}

- `.csv` या `.json` फ़ाइल अपलोड करें। डेटा फ़ॉर्मेट फ़ाइल की सामग्री से पढ़ा जाता है, इसलिए `.json` नाम वाली CSV फ़ाइल भी पढ़ी जाती है।
- मान कॉलम सबसे दायाँ कॉलम है जिसकी आधे से अधिक पंक्तियों में संख्याएँ हों। सबसे दाएँ वाला ऋणात्मक मानों वाला कॉलम छोड़ दिया जाता है, क्योंकि चार्ट मान ऋणात्मक नहीं हो सकते।
- लेबल कॉलम सबसे बायाँ कॉलम है जिसकी आधे से अधिक पंक्तियों में संख्याएँ नहीं हों।
- जब हर कॉलम संख्यात्मक हो, तो पहला कॉलम लेबल के लिए और अंतिम कॉलम मानों के लिए उपयोग होता है।
- संख्याओं का एकल कॉलम 1, 2, 3 क्रमांकित पंक्तियों के साथ चार्ट होता है।
- पहली पंक्ति को हेडर तब माना जाता है जब उसका कोई भी सेल संख्या न हो।
- JSON इनपुट ऑब्जेक्ट्स का एक ऐरे हो सकता है (`label` और `value` मौजूद होने पर, अन्यथा कॉलम CSV की तरह पहचाने जाते हैं), नाम से संख्या वाला ऑब्जेक्ट, या एक प्रॉपर्टी में लिपटा हुआ ऐरे जैसे `{"data": [...]}`।
- प्रदर्शन के लिए लिखी गई संख्याएँ, जैसे `"1,200"` और `$40`, संख्याओं के रूप में पढ़ी जाती हैं।
- डिफ़ॉल्ट रूप से अधिकतम 100 डेटा पॉइंट, `MAX_CHART_DATA_POINTS` से बढ़ाए जा सकते हैं (0 सीमा हटाता है)। सभी मान शून्य या उससे अधिक होने चाहिए।
- इनपुट फ़ॉर्मेट की परवाह किए बिना आउटपुट हमेशा एक PNG इमेज होता है।
