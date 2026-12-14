---
description: "Word डॉक्यूमेंट को Markdown में बदलें, छवियाँ media फ़ोल्डर में रखी जाती हैं।"
i18n_source_hash: 5914acfdd8cd
i18n_provenance: human
i18n_output_hash: d3ea2d7c5f5c
i18n_hash_version: 2
---

# Word से Markdown {#word-to-markdown}

Word डॉक्यूमेंट (DOCX) को Markdown में बदलें, जिसे आप विकी, डॉक्स साइट या Git रिपॉज़िटरी में रख सकते हैं।

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/files/docx-to-markdown`

`.docx` फ़ाइल के साथ multipart फ़ॉर्म डेटा स्वीकार करता है।

## Parameters {#parameters}

इस टूल में कोई कॉन्फ़िगर करने योग्य पैरामीटर नहीं है। Word डॉक्यूमेंट अपलोड करें और Markdown पाएँ।

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/docx-to-markdown \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@report.docx"
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/report.zip",
  "originalSize": 240000,
  "processedSize": 118000
}
```

## आपको क्या मिलता है {#what-you-get-back}

बिना छवि वाला डॉक्यूमेंट एक ही `.md` फ़ाइल में मिलता है। छवियों वाला डॉक्यूमेंट `.zip` में मिलता है जिसमें `<name>.md` और `media/` फ़ोल्डर होता है। Markdown में छवि लिंक सापेक्ष हैं, इसलिए फ़ोल्डर को फ़ाइल के पास रखें।

शीर्षक, सूचियाँ, बोल्ड, इटैलिक, लिंक, कोड ब्लॉक और तालिकाएँ Markdown में बदल जाती हैं। रूपांतरण सर्वर पर Pandoc में चलता है।

## Notes {#notes}

- स्वीकृत इनपुट फ़ॉर्मेट: `.docx`।
- खराब या अपठनीय DOCX को खाली फ़ाइल लौटाने के बजाय `400` और कोड `DOCUMENT_UNREADABLE` के साथ अस्वीकार किया जाता है।
- वापसी के लिए, [Markdown से Word](./markdown-to-docx) `.md` फ़ाइलें पढ़ता है।
- [PDF से Markdown](../pdf/pdf-to-markdown) PDF के लिए वही काम करता है।
