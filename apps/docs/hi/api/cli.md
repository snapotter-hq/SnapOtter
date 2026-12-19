---
description: "सेल्फ-होस्टेड SnapOtter सर्वर के लिए कमांड-लाइन क्लाइंट। इंस्टॉलेशन, कॉन्फ़िगरेशन, कमांड, JSON मोड और एग्ज़िट कोड।"
i18n_source_hash: 1fd73e07cab0
i18n_provenance: machine
i18n_output_hash: 3121c21154c1
i18n_hash_version: 2
---

# SnapOtter CLI {#snapotter-cli}

सेल्फ-होस्टेड SnapOtter सर्वर के लिए कमांड-लाइन क्लाइंट। यह किसी टूल पर फ़ाइल अपलोड करता है, जॉब को ट्रैक करता है (सिंक `200` या कतार में `202`), और परिणाम सहेजता है, ताकि स्क्रिप्ट और CI जॉब को curl से multipart अनुरोध न बनाने पड़ें।

CLI सार्वजनिक API के ऊपर एक हल्का क्लाइंट है। इसमें इमेज, मीडिया या दस्तावेज़ इंजन शामिल नहीं हैं।

## इंस्टॉल करना {#install}

यह पैकेज npm पर प्रकाशित नहीं है। इसे किसी चेकआउट से चलाएँ, या बिल्ड करने के बाद लिंक करें।

```bash
pnpm install

# Run from the checkout without building
pnpm cli --help

# Or build and link the binary
pnpm --filter @snapotter/cli build
cd packages/cli
pnpm link --global
snapotter --help
```

Node 22.22 या नया आवश्यक है।

## कॉन्फ़िगर करना {#configure}

SnapOtter में Settings > API Keys के तहत एक API कुंजी बनाएँ। `POST /api/auth/login` से मिला सेशन टोकन भी काम करता है।

```bash
snapotter config set --url http://localhost:1349 --api-key si_...
snapotter config show
```

फ़ाइल `0600` अनुमतियों के साथ `~/.config/snapotter/config.json` में लिखी जाती है। Windows पर यह `XDG_CONFIG_HOME` या `%USERPROFILE%\.config` का पालन करती है। स्थान बदलने के लिए `--config` या `SNAPOTTER_CONFIG` का उपयोग करें।

फ़्लैग एनवायरनमेंट पर प्राथमिकता रखते हैं, और एनवायरनमेंट फ़ाइल पर:

| सेटिंग | फ़्लैग | एनवायरनमेंट |
|---|---|---|
| सर्वर URL | `--url` | `SNAPOTTER_URL` |
| API कुंजी | `--api-key` | `SNAPOTTER_API_KEY` |

CI रन कॉन्फ़िग फ़ाइल को पूरी तरह छोड़ सकते हैं:

```bash
SNAPOTTER_URL=https://snapotter.example.com \
SNAPOTTER_API_KEY=si_... \
  snapotter resize photo.jpg -s '{"width":800}'
```

## उपयोग {#use}

```bash
snapotter resize photo.jpg -s '{"width":800}'
snapotter run compress photo.jpg -s '{"quality":80}' -o small.jpg
snapotter run compress photo.jpg -s @settings.json
snapotter tools --section image
```

टूल id स्वयं भी कमांड हो सकता है, इसलिए `snapotter resize photo.jpg` और `snapotter run resize photo.jpg` एक ही हैं।

सेटिंग्स एक ही JSON ऑब्जेक्ट होती हैं, इनलाइन या `@file` के रूप में। `snapotter tools` उन id की सूची दिखाता है जिन्हें यह बिल्ड जानता है। अगर CLI सर्वर से पुराना है, तो `--path image/new-tool` के साथ सीधा पाथ दें।

`-o` के बिना परिणाम मौजूदा डायरेक्टरी में सर्वर द्वारा चुने गए फ़ाइल नाम से सहेजा जाता है। मौजूदा फ़ाइल तब तक ओवरराइट नहीं होती जब तक `--force` न दिया जाए।

प्रगति stderr पर जाती है। सफल होने पर stdout में केवल सहेजी गई फ़ाइल का पूर्ण पाथ होता है, इसलिए `out=$(snapotter resize photo.jpg -s '{"width":100}')` काम करता है।

### पाइपलाइन {#pipelines}

API का पाइपलाइन एंडपॉइंट वही अपलोड लेता है, इसलिए `run` उसे चला सकता है:

```bash
snapotter run --pipeline @pipeline.json photo.jpg
```

```json
{ "steps": [ { "toolId": "resize", "settings": { "width": 1200 } } ] }
```

### कतार में जॉब {#queued-jobs}

लंबे टूल, और कोई भी टूल जिसकी सिंक विंडो समाप्त हो जाए, `202` लौटाते हैं। CLI जॉब पूरा होने तक `GET /api/v1/jobs/:jobId` को पोल करता है। इस प्रतीक्षा की सीमा के लिए `--timeout` (डिफ़ॉल्ट 300 सेकंड) और हर HTTP अनुरोध के लिए `--request-timeout` (डिफ़ॉल्ट 120 सेकंड) का उपयोग करें।

प्रतीक्षा का समय समाप्त होने पर भी जॉब चल रहा हो सकता है। त्रुटि में जॉब id होता है:

```bash
snapotter job 6f1c8a52-... --wait -o result.png
snapotter job 6f1c8a52-... --json
```

### JSON मोड {#json-mode}

`--json` stdout पर एक ही ऑब्जेक्ट प्रिंट करता है और प्रगति को छिपाता है। त्रुटियाँ भी JSON के रूप में लौटती हैं, जिनमें एग्ज़िट कोड शामिल होता है।

```bash
snapotter run resize photo.jpg --json | jq -r .output
```

सफलता का स्वरूप:

```json
{
  "jobId": "6f1c8a52-...",
  "status": "completed",
  "output": "/abs/path/photo.png",
  "bytes": 48120,
  "downloadUrl": "/api/v1/download/6f1c8a52-.../photo.png",
  "warnings": null,
  "result": { "originalSize": 91234, "processedSize": 48120 }
}
```

त्रुटि का स्वरूप:

```json
{ "error": { "message": "Authentication required", "exitCode": 4, "status": 401 } }
```

## एग्ज़िट कोड {#exit-codes}

| कोड | अर्थ |
|---|---|
| 0 | सफलता |
| 1 | अनपेक्षित त्रुटि |
| 2 | उपयोग त्रुटि (गलत फ़्लैग, फ़ाइल नहीं मिली, अज्ञात टूल) |
| 3 | कॉन्फ़िगरेशन त्रुटि (URL या API कुंजी नहीं) |
| 4 | प्रमाणीकरण विफल |
| 5 | सर्वर या नेटवर्क त्रुटि |
| 6 | जॉब विफल हुआ या रद्द किया गया |
| 7 | जॉब को ट्रैक करते समय समय समाप्त |

## सीमाएँ {#limits}

- हर कॉल में एक फ़ाइल, जब तक टूल अधिक स्वीकार न करे; सभी फ़ाइलें टूल id के बाद दें और CLI उन्हें अलग-अलग `file` भागों के रूप में भेजता है।
- बैच (`/batch`) और फ़ाइल-लाइब्रेरी ऑपरेशन अभी समर्थित नहीं हैं।
- अपलोड से पहले पूरी फ़ाइल मेमोरी में पढ़ी जाती है, इसलिए फ़िलहाल बहुत बड़े वीडियो `curl` से भेजना बेहतर है।
