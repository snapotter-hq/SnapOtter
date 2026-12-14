---
description: "स्थानीय BLIP मॉडल से छवि के लिए एक वाक्य का ऑल्ट टेक्स्ट बनाएँ।"
i18n_source_hash: 6f7fa36535d1
i18n_provenance: machine
i18n_output_hash: af9a852b18fa
i18n_hash_version: 2
---

# एआई ऑल्ट टेक्स्ट {#ai-alt-text}

छवि को एक वाक्य में बताएँ जिसे आप `alt` विशेषता में चिपका सकें। कैप्शन आपके सर्वर पर स्थानीय Salesforce BLIP मॉडल से बनता है, इसलिए छवि आपका नेटवर्क नहीं छोड़ती।

## API एंडपॉइंट {#api-endpoint}

`POST /api/v1/tools/image/alt-text`

एक छवि और वैकल्पिक `settings` JSON स्ट्रिंग के साथ multipart फ़ॉर्म डेटा स्वीकार करता है।

## पैरामीटर {#parameters}

| सेटिंग | मान | डिफ़ॉल्ट | प्रभाव |
|---------|-----|----------|--------|
| `length` | `short`, `medium`, `detailed` | `short` | कैप्शन को लगभग 80, 140 या 220 वर्णों तक सीमित करता है। |
| `style` | `neutral`, `descriptive` | `neutral` | तटस्थ सरल विवरण देता है। वर्णनात्मक अधिक पूरा दृश्य माँगता है। |

## उदाहरण अनुरोध {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/alt-text \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"length":"short","style":"neutral"}'
```

## आपको क्या मिलता है {#what-you-get-back}

परिणाम कैप्शन वाली सादी `.txt` फ़ाइल है। जॉब परिणाम में `caption`, `length`, `style` और `truncated` फ़ील्ड भी होते हैं।

## नोट्स {#notes}

- कैप्शन मॉडल से बनते हैं। प्रकाशित करने से पहले पाठ की समीक्षा करें और संपादित करें।
- इसके लिए `blip-image-captioning` फ़ीचर बंडल आवश्यक है। इसके बिना रूट `409 FEATURE_NOT_INSTALLED` लौटाता है।
- पहला अनुरोध मॉडल लोड करता है और अधिक समय ले सकता है।
- एनिमेटेड छवियों का वर्णन उनके पहले फ़्रेम से होता है।
