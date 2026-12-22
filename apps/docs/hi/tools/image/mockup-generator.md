---
description: "पर्सपेक्टिव वार्प के साथ किसी डिज़ाइन को फ़ोन, लैपटॉप, पोस्टर, मग या टी-शर्ट टेम्पलेट पर, या अपनी टेम्पलेट इमेज पर रखें।"
i18n_source_hash: fd56c74fd8d0
i18n_provenance: machine
i18n_output_hash: 22d81b699e01
i18n_hash_version: 2
---

# मॉकअप जनरेटर {#mockup-generator}

किसी डिज़ाइन को प्रोडक्ट टेम्पलेट पर रखें। डिज़ाइन को पर्सपेक्टिव ट्रांसफ़ॉर्म के साथ टेम्पलेट की स्क्रीन या प्रिंट एरिया पर वार्प किया जाता है, फिर वैकल्पिक छाया और पृष्ठभूमि के साथ संयोजित किया जाता है। बिल्ट-इन टेम्पलेट में फ़ोन, टैबलेट, लैपटॉप, एक मॉनिटर, पोस्टर, एक मग और एक टी-शर्ट शामिल हैं। कस्टम मोड आपकी अपनी टेम्पलेट इमेज और प्रिंट एरिया के चारों कोने लेता है।

## API एंडपॉइंट {#api-endpoint}

`POST /api/v1/tools/image/mockup-generator`

एक इमेज फ़ाइल (डिज़ाइन) और JSON `settings` फ़ील्ड के साथ multipart फ़ॉर्म डेटा स्वीकार करता है। कस्टम मोड में दो इमेज फ़ाइलें भेजें: पहले डिज़ाइन, फिर आपकी टेम्पलेट इमेज।

## पैरामीटर {#parameters}

| पैरामीटर | प्रकार | आवश्यक | डिफ़ॉल्ट | विवरण |
|-----------|-----------|-----------|-----------|-----------|
| template | string | नहीं | `"iphone"` | बिल्ट-इन टेम्पलेट आईडी, या `"custom"` |
| customCorners | array | नहीं | 10% इनसेट आयत | चार `{x, y}` बिंदु, प्रत्येक 0-1, टेम्पलेट इमेज के अंशों के रूप में, ऊपर-बाएँ से घड़ी की दिशा में। केवल कस्टम मोड में |
| fit | string | नहीं | `"cover"` | डिज़ाइन प्रिंट एरिया को कैसे भरता है: `cover`, `contain` या `stretch` |
| backgroundType | string | नहीं | `"transparent"` | `transparent`, `solid`, `linear-gradient` या `radial-gradient` |
| backgroundColor | string | नहीं | `"#f3f4f6"` | ठोस पृष्ठभूमि के लिए Hex रंग |
| gradientStops | array | नहीं | बैंगनी ग्रेडिएंट | दो या अधिक `{color, position}` स्टॉप (position 0-100) |
| gradientAngle | number | नहीं | `135` | रैखिक ग्रेडिएंट कोण (0-360) |
| padding | integer | नहीं | `0` | मॉकअप के चारों ओर पिक्सेल में जगह (0-256) |
| shadowPreset | string | नहीं | `"none"` | `none`, `subtle`, `medium` या `dramatic` |
| outputFormat | string | नहीं | `"png"` | `png`, `jpeg` या `webp` |

बिल्ट-इन टेम्पलेट आईडी: `iphone`, `iphone-dark`, `ipad`, `ipad-dark`, `macbook`, `macbook-dark`, `phone-tilted`, `monitor`, `poster-frame`, `poster-angled`, `mug`, `tshirt`।

## उदाहरण अनुरोध {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/mockup-generator \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@design.png" \
  -F 'settings={"template": "phone-tilted", "backgroundType": "solid", "padding": 48, "shadowPreset": "medium"}'
```

कस्टम टेम्पलेट:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/mockup-generator \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@design.png" \
  -F "file=@my-template.jpg" \
  -F 'settings={"template": "custom", "customCorners": [{"x":0.2,"y":0.25},{"x":0.78,"y":0.22},{"x":0.8,"y":0.7},{"x":0.19,"y":0.72}]}'
```

## उदाहरण प्रतिक्रिया {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/design-mockup.png",
  "originalSize": 48000,
  "processedSize": 210000,
  "template": "phone-tilted",
  "width": 1600,
  "height": 1600,
  "designCorners": [
    { "x": 470, "y": 300 },
    { "x": 970, "y": 240 },
    { "x": 1030, "y": 1200 },
    { "x": 420, "y": 1270 }
  ]
}
```

## नोट्स {#notes}

- `designCorners` पैडिंग और छाया लागू होने के बाद, आउटपुट में डिज़ाइन के चारों कोनों की पिक्सेल स्थिति देता है (ऊपर-बाएँ, ऊपर-दाएँ, नीचे-दाएँ, नीचे-बाएँ)।
- चारों कस्टम कोने उसी क्रम में उत्तल आकार बनाने चाहिए। बो-टाई या अवतल आकार को 400 के साथ अस्वीकार कर दिया जाता है।
- मग और टी-शर्ट टेम्पलेट हल्की शेडिंग के साथ समतल प्रिंट एरिया का उपयोग करते हैं। डिज़ाइन मग की वक्रता पर नहीं लिपटता।
- `contain` के साथ, डिवाइस स्क्रीन का कोई भी खुला हिस्सा काला रहता है और प्रिंट एरिया का कोई भी खुला हिस्सा प्रोडक्ट दिखाता है।
- आउटपुट आकार टेम्पलेट (या आपकी टेम्पलेट इमेज) के साथ पैडिंग और छाया के अनुसार तय होता है, और उस पर Resize जैसी ही आउटपुट सीमाएँ लागू होती हैं।
