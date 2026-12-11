---
description: "किसी इमेज का प्रिंट रेज़ोल्यूशन (DPI) सेट या जाँचें।"
i18n_source_hash: 4c0dd13b499a
i18n_provenance: machine
i18n_output_hash: 0bddf969a10a
i18n_hash_version: 2
---

# इमेज DPI सेट करें {#image-dpi}

इमेज में संग्रहीत प्रिंट रेज़ोल्यूशन सेट करें, या उसके पिक्सेल को रीसैंपल करें ताकि नए रेज़ोल्यूशन पर भी उसका भौतिक आकार वही रहे। प्रतिक्रिया में वह डेंसिटी भी बताई जाती है जो बदलाव से पहले फ़ाइल में थी।

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/image/image-dpi`

एक इमेज फ़ाइल और एक JSON `settings` फ़ील्ड के साथ multipart form data स्वीकार करता है।

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| dpi | integer | No | `300` | डॉट्स प्रति इंच में प्रिंट रेज़ोल्यूशन (1-2400) |
| mode | string | No | `"metadataOnly"` | `metadataOnly` केवल टैग बदलता है; `resample` पिक्सेल को स्केल करता है ताकि प्रिंट आकार वही रहे |

### Modes {#modes}

- `metadataOnly` एक नया डेंसिटी टैग लिखता है और किसी भी पिक्सेल को नहीं छूता। प्रिंट आकार बदलता है, पिक्सेल की संख्या नहीं।
- `resample` नए रेज़ोल्यूशन पर भौतिक आकार बनाए रखने के लिए पिक्सेल को स्केल करता है। अगर इनपुट में डेंसिटी नहीं है, तो बनाए रखने के लिए कोई भौतिक आकार नहीं है, इसलिए टूल रीसैंपल किए बिना टैग लिख देता है।

72 DPI टैग वाली 3000 x 2000 की JPEG 41.7 x 27.8 इंच पर प्रिंट होती है। उसे 300 DPI पर रीसैंपल करने के लिए 12,500 x 8,333 पिक्सेल चाहिए, जो 67,108,864 पिक्सेल की सीमा से ऊपर है, इसलिए काम की दिशा नीचे की ओर है। उसी फ़ाइल को 36 DPI पर रीसैंपल करने से 1,500 x 1,000 पिक्सेल मिलते हैं और प्रिंट आकार वही रहता है।

PNG, JPEG और TIFF डेंसिटी संग्रहीत करते हैं। WebP, GIF, AVIF और JXL यह मान चुपचाप छोड़ देते हैं, इसलिए टूल उन्हें `DPI_UNSUPPORTED_FORMAT` के साथ अस्वीकार करता है।

मल्टी-पेज TIFF `metadataOnly` मोड में हर पेज को बनाए रखता है। पेज स्टैक के लिए `resample` अस्वीकार कर दिया जाता है क्योंकि डेंसिटी टैग वैश्विक होता है, और अनुरोध `INVALID_SETTINGS` के साथ विफल हो जाता है।

एनिमेटेड APNG अस्वीकार कर दिया जाता है क्योंकि उसकी डेंसिटी बदलने से एनिमेशन एक फ़्रेम में समतल हो जाएगा। पहले उसे स्थिर PNG में बदलें।

## Example Request {#example-request}

पिक्सेल को छुए बिना टैग को 300 DPI पर सेट करें:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/image-dpi \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"dpi": 300, "mode": "metadataOnly"}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 2460000,
  "inputDpi": 72,
  "dpi": 300,
  "resampled": false,
  "width": 3000,
  "height": 2000,
  "sourceWidth": 3000,
  "sourceHeight": 2000
}
```

- `inputDpi` तब `null` होता है जब इनपुट में कोई डेंसिटी नहीं थी।
- `resampled` केवल तब `true` होता है जब `mode` `resample` था और पिक्सेल स्केल किए गए।

## Notes {#notes}

- `metadataOnly` सुरक्षित डिफ़ॉल्ट है: यह कभी पिक्सेल नहीं बदलता और इमेज को दोबारा कंप्रेस नहीं करता।
- रीसैंपलिंग प्रति भुजा 16,383 पिक्सेल की सीमा और आउटपुट पिक्सेल सीमा का भी पालन करती है, और जब स्केल की गई इमेज इनमें से किसी को पार करे तो `RESULT_TOO_LARGE` के साथ विफल हो जाती है।
- अधिकतम डेंसिटी 2400 DPI है।
- आउटपुट इनपुट का फ़ॉर्मैट बनाए रखता है।
