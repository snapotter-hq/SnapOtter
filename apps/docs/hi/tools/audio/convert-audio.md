---
description: "MP3, WAV, OGG, FLAC, और M4A फ़ॉर्मैट के बीच audio रूपांतरित करें, या लक्ष्य फ़ाइल आकार तक।"
i18n_source_hash: 181f374ac8f1
i18n_provenance: human
i18n_output_hash: 212eee5fd387
i18n_hash_version: 2
---

# ऑडियो कन्वर्ट {#convert-audio}

audio फ़ाइलों को MP3, WAV, OGG, FLAC, और M4A सहित सामान्य फ़ॉर्मैट के बीच, कॉन्फ़िगर करने योग्य आउटपुट बिटरेट और सैंपल रेट के साथ बदलें, या लक्ष्य फ़ाइल आकार तक कंप्रेस करें ताकि परिणाम अपलोड सीमा में आ जाए।

## API एंडपॉइंट {#api-endpoint}

`POST /api/v1/tools/audio/convert-audio`

एक audio फ़ाइल और एक JSON `settings` फ़ील्ड के साथ multipart form data स्वीकार करता है।

## पैरामीटर {#parameters}

| पैरामीटर | प्रकार | आवश्यक | डिफ़ॉल्ट | विवरण |
|-----------|------|----------|---------|-------------|
| format | string | नहीं | `"mp3"` | आउटपुट फ़ॉर्मैट: `mp3`, `wav`, `ogg`, `flac`, `m4a` |
| mode | string | नहीं | `"bitrate"` | रूपांतरण मोड: `bitrate` या `targetSize` |
| bitrateKbps | integer | नहीं | `192` | kbps में आउटपुट बिटरेट (32 से 320)। mode `bitrate` होने पर उपयोग होता है |
| targetSizeKb | number | नहीं | - | KB में लक्ष्य फ़ाइल आकार (1 KB = 1000 बाइट)। mode `targetSize` होने पर आवश्यक। केवल `mp3` और `m4a` इसे पूरा कर सकते हैं |
| sampleRate | integer | नहीं | मूल रेट | Hz में आउटपुट सैंपल रेट: `8000`, `16000`, `22050`, `32000`, `44100`, `48000`, या `96000`। 96000 mp3 के अलावा अन्य फ़ॉर्मेट के लिए उपलब्ध है; mp3 अधिकतम 48000 तक जाता है। मूल रेट बनाए रखने के लिए छोड़ दें |

## उदाहरण अनुरोध {#example-request}

MP3 में 192 kbps पर बदलें:

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/convert-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.mp3" \
  -F 'settings={"format": "mp3", "bitrateKbps": 192, "sampleRate": 44100}'
```

5 MB लक्ष्य तक कंप्रेस करें:

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/convert-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.wav" \
  -F 'settings={"format": "mp3", "mode": "targetSize", "targetSizeKb": 5000}'
```

## उदाहरण प्रतिक्रिया {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/audio.mp3",
  "originalSize": 4500000,
  "processedSize": 2800000
}
```

## नोट्स {#notes}

- समर्थित इनपुट फ़ॉर्मैट में MP3, WAV, OGG, FLAC, AAC, M4A, WMA, AIFF, और OPUS शामिल हैं।
- Bitrate केवल lossy फ़ॉर्मैट (MP3, OGG, M4A) पर लागू होता है। WAV और FLAC जैसे lossless फ़ॉर्मैट इस सेटिंग को नज़रअंदाज़ करते हैं।
- MP3 आउटपुट 48000 Hz तक के सैंपल रेट का समर्थन करता है। 96000 Hz विकल्प केवल WAV, OGG, FLAC, और M4A पर लागू होता है।
- MP3 bitrate सैंपल रेट द्वारा सीमित होता है: 8000 Hz पर अधिकतम 64 kbps और 16000 या 22050 Hz पर 160 kbps। सीमा से ऊपर के अनुरोध चुपचाप कम किए जाने के बजाय अस्वीकार कर दिए जाते हैं।
- आउटपुट फ़ाइल नाम मूल नाम को नए एक्सटेंशन के साथ रखता है।
- `targetSize` mode में टूल लक्ष्य और audio की पहचानी गई अवधि से स्थिर बिटरेट निकालता है, ताकि आउटपुट लक्ष्य पर या उससे कम रहे। जॉब परिणाम में `targetKb`, `targetMet: true`, और चुना गया `bitrateKbps` जुड़ते हैं।
- लक्ष्य mode के लिए `mp3` या `m4a` आउटपुट आवश्यक है: ये स्थिर बिटरेट एन्कोडर हैं जिनका आकार बिटरेट के अनुसार होता है। `wav`, `flac`, और `ogg` को `AUDIO_TARGET_FORMAT_UNSUPPORTED` के साथ अस्वीकार किया जाता है।
- लक्ष्य mode कभी 32 kbps से नीचे नहीं जाता। उस सीमा पर क्लिप के लिए बहुत छोटा लक्ष्य `AUDIO_TARGET_UNREACHABLE` के साथ अस्वीकार होता है, और संदेश बताता है कि audio कितना छोटा हो सकता है। यदि अवधि पढ़ी नहीं जा सकती, तो अनुरोध `AUDIO_DURATION_UNKNOWN` के साथ विफल होता है।
- MP3 लक्ष्य mode में कम आउटपुट सैंपल रेट पर निकाला गया बिटरेट फ़ॉर्मैट की सीमा तक घटा दिया जाता है (8000 Hz पर 64 kbps, 16000 या 22050 Hz पर 160 kbps)। तब फ़ाइल केवल छोटी होती है।
