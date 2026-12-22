---
description: "ब्राउज़र में या API के ज़रिए PDF संपादित करें: टेक्स्ट बदलें, एनोटेट करें, फ़ॉर्म भरें, हस्ताक्षर करें, redact करें और पृष्ठों को नए क्रम में लगाएँ।"
i18n_source_hash: 0d4cfb7c3b69
i18n_provenance: machine
i18n_output_hash: 44aa4321848d
i18n_hash_version: 2
---

# PDF Editor {#edit-pdf}

एक पूर्ण PDF संपादक। वेब ऐप में यह `/pdf-editor` पर खुलता है और इसमें मौजूदा टेक्स्ट का संपादन, टेक्स्ट और इमेज जोड़ना, एनोटेशन और टिप्पणियाँ, फ़ॉर्म भरना और फ़ॉर्म बनाना, विज़ुअल और सर्टिफ़िकेट हस्ताक्षर, redaction, पृष्ठ प्रबंधन, बुकमार्क, मेटाडेटा, हेडर, फ़ुटर, Bates नंबर, वॉटरमार्क, एक्सपोर्ट विकल्प और दो PDF की तुलना शामिल है। हर सुविधा, कीबोर्ड शॉर्टकट और सीमाओं के लिए [PDF Editor गाइड](/hi/guide/pdf-editor) देखें।

हर सेव सर्वर पर एक edit document से बनाया जाता है, इसलिए डाउनलोड होने वाली PDF कभी ब्राउज़र से नहीं आती।

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/pdf/edit-pdf`

multipart form data स्वीकार करता है। यह एक कस्टम रूट है: संपादन मानक `settings` फ़ील्ड की जगह `ops` JSON फ़ील्ड में जाते हैं।

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| ops | JSON string या file part | Yes | - | edit document (version 1)। यह 1 MB से बड़ा हो तो इसे file part के रूप में भेजें |
| sessionId | string | `sessionId` या `file` में से एक | - | `POST /api/v1/tools/pdf/edit-pdf/session` से बनाया गया editor session |
| file | file | `sessionId` या `file` में से एक | - | बिना session के एक बार के संपादन के लिए PDF। जिन संपादनों में जोड़ी गई इमेज, PDF या सर्टिफ़िकेट चाहिए, उनके लिए session ज़रूरी है |
| password | string | No | - | एन्क्रिप्टेड `file` का open पासवर्ड |
| clientJobId | string | No | - | SSE से प्रगति ट्रैक करने के लिए वैकल्पिक ID |
| fileId | string | No | - | संपादित परिणाम सहेजने के लिए वैकल्पिक फ़ाइल लाइब्रेरी ID |
| saveMode | string | No | - | `new` या `overwrite`, `fileId` के साथ उपयोग होता है |

session रूट, पूरा edit document स्कीमा और एक उदाहरण [REST API संदर्भ](/hi/api/rest#pdf-editor) में हैं।

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/edit-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'ops={"version":1,"pages":[{"id":"p1","kind":"source","source":"base","index":0,"rotate":0}],"objects":[],"document":{},"export":{}}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract.pdf",
  "originalSize": 245000,
  "processedSize": 251000,
  "warnings": [],
  "replaceSkipped": 0,
  "readOnlyFilled": []
}
```

जो सेव सिंक्रोनस प्रतीक्षा अवधि के भीतर पूरा नहीं हो पाता, वह `202` के साथ `jobId` और `progressUrl` लौटाता है। `/api/v1/jobs/<jobId>/progress` से जुड़ें और वही फ़ील्ड पूर्णता परिणाम में पढ़ें।

## Notes {#notes}

- स्वीकृत इनपुट फ़ॉर्मेट: `.pdf`।
- `warnings` उन चीज़ों की सूची देता है जो सेव ठीक-ठीक नहीं कर सका, जैसे फ़ॉन्ट का विकल्प लेना या पहले से मौजूद कोई डिजिटल हस्ताक्षर जिसे संपादन अमान्य कर देते हैं। हर एक में `code`, उससे जुड़ा `objectId` और एक संदेश होता है।
- सीमाएँ (पृष्ठ, ऑब्जेक्ट, edit document का आकार, जोड़ी गई फ़ाइलें, खुले session) [Configuration](/hi/guide/configuration#processing-limits) में दिए `PDF_EDITOR_*` variables से आती हैं।
