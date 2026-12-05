---
description: "लाउडनेस को स्ट्रीमिंग और पॉडकास्ट के लिए -16 LUFS तक समान करें (EBU R128 लाउडनेस माप)।"
i18n_source_hash: a0f66bd9bdbe
i18n_provenance: human
i18n_output_hash: c4131179fafc
---

# Normalize Audio {#normalize-audio}

EBU R128 नॉर्मलाइज़ेशन का उपयोग करके ऑडियो लाउडनेस को -16 LUFS तक समान करें, जो स्ट्रीमिंग और पॉडकास्ट के लिए लक्ष्य है।

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/audio/normalize-audio`

एक audio फ़ाइल और एक JSON `settings` फ़ील्ड के साथ multipart form data स्वीकार करता है।

## Parameters {#parameters}

इस टूल में कोई कॉन्फ़िगर करने योग्य पैरामीटर नहीं है। यह -16 LUFS पर EBU R128 लाउडनेस नॉर्मलाइज़ेशन स्वचालित रूप से लागू करता है।

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/normalize-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.mp3"
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/audio.mp3",
  "originalSize": 4500000,
  "processedSize": 4500000
}
```

## Notes {#notes}

- EBU R128 लाउडनेस माप का उपयोग करता है, स्ट्रीमिंग और पॉडकास्ट के लिए -16 LUFS को लक्षित करता है।
- पॉडकास्ट, ऑडियोबुक और अन्य स्ट्रीमिंग कंटेंट के लिए आदर्श जहाँ सुसंगत लाउडनेस महत्वपूर्ण है।
- स्रोत सैंपल रेट आउटपुट में संरक्षित रहता है।
- आउटपुट आमतौर पर इनपुट container रखता है। AAC इनपुट M4A के रूप में लिखा जाता है, और असमर्थित डिकोड-ओनली इनपुट MP3 पर वापस चले जाते हैं।
