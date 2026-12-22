---
description: "नए बीच के फ़्रेम बनाकर वीडियो की फ़्रेम दर बढ़ाता है।"
i18n_source_hash: 2c574cf3a950
i18n_provenance: machine
i18n_output_hash: b5907a728f00
i18n_hash_version: 2
---

# वीडियो इंटरपोलेशन {#interpolate-video}

गति अनुमान के साथ नए बीच के फ़्रेम बनाकर वीडियो की फ़्रेम दर बढ़ाता है। 30 fps का क्लिप हर फ़्रेम दोहराने के बजाय असली 60 fps बन जाता है। यह CPU पर भारी है और [FPS बदलें](/hi/tools/video/change-fps) से बहुत धीमा है।

## API एंडपॉइंट {#api-endpoint}

`POST /api/v1/tools/video/interpolate-video`

वीडियो फ़ाइल और JSON `settings` फ़ील्ड के साथ multipart फ़ॉर्म डेटा स्वीकार करता है।

## पैरामीटर {#parameters}

| पैरामीटर | प्रकार | आवश्यक | डिफ़ॉल्ट | विवरण |
|-----------|------|----------|---------|-------------|
| mode | string | नहीं | `fps` | `fps` पूर्ण लक्ष्य दर सेट करता है। `multiplier` स्रोत दर को गुणा करता है |
| fps | number | नहीं | `60` | लक्ष्य फ़्रेम दर (1-240), जब `mode` का मान `fps` हो तब उपयोग होता है |
| multiplier | number | नहीं | `2` | स्रोत फ़्रेम दर गुणक, `2` या `4`, जब `mode` का मान `multiplier` हो तब उपयोग होता है |
| quality | string | नहीं | `standard` | `standard` या `high`। `high` गति खोज को चौड़ा करता है और काफ़ी अधिक CPU लेता है |

## उदाहरण अनुरोध {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/interpolate-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"mode": "multiplier", "multiplier": 2}'
```

## उदाहरण प्रतिक्रिया {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip_interpolated.mp4",
  "originalSize": 12500000,
  "processedSize": 18400000
}
```

## नोट्स {#notes}

- आउटपुट स्रोत का कंटेनर और ऑडियो रखता है। ऑडियो ट्रैक कॉपी होता है, इसलिए उसकी अवधि और सिंक नहीं बदलते।
- छिपाव और तेज़ कट के आसपास गति अनुमान कमज़ोर पड़ता है, जिससे किनारे धुँधले हो सकते हैं। `high` गुणवत्ता अधिक खोजती है पर इसे हटाती नहीं।
- गुणक के लिए पढ़ी जा सकने वाली स्रोत फ़्रेम दर चाहिए। बिना दर वाली या `0/0` दर वाली फ़ाइल 400 लौटाती है और लक्ष्य दर माँगती है।
- यह टूल लंबे जॉब के रूप में चलता है। दस मिनट का 1080p क्लिप 2x लक्ष्य पर कई मिनट ले सकता है।
