---
description: "Demucs से किसी गाने को वोकल्स, ड्रम्स, बास और अन्य स्टेम में बाँटें, ZIP में अलग-अलग फ़ाइलों के रूप में।"
i18n_source_hash: 8b70b6e6b39f
i18n_provenance: machine
i18n_output_hash: 2b53c621c1e9
i18n_hash_version: 2
---

# स्टेम अलग करना {#stem-separation}

किसी गाने को ऐसे स्टेम में बाँटें जिन्हें आप रीमिक्स कर सकें, सैंपल कर सकें या जिनके ऊपर गा सकें। दो-स्टेम मोड वोकल्स और बाकी सब कुछ देता है (एक अकापेला और एक इंस्ट्रुमेंटल)। चार-स्टेम मोड ड्रम्स, बास, अन्य और वोकल्स देता है। यह अलगाव आपके सर्वर पर Demucs से चलता है, इसलिए ट्रैक आपके नेटवर्क से बाहर नहीं जाता।

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/audio/stem-separation`

एक ऑडियो फ़ाइल और वैकल्पिक `settings` JSON स्ट्रिंग के साथ multipart form data स्वीकार करता है।

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| mode | string | No | `"two-stem"` | `two-stem` `vocals` और `accompaniment` लौटाता है। `four-stem` `drums`, `bass`, `other` और `vocals` लौटाता है। |
| model | string | No | `"htdemucs"` | `htdemucs` मानक मॉडल है। `htdemucs_ft` चार फ़ाइन-ट्यून किए गए मॉडल चलाता है, लगभग चार गुना समय लेता है, और थोड़ा अधिक साफ़ अलग करता है। |
| outputFormat | string | No | `"mp3"` | हर स्टेम का फ़ॉर्मैट: `mp3` (320 kbps), `wav` (16-बिट) या `flac` (16-बिट)। |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/stem-separation \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@song.mp3" \
  -F 'settings={"mode": "four-stem", "outputFormat": "wav"}'
```

## Example Response {#example-response}

यह एक async टूल है। API तुरंत `202 Accepted` लौटाता है:

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

`GET /api/v1/jobs/{jobId}/progress` पर SSE के ज़रिए प्रगति देखें। जॉब पूरा होने पर SSE स्ट्रीम `downloadUrl` के साथ अंतिम परिणाम देती है। डाउनलोड `<file>_stems.zip` नाम की ZIP है जिसमें हर स्टेम की एक फ़ाइल होती है, जैसे `song_vocals.wav` और `song_drums.wav`। जॉब परिणाम `resultPayload.stems` में स्टेम के नाम सूचीबद्ध करता है।

## Notes {#notes}

- इसके लिए **stem-separation** फ़ीचर बंडल इंस्टॉल होना ज़रूरी है। बंडल उपलब्ध न होने पर यह कोड `FEATURE_NOT_INSTALLED`, छूटे हुए `feature`, `featureName` और `estimatedSize` के साथ `409` लौटाता है। बंडल लगभग 2-3 GB का है और इसमें दोनों मॉडल के वेट शामिल हैं, इसलिए अनुरोध के समय कुछ डाउनलोड नहीं होता।
- CPU पर अलगाव धीमा है: गाने की लंबाई से कई गुना समय की उम्मीद रखें, और `htdemucs_ft` के साथ उससे लगभग चार गुना। NVIDIA GPU इसे काफ़ी तेज़ कर देता है।
- सर्वर जिस भी इनपुट को डिकोड कर सकता है, वह काम करता है। अलग करने की प्रक्रिया खुद 44.1 kHz स्टीरियो पर चलती है, इसलिए मोनो स्रोत से हर स्टेम के लिए दो समान चैनल बनते हैं। इसके बाद हर स्टेम को स्रोत की सैंपल दर पर वापस रीसैंपल किया जाता है (MP3 स्टेम अधिकतम 48 kHz तक जाते हैं)।
- `STEM_MAX_DURATION_S` (डिफ़ॉल्ट रूप से 20 मिनट) से लंबे ट्रैक पर `400` मिलता है, क्योंकि मॉडल पूरे ट्रैक को मेमोरी में कई बार रखता है। इसे तभी बढ़ाएँ, या सीमा हटाने के लिए 0 पर सेट करें, जब कंटेनर के पास पर्याप्त मेमोरी हो।
- किसी स्टेम में दूसरे वाद्यों के हल्के निशान रह सकते हैं। यह मॉडल के काम करने का तरीका है, फ़ाइल की खराबी नहीं।
- स्टेम अलगाव हमेशा लोकल AI साइडकार पर चलता है और किसी रिमोट AI वर्कर को नहीं सौंपा जाता।
