---
description: "Office फ़ाइलों से शीट और वर्कबुक सुरक्षा हटाएँ, या ज्ञात पासवर्ड से फ़ाइल डिक्रिप्ट करें।"
i18n_source_hash: bcf4e9fd1c0a
i18n_provenance: machine
i18n_output_hash: 1d95e4ed9dcb
i18n_hash_version: 2
---

# Office फ़ाइल अनलॉक करें {#unlock-office}

Excel फ़ाइल से शीट और वर्कबुक सुरक्षा हटाएँ, या पासवर्ड पता होने पर .xlsx, .docx या .pptx फ़ाइल डिक्रिप्ट करें।

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/files/unlock-office`

Office फ़ाइल और JSON फ़ील्ड के साथ multipart फ़ॉर्म डेटा स्वीकार करता है `settings` ।

## Parameters {#parameters}

| पैरामीटर | प्रकार | आवश्यक | डिफ़ॉल्ट | विवरण |
|-----------|------|----------|---------|-------------|
| password | string | No | - | एन्क्रिप्टेड फ़ाइल डिक्रिप्ट करने का पासवर्ड (1-256 अक्षर) |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/unlock-office \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@budget.xlsx" \
  -F 'settings={}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/budget_unlocked.xlsx",
  "originalSize": 18200,
  "processedSize": 18140
}
```

## Notes {#notes}

- शीट और वर्कबुक सुरक्षा एन्क्रिप्शन नहीं है। बिना पासवर्ड हटाने के लिए पासवर्ड खाली छोड़ें।
- खोलने के पासवर्ड से एन्क्रिप्टेड फ़ाइल के लिए वह पासवर्ड सेटिंग्स फ़ील्ड में डालें।
- केवल सुरक्षा तत्व हटाए जाते हैं। सेल मान, सूत्र, शैलियाँ और संबंध वैसे ही रहते हैं।
- गलत पासवर्ड 400 त्रुटि लौटाता है और कोई आउटपुट फ़ाइल नहीं बनती।
- पुरानी .xls, .doc और .ppt फ़ाइलें अलग बाइनरी फ़ॉर्मैट का उपयोग करती हैं और समर्थित नहीं हैं।
