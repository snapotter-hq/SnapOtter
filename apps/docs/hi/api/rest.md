---
description: "संपूर्ण REST API संदर्भ। टूल एंडपॉइंट, बैच प्रोसेसिंग, पाइपलाइन, फ़ाइल लाइब्रेरी, प्रमाणीकरण, टीमें और एडमिन संचालन।"
i18n_source_hash: 2be5240e2303
i18n_provenance: human
i18n_output_hash: 44d10117fbee
i18n_hash_version: 2
---

# REST API संदर्भ {#rest-api-reference}

अनुरोध/प्रतिक्रिया उदाहरणों के साथ इंटरैक्टिव API डॉक्स [http://localhost:1349/api/docs](http://localhost:1349/api/docs) पर उपलब्ध हैं।

मशीन-पठनीय विनिर्देश:
- `/api/v1/openapi.yaml` - OpenAPI 3.1 विनिर्देश
- `/llms.txt` - LLM-अनुकूल सारांश
- `/llms-full.txt` - संपूर्ण LLM-अनुकूल डॉक्स

## दर सीमाएँ {#rate-limits}

हर ऑपरेशन वैश्विक दर सीमक के पीछे है, इसलिए कोई भी एंडपॉइंट `429` लौटा सकता है जब कोई क्लाइंट अपनी विंडो पार कर लेता है, भले ही ऑपरेशन अपनी सीमा निर्धारित न करे। अपनी सीमा वाले ऑपरेशन भी अपनी प्रतिक्रियाओं में `429` सूचीबद्ध करते हैं। `Retry-After` हेडर बताता है कि कब फिर से प्रयास करें।

## प्रमाणीकरण {#authentication}

जब तक `AUTH_ENABLED=false` न हो, सभी एंडपॉइंट के लिए प्रमाणीकरण आवश्यक है।

### सेशन टोकन {#session-token}

नए इंस्टॉल पर, नीचे दी गई टूल कॉल काम करे इससे पहले डिफ़ॉल्ट `admin` खाते को अपना पासवर्ड बदलना होगा। [पहला लॉगिन](#first-login) देखें।

```bash
# Login
curl -X POST http://localhost:1349/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"username":"admin","password":"admin"}'
# Returns: {"token":"<session-token>"}

# Use token (tool routes are POST multipart)
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer <session-token>" \
  -F "file=@photo.jpg" \
  -F 'settings={"width":800}'
```

सेशन 7 दिनों के बाद समाप्त हो जाते हैं (`SESSION_DURATION_HOURS` के माध्यम से कॉन्फ़िगर करने योग्य)।

### पहला लॉगिन {#first-login}

जब तक डिफ़ॉल्ट `admin` खाता अपना पासवर्ड नहीं बदलता, उसके सेशन टोकन को ज़्यादातर एंडपॉइंट से, टूल कॉल और API कीज़ बनाने समेत, त्रुटि कोड `MUST_CHANGE_PASSWORD` के साथ `403` मिलता है। यही उस हर खाते पर लागू होता है जिसका पासवर्ड किसी एडमिन ने रीसेट किया हो। लॉगिन प्रतिक्रिया इसे `user.mustChangePassword: true` से दर्शाती है। लॉगिन से मिले सेशन टोकन से पासवर्ड बदलें:

```bash
curl -X POST http://localhost:1349/api/auth/change-password \
  -H "Authorization: Bearer <session-token>" \
  -H "Content-Type: application/json" \
  -d '{"currentPassword":"admin","newPassword":"<new-password>"}'
```

अनुरोध भेजने वाला सेशन मान्य रहता है। खाते के बाकी सभी सेशन साइन आउट हो जाते हैं और उसकी सभी API कीज़ रद्द कर दी जाती हैं। `SKIP_MUST_CHANGE_PASSWORD=true` सेट करने से यह आवश्यकता बंद हो जाती है; यह CI और डेवलपमेंट के लिए है।

### API कीज़ {#api-keys}

```bash
# Create a key (returns key once - store it)
curl -X POST http://localhost:1349/api/v1/api-keys \
  -H "Authorization: Bearer <session-token>" \
  -H "Content-Type: application/json" \
  -d '{"name":"my-script"}'
# Returns: {"key":"si_<96 hex chars>","id":"...","name":"my-script"}

# Use the key
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_<your-key>" \
  -F "file=@photo.jpg" \
  -F 'settings={"width":800}'
```

कीज़ के आगे `si_` उपसर्ग लगा होता है और उन्हें scrypt हैश के रूप में संग्रहीत किया जाता है - कच्ची की एक बार दिखाई जाती है और फिर कभी पुनः प्राप्त नहीं की जा सकती।

### प्रमाणीकरण एंडपॉइंट {#auth-endpoints}

| मेथड | पथ | पहुँच | विवरण |
|--------|------|--------|-------------|
| `POST` | `/api/auth/login` | सार्वजनिक | लॉगिन, सेशन टोकन प्राप्त करें |
| `POST` | `/api/auth/logout` | प्रमाणित | वर्तमान सेशन नष्ट करें |
| `GET` | `/api/auth/session` | प्रमाणित | वर्तमान सेशन सत्यापित करें |
| `POST` | `/api/auth/change-password` | प्रमाणित | अपना पासवर्ड बदलें (अन्य सभी सेशन + API कीज़ अमान्य कर देता है) |
| `GET` | `/api/auth/users` | एडमिन | सभी उपयोगकर्ताओं की सूची बनाएँ |
| `POST` | `/api/auth/register` | एडमिन (`users:manage`; प्रस्तावित-भूमिका प्राधिकार) | एक नया उपयोगकर्ता बनाएँ |
| `PUT` | `/api/auth/users/:id` | एडमिन (`users:manage`; लक्ष्य प्राधिकार) | उपयोगकर्ता की भूमिका या टीम अपडेट करें |
| `POST` | `/api/auth/users/:id/reset-password` | एडमिन (`users:manage`; लक्ष्य प्राधिकार) | उपयोगकर्ता का पासवर्ड रीसेट करें |
| `DELETE` | `/api/auth/users/:id` | एडमिन (`users:manage`; लक्ष्य प्राधिकार) | एक उपयोगकर्ता हटाएँ |
| `GET` | `/api/v1/config/auth` | सार्वजनिक | जाँचें कि प्रमाणीकरण सक्षम है या नहीं और कौन-सी SSO विधियाँ उपलब्ध हैं |
| `POST` | `/api/auth/mfa/enroll` | प्रमाणित | TOTP MFA नामांकन शुरू करें। एंटरप्राइज़ `mfa` फ़ीचर आवश्यक है |
| `POST` | `/api/auth/mfa/verify` | प्रमाणित | TOTP कोड के साथ MFA नामांकन की पुष्टि करें |
| `POST` | `/api/auth/mfa/complete` | सार्वजनिक | एक लंबित MFA लॉगिन चुनौती पूरी करें |
| `POST` | `/api/auth/mfa/disable` | प्रमाणित | वर्तमान उपयोगकर्ता के लिए MFA अक्षम करें |
| `POST` | `/api/auth/users/:id/mfa/reset` | एडमिन (`users:manage`; लक्ष्य प्राधिकार) | एक उपयोगकर्ता के लिए MFA रीसेट करें |
| `GET` | `/api/auth/oidc/login` | सार्वजनिक | OIDC सक्षम होने पर OIDC लॉगिन शुरू करें |
| `GET` | `/api/auth/oidc/callback` | सार्वजनिक | OIDC प्राधिकरण कॉलबैक |
| `GET` | `/api/auth/saml/metadata` | सार्वजनिक | SAML सक्षम होने पर SAML SP मेटाडेटा XML |
| `GET` | `/api/auth/saml/login` | सार्वजनिक | SAML लॉगिन शुरू करें |
| `POST` | `/api/auth/saml/callback` | सार्वजनिक | SAML असर्शन कंज़्यूमर सर्विस |

जब किसी उपयोगकर्ता के लिए MFA सक्षम होता है, तो `POST /api/auth/login` सेशन टोकन के बजाय `{"requiresMfa":true,"mfaToken":"..."}` लौटाता है। उस `mfaToken` के साथ एक TOTP या रिकवरी कोड `/api/auth/mfa/complete` को भेजें।

`GET /api/v1/config/auth` returns `authEnabled`, `authMode`, `libraryEnabled`, `pipelinesEnabled`, `apiKeysEnabled`, `jobHistoryEnabled`, `toolPresetsEnabled` and `ssoEnforced` on every instance. `authMode` is `required`, `optional`, `disabled` or `sso`, and `breakGlassActive` reports whether an SSO-only instance has its time-limited local recovery window open. `libraryEnabled`, `pipelinesEnabled`, `apiKeysEnabled`, `jobHistoryEnabled` and `toolPresetsEnabled` are false on a no-login instance whose restricted anonymous role withholds the shared file library, saved pipelines, API keys, job history and cancellation, or tool presets. `authOptional` is true when the app stays open without a login and still shows a sign-in entry. OIDC adds `oidcEnabled`, `oidcProviderName` (null when unset) and `oidcLoginUrl` only when OIDC is enabled. SAML adds `samlEnabled`, `samlProviderName` and `samlLoginUrl` only when SAML is enabled and licensed. `defaultCredentialsActive` is present only when authentication is enabled. When authentication is disabled, or when it is optional and nobody has signed in, `anonymousRole` and `anonymousPermissions` describe the synthetic user. `ssoEnforced` stays false unless the instance is licensed for SSO enforcement.

### अनुमतियाँ {#permissions}

| अनुमति | एडमिन | उपयोगकर्ता |
|-----------|:-----:|:----:|
| टूल का उपयोग करें | ✓ | ✓ |
| अपनी फ़ाइलें/पाइपलाइन/API कीज़ | ✓ | ✓ |
| सभी उपयोगकर्ताओं की फ़ाइलें/पाइपलाइन/कीज़ देखें | ✓ | - |
| सेटिंग्स लिखें | ✓ | - |
| उपयोगकर्ता और टीमें प्रबंधित करें | ✓ | - |
| ब्रांडिंग प्रबंधित करें | ✓ | - |

## हेल्थ चेक {#health-check}

| मेथड | पथ | पहुँच | विवरण |
|--------|------|--------|-------------|
| `GET` | `/api/v1/health` | सार्वजनिक | बुनियादी हेल्थ चेक। 200 के साथ `{"status":"healthy","version":"..."}` लौटाता है, या डेटाबेस अगम्य होने पर 503 के साथ `{"status":"unhealthy"}`। |
| `GET` | `/api/v1/readyz` | सार्वजनिक | रेडीनेस प्रोब। कॉन्फ़िगर होने पर PostgreSQL, Redis, डिस्क स्थान और S3 की जाँच करता है। जब इंस्टेंस को ट्रैफ़िक प्राप्त नहीं करना चाहिए तब 503 लौटाता है। |
| `GET` | `/api/v1/admin/health` | एडमिन (`system:health`) | अपटाइम, स्टोरेज मोड, डेटाबेस स्थिति, क्यू स्थिति और GPU उपलब्धता सहित विस्तृत निदान। |

## टूल का उपयोग {#using-tools}

हर टूल एक ही पैटर्न का पालन करता है:

```bash example
# Single file
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer <token>" \
  -F "file=@input.jpg" \
  -F 'settings={"width":800,"height":600}'

# Batch (returns ZIP)
curl -X POST http://localhost:1349/api/v1/tools/image/resize/batch \
  -H "Authorization: Bearer <token>" \
  -F "files=@a.jpg" \
  -F "files=@b.jpg" \
  -F 'settings={"width":800}'
```

`<section>` इनमें से एक है: `image`, `video`, `audio`, `pdf`, या `files`।

- अपलोड `multipart/form-data` है।
- `settings` टूल-विशिष्ट विकल्पों वाला एक JSON स्ट्रिंग है।
- `clientJobId` कॉलर-प्रदत्त प्रगति सहसंबंध के लिए एक वैकल्पिक फ़ॉर्म फ़ील्ड है।
- `fileId` एक मौजूदा फ़ाइल लाइब्रेरी आइटम को संदर्भित करने वाला एक वैकल्पिक फ़ॉर्म फ़ील्ड है। मौजूद होने पर, संसाधित आउटपुट एक नए संस्करण के रूप में सहेजा जाता है और प्रतिक्रिया में `savedFileId` शामिल होता है।
- **तेज़ टूल** आमतौर पर 200 JSON लौटाते हैं: `{"jobId":"...","downloadUrl":"/api/v1/download/<jobId>/<filename>","originalSize":1234,"processedSize":567}`। संसाधित फ़ाइल `downloadUrl` से प्राप्त करें।
- **कोई भी क्यू किया गया टूल** 202 JSON लौटा सकता है यदि वह लंबे समय तक चलने वाला हो या समकालिक प्रतीक्षा विंडो से अधिक हो: `{"jobId":"...","async":true,"statusUrl":"/api/v1/jobs/<jobId>","progressUrl":"/api/v1/jobs/<jobId>/progress"}`। `Location` हेडर में यही `statusUrl` आता है। प्रगति के लिए SSE से कनेक्ट करें, या [जॉब स्थिति](#job-status) को पोल करें, फिर पूरा होने पर डाउनलोड करें ([प्रगति ट्रैकिंग](#progress-tracking) देखें)।
- **बैच** रूट सामान्य बैच रजिस्ट्री में पंजीकृत टूल के लिए सीधे स्ट्रीम किया गया एक ZIP संग्रह (`X-Job-Id` हेडर के साथ) लौटाते हैं।

## टूल संदर्भ {#tools-reference}

### कन्वर्ज़न प्रीसेट {#conversion-presets}

साझा कैटलॉग में 121 समर्पित कन्वर्ज़न प्रीसेट एंडपॉइंट शामिल हैं, जैसे `jpg-to-png`, `mov-to-mp4`, `m4a-to-mp3`, `pdf-to-jpg`, और `excel-to-csv`। प्रीसेट प्रथम-श्रेणी के टूल रूट हैं:

`POST /api/v1/tools/<section>/<presetId>`

प्रत्येक प्रीसेट आउटपुट फ़ॉर्मेट को लॉक करता है और किसी बेस टूल को सौंपता है, जैसे `convert`, `convert-video`, `extract-audio`, `convert-audio`, `image-to-pdf`, `pdf-to-image`, `svg-to-raster`, या `convert-spreadsheet`। संपूर्ण रूट तालिका और वैकल्पिक सेटिंग्स के लिए [कन्वर्ज़न प्रीसेट](/hi/tools/conversion-presets) देखें।

कम्प्रेशन प्रीसेट भी इसी तरह काम करते हैं। `compress-image-to-20kb`, `compress-image-to-50kb`, `compress-image-to-100kb`, `compress-image-to-200kb` और `compress-image-to-500kb` `compress` चलाते हैं; `compress-pdf-to-100kb`, `compress-pdf-to-200kb`, `compress-pdf-to-500kb`, `compress-pdf-to-1mb` और `compress-pdf-to-2mb` `compress-pdf` चलाते हैं। हर प्रीसेट `mode` को `targetSize` पर और `targetSizeKb` को अपने नाम में दिए साइज़ पर लॉक कर देता है। पाँचों `compress-image-to-*kb` पाथ अब पदावनत हैं, लेकिन अभी भी काम करते हैं। इनकी जगह `compress` को `{"mode":"targetSize","targetSizeKb":N}` के साथ कॉल करें।

### आवश्यक चीज़ें {#essentials}

| टूल ID | नाम | मुख्य सेटिंग्स |
|---------|------|-------------|
| `resize` | रीसाइज़ | `width`, `height` (पिक्सेल, या जब `unit` `cm`/`mm`/`in` हो तो भौतिक आकार), `unit` (`px`/`cm`/`mm`/`in`), `dpi` (1-2400, डिफ़ॉल्ट 300), `fit` (cover/contain/fill/inside/outside), `percentage`, `withoutEnlargement`, `preset` (23 सोशल मीडिया कैनवास आईडी), `background` (contain के लिए hex पैडिंग रंग) |
| `crop` | क्रॉप | `left`, `top`, `width`, `height`, `unit` (px/percent) |
| `document-scanner` | दस्तावेज़ स्कैन करें | `corners` (percent), `mode` (color/grayscale/black-white), `maxDimension` |
| `rotate` | रोटेट और फ़्लिप | `angle`, `horizontal` (bool), `vertical` (bool), `transparent` (bool; केवल PNG/WebP/AVIF/TIFF/JXL, JPEG/GIF काले रहते हैं) |
| `convert` | कन्वर्ट | `format` (jpg/png/webp/avif/tiff/gif/heic/heif), `quality` |
| `compress` | कम्प्रेस | `mode` (quality/targetSize), `quality` (1–100), `targetSizeKb` |
| `signature-for-forms` | फ़ॉर्म के लिए हस्ताक्षर | `width`, `height`, `background` (white/transparent), `format` (png/jpeg), `maxSizeKb`, `threshold` (1-254) |

### ऑप्टिमाइज़ेशन {#optimization}

| टूल ID | नाम | मुख्य सेटिंग्स |
|---------|------|-------------|
| `optimize-for-web` | वेब के लिए ऑप्टिमाइज़ करें | `format` (webp/jpeg/avif/png), `quality`, `maxWidth`, `maxHeight`, `progressive`, `stripMetadata` |
| `optimize-svg` | SVG ऑप्टिमाइज़ | `precision` (0-8), `multipass` (bool), `removeMetadata` (bool), `pretty` (bool) |
| `strip-metadata` | मेटाडेटा हटाएँ | - |
| `edit-metadata` | मेटाडेटा संपादित करें | `title`, `description`, `author`, `copyright`, `keywords`, `gps` (lat/lon), `dateTime` |
| `image-dpi` | इमेज DPI सेट करें | `dpi` (1-2400, प्रीसेट 72/96/150/300/600), `mode` (metadataOnly/resample) |
| `bulk-rename` | बल्क रीनेम | `pattern` (`{n}`, `{date}`, `{original}` का समर्थन करता है), `startIndex`, `padding` |
| `image-to-pdf` | इमेज से PDF | `pageSize` (A4/Letter/...), `orientation`, `margin`, `targetSize` ({value, unit}) |
| `favicon` | फ़ेविकॉन जेनरेटर | `padding`, `backgroundColor`, `borderRadius` - सभी मानक आकार जेनरेट करता है |

### समायोजन {#adjustments}

| टूल ID | नाम | मुख्य सेटिंग्स |
|---------|------|-------------|
| `adjust-colors` | रंग समायोजित करें | `brightness`, `contrast`, `exposure`, `saturation`, `temperature`, `tint`, `hue`, `sharpness`, `red`, `green`, `blue`, `effect` (none/grayscale/sepia/invert) |
| `sharpening` | शार्पनिंग | `method` (adaptive/unsharp-mask/high-pass), `sigma`, `m1`, `m2`, `x1`, `y2`, `y3`, `amount`, `radius`, `threshold`, `strength`, `kernelSize` (3/5), `denoise` (off/light/medium/strong) |
| `replace-color` | रंग बदलें | `sourceColor`, `targetColor` (प्रतिस्थापन), `makeTransparent`, `tolerance` |
| `color-blindness` | रंग अंधता सिमुलेशन | `simulationType` (protanopia/deuteranopia/tritanopia/protanomaly/deuteranomaly/tritanomaly/achromatopsia/blueConeMonochromacy, डिफ़ॉल्ट "deuteranomaly") |
| `duotone` | डुओटोन | `shadow` (hex), `highlight` (hex), `intensity` (0-100) |
| `pixelate` | पिक्सलेट | `blockSize` (2-128), `region` (आंशिक पिक्सलेशन के लिए {left, top, width, height}) |
| `vignette` | विनयेट | `strength` (0.1-1), `color` (hex), `radius`, `softness`, `roundness`, `centerX`, `centerY` |

### AI टूल {#ai-tools}

सभी AI टूल आपके हार्डवेयर पर चलते हैं: डिफ़ॉल्ट रूप से CPU पर, या समर्थित NVIDIA GPU उपलब्ध होने पर NVIDIA CUDA पर। VA-API, Quick Sync, या OpenCL के माध्यम से Intel/AMD iGPU एक्सेलरेशन आज AI इन्फ़रेंस के लिए समर्थित नहीं है। कोई इंटरनेट आवश्यक नहीं है।

| टूल ID | नाम | AI मॉडल | मुख्य सेटिंग्स |
|---------|------|---------|-------------|
| `remove-background` | बैकग्राउंड हटाएँ | rembg (BiRefNet / U2-Net) | चरण 1: `model`, `edgeRefine` (0-3), `decontaminate`। चरण 2 (`/api/v1/tools/image/remove-background/effects`), `/batch`, और पाइपलाइन: `backgroundType` (transparent/color/gradient/blur, साथ ही `/effects` पर image), `backgroundColor`, `gradientColor1`, `gradientColor2`, `gradientAngle`, `blurEnabled`, `blurIntensity`, `shadowEnabled`, `shadowOpacity`, `outputFormat` (png/webp/avif) |
| `remove-gif-background` | GIF बैकग्राउंड हटाएँ | rembg, फ़्रेम दर फ़्रेम | `model`, `outputFormat` (webp/gif/apng), `backgroundType` (transparent/color/gradient/blur/image), `backgroundColor`, `gradientColor1`, `gradientColor2`, `gradientAngle`, `blurIntensity` (0-100), `shadowEnabled`, `shadowOpacity` (0-100), `edgeRefine` (0-3), `decontaminate` |
| `upscale` | इमेज अपस्केलिंग | RealESRGAN | `scale` (2/4), `model`, `faceEnhance`, `denoise`, `format`, `quality` |
| `erase-object` | ऑब्जेक्ट इरेज़र | LaMa (ONNX) | मास्क दूसरे फ़ाइल भाग के रूप में भेजा जाता है (फ़ील्डनाम `mask`), `format`, `quality` |
| `ocr` | OCR / टेक्स्ट एक्सट्रैक्शन | Tesseract (तेज़); RapidOCR + PP-OCR ONNX (संतुलित/सर्वोत्तम) | `quality` (तेज़/संतुलित/सर्वोत्तम), `language`, `enhance` |
| `blur-faces` | फ़ेस / PII ब्लर | MediaPipe | `blurRadius`, `sensitivity` |
| `smart-crop` | स्मार्ट क्रॉप | MediaPipe + Sharp | `mode` (subject/face/trim), `strategy` (attention/entropy), `width`, `height`, `padding`, `facePreset` (closeup/head-shoulders/upper-body/half-body), `sensitivity`, `threshold`, `padToSquare`, `padColor`, `targetSize`, `quality` |
| `remove-text-watermark` | टेक्स्ट वॉटरमार्क हटाएं | LaMa (ONNX) + Tesseract / RapidOCR | `regions`, `detect`, `sensitivity`, `padding`, `detector` (fast/balanced/best), `language`, `outputFormat` (png/jpeg/webp/avif), `quality` |
| `product-photo-finish` | प्रोडक्ट फोटो फिनिश | rembg (BiRefNet) + Sharp | `margin`, `liftStrength`, `backdrop` (keep/color), `backgroundColor`, `outputFormat` (png/jpeg/webp/avif), `quality` |
| `image-enhancement` | इमेज एन्हांसमेंट | विश्लेषण-आधारित | `mode` (auto/exposure/contrast/color/sharpness), `strength` |
| `enhance-faces` | फ़ेस एन्हांसमेंट | GFPGAN / CodeFormer | `model` (gfpgan/codeformer), `strength`, `sensitivity`, `centerFace` |
| `colorize` | AI रंगकरण | DDColor | `intensity`, `model` |
| `alt-text` | AI Alt Text | Salesforce BLIP | `length` (short/medium/detailed), `style` (neutral/descriptive) |
| `noise-removal` | नॉइज़ हटाएँ | स्तरीय डीनॉइज़िंग | `tier` (quick/balanced/quality/maximum), `strength`, `detailPreservation`, `colorNoise`, `format`, `quality` |
| `red-eye-removal` | रेड आई हटाएँ | फ़ेस लैंडमार्क + रंग विश्लेषण | `sensitivity`, `strength` |
| `restore-photo` | फ़ोटो रीस्टोरेशन | बहु-चरण पाइपलाइन | `mode` (auto/light/heavy), `scratchRemoval`, `faceEnhancement`, `fidelity`, `denoise`, `denoiseStrength`, `colorize` |
| `passport-photo` | पासपोर्ट फ़ोटो | MediaPipe लैंडमार्क | दो-चरण प्रवाह। विश्लेषण मल्टीपार्ट `file` का उपयोग करता है; जेनरेट JSON का उपयोग करता है, जिसमें `countryCode`, `bgColor`, `printLayout` (none/4x6/a4), लैंडमार्क, इमेज आयाम होते हैं |
| `content-aware-resize` | कंटेंट-अवेयर रीसाइज़ | सीम कार्विंग (caire) | `width`, `height`, `protectFaces`, `blurRadius`, `sobelThreshold`, `square` |
| `transparency-fixer` | PNG ट्रांसपेरेंसी फ़िक्सर | BiRefNet HR-matting | `defringe` (0-100), `outputFormat` (png/webp) |
| `background-replace` | बैकग्राउंड बदलें | rembg (BiRefNet) | `backgroundType` (color/gradient), `color` (hex), `gradientColor1`, `gradientColor2`, `gradientAngle`, `feather` (0-20), `format` (png/webp) |
| `blur-background` | बैकग्राउंड ब्लर करें | rembg (BiRefNet) | `intensity` (1-100), `feather` (0-20), `format` (png/webp) |
| `ai-canvas-expand` | AI कैनवास विस्तार | LaMa (आउटपेंटिंग) | `extendTop`, `extendRight`, `extendBottom`, `extendLeft` (px), `tier` (fast/balanced/high), `format`, `quality` |

### वॉटरमार्क और ओवरले {#watermark-overlay}

| टूल ID | नाम | मुख्य सेटिंग्स |
|---------|------|-------------|
| `watermark-text` | टेक्स्ट वॉटरमार्क | `text`, `font`, `fontSize`, `color`, `opacity`, `position`, `rotation`, `tile` |
| `watermark-image` | इमेज वॉटरमार्क | `opacity`, `position`, `scale` - दूसरी फ़ाइल वॉटरमार्क है |
| `text-overlay` | टेक्स्ट ओवरले | `text`, `font`, `fontSize`, `color`, `x`, `y`, `background`, `padding`, `borderRadius` |
| `compose` | इमेज कंपोज़िशन | `x`, `y`, `opacity`, `blend` - दूसरी फ़ाइल ऊपर लेयर की जाती है |
| `meme-generator` | मीम जेनरेटर | `templateId`, `textLayout` (top-bottom/top-only/bottom-only/center/side-by-side), `textBoxes` ([{id, text}]), `fontFamily` (anton/arial-black/comic-sans/montserrat/bebas-neue/permanent-marker/roboto), `fontSize`, `textColor`, `strokeColor`, `textAlign`, `allCaps`। टेम्पलेट मोड (`templateId` के साथ JSON बॉडी) या कस्टम इमेज मोड (फ़ाइल के साथ मल्टीपार्ट) का समर्थन करता है। |
| `annotate` | एनोटेट करें | वैकल्पिक दूसरी पारदर्शी PNG ओवरले `file` या डिक्लेरेटिव `annotations` (`arrow`, `rect`, `ellipse`, `line`, `text`, `blur`), `format` (auto/png/jpeg/webp/avif/tiff), `quality` (1-100) |

### उपयोगिताएँ {#utilities}

| टूल ID | नाम | मुख्य सेटिंग्स |
|---------|------|-------------|
| `info` | इमेज जानकारी | - (width, height, format, size, channels, hasAlpha, DPI, EXIF लौटाता है) |
| `compare` | इमेज तुलना | `mode` (side-by-side/overlay/diff), `diffThreshold` - दूसरी फ़ाइल तुलना लक्ष्य है |
| `find-duplicates` | डुप्लिकेट खोजें | `threshold` (perceptual hash दूरी, डिफ़ॉल्ट 8) - मल्टी-फ़ाइल |
| `color-palette` | रंग पैलेट | `count` (प्रमुख रंग गिनती), `format` (hex/rgb) |
| `qr-generate` | QR कोड जेनरेटर | `data`, `size`, `margin`, `colorDark`, `colorLight`, `errorCorrectionLevel`, `dotStyle`, `cornerStyle`, `logo` (वैकल्पिक फ़ाइल) |
| `barcode-read` | बारकोड रीडर | - (QR, EAN, Code128, DataMatrix आदि को स्वतः पहचानता है) |
| `image-to-base64` | इमेज से Base64 | `format` (data-uri/plain), `mimeType` |
| `html-to-image` | HTML से इमेज | `url`, `format` (png/jpg/webp), `quality`, `fullPage`, `devicePreset` (desktop/tablet/mobile/custom), `viewportWidth`, `viewportHeight` |
| `histogram` | हिस्टोग्राम | `scale` (linear/log) - RGB हिस्टोग्राम चार्ट + प्रति-चैनल आँकड़े लौटाता है |
| `lqip-placeholder` | LQIP प्लेसहोल्डर | `width` (4-64), `blur`, `strategy` (blur/pixelate/solid), `format` (webp/png/jpeg), `quality` |
| `barcode-generate` | बारकोड जेनरेटर | `text`, `type` (code128/ean13/upca/code39/itf14/datamatrix), `scale` (1-8), `includeText` (bool)। JSON बॉडी, कोई फ़ाइल अपलोड नहीं। |
| `aspect-ratio-calculator` | आस्पेक्ट रेशियो कैलकुलेटर | `width`, `height`, `newWidth`, `newHeight`, `round` (bool)। JSON बॉडी, कोई फ़ाइल अपलोड नहीं; छूटा हुआ मान लौटाता है। |

### लेआउट और कंपोज़िशन {#layout-composition}

| टूल ID | नाम | मुख्य सेटिंग्स |
|---------|------|-------------|
| `collage` | कोलाज / ग्रिड | `template`, `gap`, `backgroundColor`, `borderRadius` - मल्टी-फ़ाइल |
| `stitch` | स्टिच / कम्बाइन | `direction` (horizontal/vertical/grid), `gap`, `backgroundColor`, `alignment` - मल्टी-फ़ाइल |
| `split` | इमेज स्प्लिटिंग | `mode` (grid/rows/cols), `rows`, `cols`, `tileWidth`, `tileHeight` |
| `multi-photo-extract` | फ़ोटो निकालें | `backgroundTolerance` (1-255), `minArea` (0.1-50, percent of page), `maxPhotos` (1-50), `padding` (0-200 px), `outputFormat` (png/jpg/webp), `quality` (1-100) |
| `border` | बॉर्डर और फ़्रेम | `width`, `color`, `style` (solid/gradient/pattern), `borderRadius`, `padding`, `shadow` |
| `beautify` | स्क्रीनशॉट सुंदर बनाएँ | `backgroundType` (solid/linear-gradient/radial-gradient/image/transparent), `gradientStops`, `padding`, `borderRadius`, `shadowPreset`, `frame` (none/macos-light/macos-dark/windows-light/windows-dark/browser-light/browser-dark/iphone/macbook/ipad/...), `socialPreset` (none/twitter/linkedin/instagram-square/instagram-story/facebook/producthunt), `watermarkText`, `outputFormat` |
| `mockup-generator` | मॉकअप जनरेटर | `template` (iphone/ipad/macbook/phone-tilted/monitor/poster-frame/poster-angled/mug/tshirt/custom), `customCorners`, `fit` (cover/contain/stretch), `backgroundType`, `padding`, `shadowPreset`, `outputFormat` |
| `circle-crop` | सर्कल क्रॉप | `zoom` (1-5), `offsetX`, `offsetY`, `borderWidth`, `borderColor`, `background` (transparent/hex), `outputSize` |
| `rounded-crop` | गोल कोनों वाला क्रॉप | `shape` (rounded-square/squircle), `cornerRadius` (0-50, छोटी भुजा का प्रतिशत), `zoom` (1-5), `offsetX`, `offsetY`, `borderWidth`, `borderColor`, `background` (transparent/hex), `outputSize` |
| `image-pad` | इमेज पैड | `target` (16:9/9:16/1:1/4:3/3:4/custom), `ratioW`, `ratioH`, `background` (color/transparent/blur), `color` (hex), `padding` (0-50%) |
| `sprite-sheet` | स्प्राइट शीट | `columns` (1-16), `padding`, `background` (hex), `format` (png/webp/jpeg), `quality` - मल्टी-फ़ाइल (2-64 इमेज) |

### फ़ॉर्मेट और कन्वर्ज़न {#format-conversion}

| टूल ID | नाम | मुख्य सेटिंग्स |
|---------|------|-------------|
| `svg-to-raster` | SVG से रास्टर | `format` (png/jpeg/webp/avif/tiff/gif/heif), `width`, `height`, `scale`, `dpi`, `background` |
| `vectorize` | इमेज से SVG | `colorMode` (bw/color), `threshold`, `colorPrecision`, `filterSpeckle`, `pathMode` (none/polygon/spline) |
| `gif-tools` | GIF टूल | `mode` (resize/optimize/speed/reverse/extract/rotate), `width`, `height`, `percentage`, `colors` (2/4/16/256), `dither`, `effort`, `speedFactor`, `extractMode` (single/range/all), `frameNumber`, `frameStart`, `frameEnd`, `extractFormat` (png/webp), `angle` (90/180/270), `flipH`, `flipV`, `loop` |
| `gif-webp` | GIF/WebP कन्वर्टर | `quality` (1-100), `lossless` (bool), `resizePercent` (10-100) |

### वीडियो टूल {#video-tools}

| टूल ID | नाम | मुख्य सेटिंग्स |
|---------|------|-------------|
| `convert-video` | वीडियो कन्वर्ट करें | `format` (mp4/mov/webm/avi/mkv), `quality` (high/balanced/small) |
| `compress-video` | वीडियो कम्प्रेस करें | `mode` (quality/targetSize), `quality` (light/balanced/strong), `resolution` (original/1080p/720p/480p), `targetSizeKb` |
| `trim-video` | वीडियो ट्रिम करें | `mode` (range/ends), `startS`, `endS`, `cutStartS`, `cutEndS`, `precise` (bool, फ़्रेम-सटीक कट) |
| `mute-video` | वीडियो म्यूट करें | - |
| `video-to-gif` | वीडियो से GIF | `fps` (1-30), `width`, `startS`, `durationS` (अधिकतम 60s) |
| `resize-video` | वीडियो रीसाइज़ करें | `width`, `height`, `preset` (custom/2160p/1440p/1080p/720p/480p/360p) |
| `crop-video` | वीडियो क्रॉप करें | `width`, `height`, `x`, `y` |
| `rotate-video` | वीडियो रोटेट करें | `transform` (cw90/ccw90/180/hflip/vflip) |
| `change-fps` | FPS बदलें | `fps` (1-120) |
| `interpolate-video` | वीडियो इंटरपोलेशन | `mode` (fps/multiplier), `fps` (1-240), `multiplier` (2/4), `quality` (standard/high) |
| `upscale-video` | वीडियो अपस्केलिंग | `scale` (2/4) |
| `video-color` | वीडियो रंग | `brightness`, `contrast`, `saturation`, `gamma` |
| `video-speed` | वीडियो गति | `factor` (0.25-4), `keepPitch` (bool) |
| `reverse-video` | वीडियो रिवर्स करें | - (डिफ़ॉल्ट रूप से अधिकतम 5 मिनट; `REVERSE_VIDEO_MAX_DURATION_S`) |
| `video-loudnorm` | ऑडियो नॉर्मलाइज़ करें | - (EBU R128) |
| `aspect-pad` | एस्पेक्ट पैड | `target` (16:9/9:16/1:1/4:5/4:3/3:4/custom), `ratioW`, `ratioH`, `fill` (pad/blur/crop), `color` (hex), `blur` (2-50) |
| `blur-pad` | ब्लर पैड | `target` (16:9/9:16/1:1/4:3/3:4), `blur` (2-50) |
| `watermark-video` | वीडियो वॉटरमार्क करें | `text`, `position`, `fontSize`, `opacity`, `color` |
| `stabilize-video` | वीडियो स्थिर करें | `smoothing` (5-60, फ़्रेम में) |
| `gif-to-video` | GIF से वीडियो | `format` (mp4/webm/mov) |
| `video-to-webp` | वीडियो से WebP | `fps`, `width`, `quality`, `loop` (bool) |
| `video-to-avif` | वीडियो से AVIF | `fps` (1-30), `width` (64-1280), `startS`, `durationS` (अधिकतम 60s), `quality` (1-100), `loop` (bool) |
| `video-to-frames` | वीडियो से फ़्रेम | `mode` (all/nth/timestamps), `n`, `timestamps`, `format` (png/jpg) |
| `merge-videos` | वीडियो मर्ज करें | - (मल्टी-फ़ाइल, पहले वीडियो के रिज़ॉल्यूशन पर नॉर्मलाइज़्ड) |
| `replace-audio` | ऑडियो बदलें | - (वीडियो + ऑडियो फ़ाइल, दो फ़ाइलें) |
| `burn-subtitles` | सबटाइटल बर्न करें | `fontSize` (8-72) - वीडियो + सबटाइटल फ़ाइल |
| `embed-subtitles` | सबटाइटल एम्बेड करें | `language` (ISO 639-2/B कोड) - वीडियो + सबटाइटल फ़ाइल |
| `extract-subtitles` | सबटाइटल निकालें | - (SRT आउटपुट करता है) |
| `convert-subtitles` | सबटाइटल कन्वर्ट करें | `format` (srt/vtt/ass), `encoding` (auto/utf-8/windows-1252/windows-1250/windows-1251/windows-1256/iso-8859-2/gb18030/big5/shift_jis/euc-kr) |
| `images-to-video` | इमेज से वीडियो | `secondsPerImage` (0.5-10), `resolution` (1080p/720p/square), `fps` - मल्टी-फ़ाइल |
| `video-metadata` | वीडियो मेटाडेटा साफ़ करें | - |
| `auto-subtitles` | ऑटो सबटाइटल (AI) | `language` (auto/en/de/fr/es/zh/ja/ko/id/th/vi), `format` (srt/vtt) |
| `extract-audio` | ऑडियो निकालें | `format` (mp3/wav/m4a/ogg) |

### ऑडियो टूल {#audio-tools}

| टूल ID | नाम | मुख्य सेटिंग्स |
|---------|------|-------------|
| `convert-audio` | ऑडियो कन्वर्ट करें | `format` (mp3/wav/ogg/flac/m4a), `mode` (bitrate/targetSize), `bitrateKbps` (32-320), `targetSizeKb`, `sampleRate` |
| `trim-audio` | ऑडियो ट्रिम करें | `mode` (range/ends), `startS`, `endS`, `cutStartS`, `cutEndS` |
| `volume-adjust` | वॉल्यूम समायोजित करें | `gainDb` (-30 से 30) |
| `normalize-audio` | ऑडियो नॉर्मलाइज़ करें | - (EBU R128, -16 LUFS) |
| `fade-audio` | ऑडियो फ़ेड करें | `fadeInS` (0-30), `fadeOutS` (0-30); कम से कम एक मान 0 से अधिक होना चाहिए |
| `reverse-audio` | ऑडियो रिवर्स करें | - |
| `audio-speed` | ऑडियो गति | `factor` (0.25-4) |
| `pitch-shift` | पिच शिफ़्ट | `semitones` (-12 से 12) |
| `audio-channels` | ऑडियो चैनल | `mode` (stereo-to-mono/mono-to-stereo/swap) |
| `silence-removal` | साइलेंस हटाएँ | `thresholdDb` (-80 से -20), `minSilenceS` (0.1-5) |
| `noise-reduction` | नॉइज़ कमी | `strength` (light/medium/strong) |
| `merge-audio` | ऑडियो मर्ज करें | `format` (mp3/wav/flac/m4a) - मल्टी-फ़ाइल |
| `split-audio` | ऑडियो स्प्लिट करें | `mode` (time/parts/silence), `segmentS`, `parts`, `thresholdDb`, `minSilenceS` |
| `ringtone-maker` | रिंगटोन मेकर | `startS`, `durationS` (1-30) |
| `waveform-image` | वेवफ़ॉर्म इमेज | `width`, `height`, `color` (hex) |
| `waveform-to-audio` | वेवफ़ॉर्म से ऑडियो | `duration` (0.5-120), `carrier` (tone/noise), `frequency` (40-12000), `gainDb` (-30 to 24), `channelMode` (mono/stereo) |
| `audio-metadata` | ऑडियो मेटाडेटा | `strip` (bool), `title`, `artist`, `album` |
| `transcribe-audio` | ऑडियो ट्रांसक्राइब करें (AI) | `language` (auto/en/de/fr/es/zh/ja/ko/id/th/vi), `outputFormat` (txt/srt/vtt) |
| `stem-separation` | स्टेम अलग करना (AI) | `mode` (two-stem/four-stem), `model` (htdemucs/htdemucs_ft), `outputFormat` (mp3/wav/flac) |

### डॉक्यूमेंट टूल {#document-tools}

| टूल ID | नाम | मुख्य सेटिंग्स |
|---------|------|-------------|
| `merge-pdf` | PDF मर्ज करें | - (मल्टी-फ़ाइल, 20 PDF तक) |
| `split-pdf` | PDF स्प्लिट करें | `mode` (range/every), `range`, `everyN` (1-500) |
| `compress-pdf` | PDF कम्प्रेस करें | `mode` (quality/targetSize), `quality` (1-100), `targetSizeKb` |
| `rotate-pdf` | PDF रोटेट करें | `angle` (90/180/270), `range` (पेज रेंज) |
| `extract-pages` | पेज निकालें | `range` (qpdf सिंटैक्स, जैसे "1-5,8,10-z") |
| `remove-pages` | पेज हटाएँ | `pages` (हटाने के लिए qpdf रेंज) |
| `organize-pdf` | PDF व्यवस्थित करें | `order` (qpdf पेज क्रम, जैसे "3,1,2,5-z") |
| `multi-tool-pdf` | PDF मल्टी-टूल | `items` (पेज प्लान, `[{doc, page, rot}]`, अधिकतम 1200 पेज), `pageCounts` - मल्टी-फ़ाइल (20 PDF तक) |
| `protect-pdf` | PDF सुरक्षित करें | `userPassword`, `ownerPassword` (AES-256) |
| `unlock-pdf` | PDF अनलॉक करें | `password` |
| `repair-pdf` | PDF रिपेयर करें | - |
| `linearize-pdf` | PDF वेब-ऑप्टिमाइज़ करें | - (तेज़ वेब देखने के लिए लीनियराइज़) |
| `grayscale-pdf` | PDF ग्रेस्केल | - |
| `pdfa-convert` | PDF/A कन्वर्ट | - (आर्काइवल PDF/A-2) |
| `crop-pdf` | PDF क्रॉप करें | `mode` (uniform/sides/region), `margin` (0-2000 पॉइंट), `top`/`right`/`bottom`/`left`, `x`/`y`/`width`/`height` |
| `resize-pdf-pages` | PDF पेज का आकार बदलें | `pageSize` (`4x6in`, `100x150mm`, `a4`, `a5`, `a6`, `letter`, `legal`, `custom`), `width`, `height`, `unit` (`in`, `mm`), `keepOrientation` |
| `nup-pdf` | N-up PDF | `perSheet` (2/3/4/8/9/12/16), `border` (डिफ़ॉल्ट: true), `margin` (पॉइंट्स में, 0-72, डिफ़ॉल्ट 0) |
| `booklet-pdf` | बुकलेट PDF | `perSheet` (2/4/6/8) |
| `watermark-pdf` | PDF वॉटरमार्क करें | `text`, `position`, `fontSize`, `opacity`, `rotation` |
| `pdf-page-numbers` | PDF पेज नंबर | `position` (bl/bc/br/tl/tc/tr), `fontSize` |
| `flatten-pdf` | PDF फ़्लैटन करें | - (फ़ॉर्म और एनोटेशन बेक करता है) |
| `fill-pdf-form` | PDF फ़ॉर्म भरें | `fields` (object), `flatten` (bool) |
| `redact-pdf` | PDF रीडैक्ट करें | `terms` (string[]), `areas` (`{page,x,y,w,h}[]`), `fill` (black/white), `caseSensitive` (bool) |
| `annotate-pdf` | PDF एनोटेट | `items` (`{page,x,y,w,h}`) |
| `edit-pdf` | PDF Editor | कस्टम मल्टीपार्ट रूट: PDF `file` (एन्क्रिप्टेड होने पर `password` भी) या editor `sessionId`, साथ में `ops` edit document JSON |
| `sign-pdf` | PDF साइन करें | PDF `file`, सिग्नेचर फ़ाइलें `sig0`, `sig1`, और `placements` JSON ऐरे के साथ कस्टम मल्टीपार्ट रूट |
| `pdf-to-text` | PDF से टेक्स्ट | - |
| `pdf-to-excel` | PDF से Excel | `mode` (tables/text), `output` (xlsx/csv), `pages` |
| `pdf-to-word` | PDF से Word | - |
| `extract-pdf-images` | PDF से इमेज निकालें | `pages` (all/range), `minSize`, `format` (original/png/jpg) |
| `pdf-to-markdown` | PDF से Markdown | - (`.md` फ़ाइल लौटाता है) |
| `pdf-metadata` | PDF मेटाडेटा | `title`, `author`, `subject`, `keywords`, `stripAll` |
| `convert-document` | डॉक्यूमेंट कन्वर्ट करें | `format` (docx/odt/rtf/txt) |
| `convert-presentation` | प्रेज़ेंटेशन कन्वर्ट करें | `format` (pptx/odp) |
| `convert-spreadsheet` | स्प्रेडशीट कन्वर्ट करें | `format` (xlsx/ods/csv) |
| `excel-to-pdf` | Excel से PDF | - |
| `word-to-pdf` | Word से PDF | - |
| `unlock-office` | Office फ़ाइल अनलॉक करें | `password` (वैकल्पिक) |
| `powerpoint-to-pdf` | PowerPoint से PDF | - |
| `html-to-pdf` | HTML से PDF | - (रिमोट संसाधन अक्षम) |
| `docx-to-markdown` | Word से Markdown | - (ZIP जब डॉक्यूमेंट में छवियाँ हों) |
| `markdown-to-docx` | Markdown से Word | - |
| `markdown-to-html` | Markdown से HTML | - |
| `markdown-to-pdf` | Markdown से PDF | - (रिमोट संसाधन अक्षम) |
| `epub-convert` | EPUB कन्वर्ट करें | `format` (pdf/docx/html/md) |
| `to-epub` | EPUB में कन्वर्ट करें | - (.docx, .md, .html, .txt स्वीकार करता है) |
| `ocr-pdf` | PDF OCR (AI) | `quality` (fast/balanced/best), `language` (auto/en/de/fr/es/zh/ja/ko), `pages` |
| `pdf-to-image` | PDF से इमेज | `pages` (all/range), `format`, `dpi`, `quality` |
| `pdf-to-jpg` | PDF से JPG | `pages`, `dpi`, `quality`, `colorMode` |
| `pdf-to-png` | PDF से PNG | `pages`, `dpi`, `quality`, `colorMode` |
| `pdf-to-tiff` | PDF से TIFF | `pages`, `dpi`, `quality`, `colorMode` |

### फ़ाइल टूल {#file-tools}

| टूल ID | नाम | मुख्य सेटिंग्स |
|---------|------|-------------|
| `chart-maker` | चार्ट मेकर | `kind` (bar/line/pie), `title`, `width`, `height` |
| `csv-excel` | CSV से Excel | `sheet` (XLSX इनपुट के लिए वर्कशीट संख्या) - द्विदिशात्मक |
| `csv-json` | CSV से JSON | `pretty` (bool) - द्विदिशात्मक |
| `csv-to-sql` | CSV / Excel से SQL | `tableName`, `dialect` (postgres/mysql/sqlite), `createTable` (bool), `rowsPerInsert` (1-1000), `sheet` (XLSX वर्कशीट) |
| `json-xml` | JSON से XML | `pretty` (bool) - द्विदिशात्मक |
| `split-csv` | CSV स्प्लिट करें | `rowsPerFile` (1-1000000), `keepHeader` (bool) |
| `merge-csvs` | CSV मर्ज करें | - (मल्टी-फ़ाइल, मेल खाते कॉलम) |
| `merge-text` | टेक्स्ट फ़ाइलें मर्ज | `separator` (blank-line/rule/filename-heading) - मल्टी-फ़ाइल, 2-50 फ़ाइलें |
| `yaml-json` | YAML / JSON | - (द्विदिशात्मक) |
| `xml-to-csv` | XML से CSV | - (दोहराए जाने वाले तत्व स्वतः खोजता है) |
| `convert-font` | फ़ॉन्ट कन्वर्ट | `format` (ttf, otf, woff, woff2) |
| `convert-case` | केस बदलें | `text`, `mode` (upper/lower/sentence/title/capitalized/inverse/alternating/camel/pascal/snake/kebab), `locale` (BCP 47 टैग)। JSON बॉडी, कोई फ़ाइल अपलोड नहीं; बदला हुआ टेक्स्ट लौटाता है। |
| `proportion-calculator` | अनुपात कैलकुलेटर | `a`, `b`, `c`, `mode` (direct/inverse)। JSON बॉडी, कोई फ़ाइल अपलोड नहीं; छूटा हुआ मान लौटाता है। |
| `base64` | Base64 एनकोड / डिकोड | `text`, `mode` (encode/decode), `urlSafe` (bool)। JSON बॉडी, कोई फ़ाइल अपलोड नहीं; बदला हुआ टेक्स्ट लौटाता है। |
| `excel-to-csv` | Excel से CSV | `convert-spreadsheet` द्वारा समर्थित समर्पित कन्वर्ज़न प्रीसेट |
| `otf-to-ttf` | OTF से TTF | `convert-font` द्वारा समर्थित समर्पित कन्वर्ज़न प्रीसेट |
| `woff-to-ttf` | WOFF से TTF | `convert-font` द्वारा समर्थित समर्पित कन्वर्ज़न प्रीसेट |
| `woff2-to-ttf` | WOFF2 से TTF | `convert-font` द्वारा समर्थित समर्पित कन्वर्ज़न प्रीसेट |
| `ttf-to-woff2` | TTF से WOFF2 | `convert-font` द्वारा समर्थित समर्पित कन्वर्ज़न प्रीसेट |
| `create-zip` | ZIP बनाएँ | - (मल्टी-फ़ाइल, 2-50 फ़ाइलें) |
| `extract-zip` | ZIP निकालें | - (bomb-संरक्षित) |

### HTML से इमेज {#html-to-image}

एक वेबपेज को इमेज के रूप में कैप्चर करें। अन्य टूल के विपरीत, यह एंडपॉइंट मल्टीपार्ट फ़ॉर्म डेटा के बजाय `application/json` स्वीकार करता है (किसी फ़ाइल अपलोड की आवश्यकता नहीं)।

**एंडपॉइंट:** `POST /api/v1/tools/image/html-to-image`

**Content-Type:** `application/json`

| पैरामीटर | प्रकार | डिफ़ॉल्ट | विवरण |
|-----------|------|---------|-------------|
| `url` | string | (आवश्यक) | कैप्चर करने के लिए URL (केवल http/https) |
| `format` | string | `"png"` | आउटपुट फ़ॉर्मेट: `jpg`, `png`, `webp` |
| `quality` | number | `90` | गुणवत्ता 1-100 (केवल JPG/WebP) |
| `fullPage` | boolean | `false` | पूरा स्क्रॉल करने योग्य पेज कैप्चर करें |
| `devicePreset` | string | `"desktop"` | `desktop`, `tablet`, `mobile`, `custom` |
| `viewportWidth` | number | `1280` | कस्टम व्यूपोर्ट चौड़ाई 320-3840 |
| `viewportHeight` | number | `720` | कस्टम व्यूपोर्ट ऊँचाई 320-2160 |
| `clientJobId` | string | (स्वतः बनाया गया) | आपकी अपनी जॉब आईडी, ताकि जवाब आने से पहले आप प्रोग्रेस स्ट्रीम खोल सकें |

**उदाहरण:**

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/html-to-image \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"url": "https://snapotter.com", "format": "png", "devicePreset": "desktop"}'
```

**प्रतिक्रिया:**

```json
{
  "jobId": "uuid",
  "downloadUrl": "/api/v1/download/{jobId}/screenshot.png",
  "originalSize": 0,
  "processedSize": 54321
}
```

कैप्चर एक कतारबद्ध जॉब के रूप में चलता है। अगर यह सिंक्रोनस प्रतीक्षा अवधि के भीतर पूरा हो जाए, तो आपको ऊपर वाला परिणाम `200` के साथ मिलता है। धीमा कैप्चर `{"jobId":"...","async":true}` के साथ `202` लौटाता है; इसे [प्रोग्रेस ट्रैकिंग](#progress-tracking) में बताए अनुसार फ़ॉलो करें। 2.3.0 तक यह एंडपॉइंट हमेशा इंतज़ार करता था और `200` लौटाता था, इसलिए जो स्क्रिप्ट केवल `200` संभालती हैं, उन्हें `202` भी संभालना चाहिए।

### टूल सब-रूट {#tool-sub-routes}

कुछ टूल मानक `POST /api/v1/tools/<section>/<toolId>` से परे अतिरिक्त एंडपॉइंट प्रदान करते हैं:

| मेथड | पथ | विवरण |
|--------|------|-------------|
| `GET` | `/api/v1/tools/popular` | लोकप्रिय टूल ID लौटाएँ, उपयोग डेटा विरल होने पर एक क्यूरेटेड डिफ़ॉल्ट सूची पर वापस आते हुए |
| `POST` | `/api/v1/tools/image/remove-background/effects` | AI को फिर से चलाए बिना बैकग्राउंड प्रभाव (color/gradient/blur/shadow) लागू करें। प्रारंभिक हटाने से कैश किया गया मास्क उपयोग करता है। |
| `POST` | `/api/v1/tools/image/edit-metadata/inspect` | किसी इमेज से मौजूदा EXIF/IPTC/XMP मेटाडेटा पढ़ें |
| `POST` | `/api/v1/tools/image/strip-metadata/inspect` | हटाने से पहले मेटाडेटा फ़ील्ड्स की जाँच करें |
| `POST` | `/api/v1/tools/image/passport-photo/analyze` | चरण 1: AI फ़ेस डिटेक्शन + बैकग्राउंड हटाना। फ़ेस लैंडमार्क और कैश किया गया डेटा लौटाता है। |
| `POST` | `/api/v1/tools/image/passport-photo/generate` | चरण 2: कैश किए गए विश्लेषण का उपयोग करके क्रॉप, रीसाइज़ और टाइल करें। कोई AI पुनः-रन नहीं। |
| `POST` | `/api/v1/tools/image/gif-tools/info` | GIF मेटाडेटा प्राप्त करें (फ़्रेम गिनती, आयाम, अवधि) |
| `POST` | `/api/v1/tools/pdf/pdf-to-image/info` | PDF मेटाडेटा प्राप्त करें (पेज गिनती, आयाम) |
| `POST` | `/api/v1/tools/pdf/pdf-to-image/preview` | किसी विशिष्ट PDF पेज का प्रीव्यू जेनरेट करें |
| `POST` | `/api/v1/tools/pdf/pdf-to-jpg/info` | समर्पित JPG प्रीसेट के लिए PDF मेटाडेटा प्राप्त करें |
| `POST` | `/api/v1/tools/pdf/pdf-to-jpg/preview` | एक JPG प्रीसेट PDF पेज प्रीव्यू जेनरेट करें |
| `POST` | `/api/v1/tools/pdf/pdf-to-png/info` | समर्पित PNG प्रीसेट के लिए PDF मेटाडेटा प्राप्त करें |
| `POST` | `/api/v1/tools/pdf/pdf-to-png/preview` | एक PNG प्रीसेट PDF पेज प्रीव्यू जेनरेट करें |
| `POST` | `/api/v1/tools/pdf/pdf-to-tiff/info` | समर्पित TIFF प्रीसेट के लिए PDF मेटाडेटा प्राप्त करें |
| `POST` | `/api/v1/tools/pdf/pdf-to-tiff/preview` | एक TIFF प्रीसेट PDF पेज प्रीव्यू जेनरेट करें |
| `POST` | `/api/v1/tools/image/svg-to-raster/batch` | कई SVG को बैच में रास्टर में कन्वर्ट करें |
| `POST` | `/api/v1/tools/image/image-enhancement/analyze` | इमेज गुणवत्ता का विश्लेषण करें और एन्हांसमेंट अनुशंसाएँ लौटाएँ |
| `POST` | `/api/v1/tools/image/optimize-for-web/preview` | लाइव पैरामीटर ट्यूनिंग के लिए हल्का प्रीव्यू। साइज़ हेडर के साथ ऑप्टिमाइज़्ड इमेज लौटाता है। |

## बैच प्रोसेसिंग {#batch-processing}

एक सामान्य बैच-सक्षम टूल को एक साथ कई फ़ाइलों पर लागू करें। एक ZIP संग्रह लौटाता है। कस्टम मल्टी-फ़ाइल या मल्टी-स्टेप रूट, जैसे PDF साइनिंग और PDF-से-इमेज प्रीसेट रूट, सामान्य `/batch` रूट के बजाय अपना स्वयं का एंडपॉइंट अनुबंध उपयोग करते हैं।

`ocr-pdf` टूल इस सामान्य `/batch` रूट का समर्थन करता है।

```bash example
curl -X POST http://localhost:1349/api/v1/tools/image/compress/batch \
  -H "Authorization: Bearer <token>" \
  -F "files=@a.jpg" \
  -F "files=@b.jpg" \
  -F "files=@c.jpg" \
  -F 'settings={"quality":80}'
```

समानांतरता `CONCURRENT_JOBS` द्वारा नियंत्रित होती है (डिफ़ॉल्ट: CPU कोर से स्वतः पहचाना जाता है)। `MAX_BATCH_SIZE` प्रति बैच फ़ाइलों की संख्या सीमित करता है (डिफ़ॉल्ट: 100; असीमित के लिए 0 सेट करें)।

## पाइपलाइन {#pipelines}

### एक पाइपलाइन निष्पादित करें {#execute-a-pipeline}

```bash example
# Single file
curl -X POST http://localhost:1349/api/v1/pipeline/execute \
  -H "Authorization: Bearer <token>" \
  -F "file=@input.jpg" \
  -F 'pipeline={"steps":[
    {"toolId":"resize","settings":{"width":1200}},
    {"toolId":"compress","settings":{"quality":80}},
    {"toolId":"watermark-text","settings":{"text":"© 2025"}}
  ]}'

# Batch (multiple files → ZIP)
curl -X POST http://localhost:1349/api/v1/pipeline/batch \
  -H "Authorization: Bearer <token>" \
  -F "files=@a.jpg" \
  -F "files=@b.jpg" \
  -F 'pipeline={"steps":[{"toolId":"resize","settings":{"width":800}}]}'
```

हर चरण का आउटपुट अगले चरण का इनपुट होता है। पाइपलाइन डिफ़ॉल्ट रूप से 20 चरणों की अनुमति देती हैं, जो `MAX_PIPELINE_STEPS` के माध्यम से कॉन्फ़िगर करने योग्य है। सीमा हटाने के लिए `MAX_PIPELINE_STEPS=0` सेट करें।

### पाइपलाइन सहेजें और प्रबंधित करें {#save-and-manage-pipelines}

| मेथड | पथ | विवरण |
|--------|------|-------------|
| `POST` | `/api/v1/pipeline/save` | एक नामित पाइपलाइन सहेजें (`name`, `description`, `steps[]`) |
| `GET` | `/api/v1/pipeline/list` | सहेजी गई पाइपलाइन की सूची बनाएँ (एडमिन सभी देखते हैं; उपयोगकर्ता अपनी देखते हैं) |
| `GET` | `/api/v1/pipeline/:id` | सहेजी गई पाइपलाइन पढ़ें (स्वामी, एडमिन या स्वामी रहित पुरानी पाइपलाइन) |
| `PUT` | `/api/v1/pipeline/:id` | पाइपलाइन का नाम, विवरण और चरण अपडेट करें (स्वामी या एडमिन) |
| `DELETE` | `/api/v1/pipeline/:id` | हटाएँ (मालिक या एडमिन) |
| `GET` | `/api/v1/pipeline/tools` | पाइपलाइन चरणों के लिए मान्य टूल ID की सूची बनाएँ, साथ में नाम, मोडैलिटी और स्वीकृत इनपुट जब टूल में कैटलॉग मेटाडेटा हो |

## प्रगति ट्रैकिंग {#progress-tracking}

लंबे समय तक चलने वाले जॉब, क्यू किए गए टूल, बैच जॉब, और पाइपलाइन Server-Sent Events के माध्यम से रीयल-टाइम प्रगति उत्सर्जित करते हैं। किसी भी दूसरे एंडपॉइंट की तरह स्ट्रीम के लिए भी ऑथेंटिकेशन ज़रूरी है: `Authorization` हेडर में सेशन टोकन या API की भेजें (ब्राउज़र सेशन कुकी पर निर्भर रह सकता है)। इसे केवल जॉब का मालिक, `files:all` वाला उपयोगकर्ता, या फ़ीचर इंस्टॉल जॉब के लिए `features:manage` वाला उपयोगकर्ता पढ़ सकता है। बाकी सभी को `404` मिलता है।

```bash
# Connect to the SSE stream (jobId is in the JSON response body from the tool endpoint)
curl -N http://localhost:1349/api/v1/jobs/<jobId>/progress \
  -H "Authorization: Bearer <token>"
```

इवेंट फ़ॉर्मेट:
```
data: {"jobId":"...","type":"single","phase":"processing","stage":"Upscaling","percent":42}
data: {"jobId":"...","type":"single","phase":"complete","percent":100,"result":{"downloadUrl":"/api/v1/download/..."}}
data: {"jobId":"...","type":"batch","status":"processing","completedFiles":2,"totalFiles":5,"failedFiles":0,"errors":[]}
data: {"jobId":"...","type":"batch","status":"failed","completedFiles":0,"totalFiles":5,"failedFiles":5,"errors":[{"filename":"","error":"FFmpeg is not available: Check FFMPEG_PATH"}],"code":"ENGINE_UNAVAILABLE","details":"Check FFMPEG_PATH"}
data: {"jobId":"...","type":"batch","status":"completed","completedFiles":5,"totalFiles":5,"failedFiles":0,"errors":[],"result":{"downloadUrl":"/api/v1/download/...","fileResults":{}}}
```

जब कुछ फ़ाइलें पूरी होने के बाद किसी बैच को रद्द किया जाता है, तो वर्कर पूरी हुई फ़ाइलों को पैकेज करता है और स्ट्रीम को एक टर्मिनल `status: "completed"` फ़्रेम के साथ बंद करता है जो आंशिक ZIP को `result` के रूप में ले जाता है। वही जॉब `GET /api/v1/jobs/:jobId` से `status: "canceled"` के रूप में पढ़ा जाता है। यह अंतर जानबूझकर है: स्ट्रीम completed शब्दावली का पुनः उपयोग करता है ताकि टर्मिनल परिणाम की प्रतीक्षा करने वाले क्लाइंट जो बन चुका है उसे फिर भी डाउनलोड करें, और जॉब्स एंडपॉइंट ही एकमात्र जगह है जहाँ रद्द किए गए बैच को पूरी तरह चले बैच से अलग पहचाना जा सकता है। `completed` फ़्रेम को “हो गया, `result` मौजूद हो तो डाउनलोड करें” मानें, “हर फ़ाइल पूरी हो गई” नहीं।

आप `POST /api/v1/jobs/:jobId/cancel` के साथ किसी क्यू किए गए या चल रहे जॉब के लिए रद्दीकरण का अनुरोध कर सकते हैं। प्रतिक्रिया `{"canceled":true|false}` है।

### जॉब स्थिति {#job-status}

`GET /api/v1/jobs/:jobId` कनेक्शन खुला रखे बिना किसी जॉब की सहेजी गई स्थिति लौटाता है। `202` प्रतिक्रिया के बाद इसे पोल करें, या स्ट्रीम टूटने पर इसका सहारा लें। इस पर प्रगति स्ट्रीम वाले ही एक्सेस नियम लागू होते हैं।

On a restricted no-login instance, job history (`GET /api/v1/jobs`), job status, cancellation, restore, input download, and the progress stream (`GET /api/v1/jobs/:jobId/progress`) return `403` with code `JOB_CONTROL_DISABLED`. A `202` answer carries a per-job token in its `progressUrl`; following that URL keeps the visitor's own run streaming without sharing another visitor's job. The output download (`GET /api/v1/download/:jobId/:filename`) stays open by its unguessable job id.

```bash
curl http://localhost:1349/api/v1/jobs/<jobId> \
  -H "Authorization: Bearer <token>"
# Returns: {"jobId":"...","status":"completed","createdAt":"...","progress":{"percent":100},"result":{"downloadUrl":"/api/v1/download/..."},"progressUrl":"/api/v1/jobs/.../progress"}
```

`status` इनमें से एक होता है: `queued`, `processing`, `completed`, `failed`, या `canceled`। विफल जॉब में `error.message` होता है, और उपलब्ध होने पर `error.code` भी। रद्द किए गए जॉब में फिर भी आंशिक `result` हो सकता है, जैसे पूरी हो चुकी फ़ाइलों का ZIP, इसलिए जब भी `result` मौजूद हो उसे पढ़ें। प्रोग्रेस स्ट्रीम उसी जॉब को उसी `result` के साथ `status: "completed"` बताता है (देखें [प्रगति ट्रैकिंग](#progress-tracking)), इसलिए यह जानने के लिए कि बैच रद्द हुआ या नहीं, `status` यहाँ पढ़ें, स्ट्रीम से नहीं।

## सिग्नेचर हैंडऑफ़ {#signature-handoff}

`sign-pdf` टूल किसी फ़ोन से हस्ताक्षर ले सकता है। हस्ताक्षर कार्य के लिए एक हैंडऑफ़ सत्र बनाएं, `/sign/<token>` को QR कोड के रूप में प्रस्तुत करें, और तब तक मतदान करें जब तक कि फ़ोन PNG अपलोड न कर दे। डेस्कटॉप मार्गों को सत्र टोकन की आवश्यकता होती है; दो सार्वजनिक मार्ग केवल हैंडऑफ़ टोकन लेते हैं।

| मेथड | पथ | पहुँच | विवरण |
|--------|------|--------|-------------|
| `POST` | `/api/v1/tools/pdf/sign-pdf/handoff` | प्रमाणित | `jobId` से एक सत्र बनाएं। `201` के साथ सत्र आईडी, टोकन, मोबाइल पथ और समाप्ति लौटाता है। |
| `GET` | `/api/v1/tools/pdf/sign-pdf/handoff/:sessionId?jobId=...` | प्रमाणित | सत्र की जाँच करें. हस्ताक्षर के साथ pending स्थिति, या ready लौटाता है। केवल उसी कार्य की जाँच करने वाला निर्माता ही इसे पढ़ सकता है। |
| `GET` | `/api/v1/sign-pdf-handoff/:token` | सार्वजनिक | फ़ोन लिंक की जाँच करता है. pending या used स्थिति और समाप्ति लौटाता है। |
| `POST` | `/api/v1/sign-pdf-handoff/:token/signature` | सार्वजनिक | 1 एमबी तक एक पीएनजी हस्ताक्षर अपलोड करें। `{"ok":true}` लौटाता है। |

टोकन फ़ोन को मिलने वाली संपूर्ण क्षमता है। यह एक बार वैध होता है, पांच मिनट के बाद समाप्त हो जाता है, और किसी दस्तावेज़, कार्य पंक्ति या उपयोगकर्ता डेटा तक नहीं पहुंचता है। एक लिंक एक अपलोड स्वीकार करता है; पहला मतदान जो हस्ताक्षर पाता है वह उसका उपभोग करता है। `404` का अर्थ है कि लिंक कभी अस्तित्व में नहीं था, `409` का अर्थ है कि यह पहले से ही उपयोग किया गया था, और `410` का अर्थ है कि यह समाप्त हो गया है। एक गैर-पीएनजी अपलोड को `415` मिलता है, एक गुम या अमान्य छवि को `400` मिलता है, और 1 एमबी से अधिक के अपलोड को `413` मिलता है। इन मार्गों पर प्रति मार्ग कोई दर सीमा निर्धारित नहीं है; वैश्विक सीमक अभी भी लागू है.

```bash
# Desktop: create the session, then poll it
curl -X POST http://localhost:1349/api/v1/tools/pdf/sign-pdf/handoff \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"jobId":"<signing-job-id>"}'

curl "http://localhost:1349/api/v1/tools/pdf/sign-pdf/handoff/<sessionId>?jobId=<signing-job-id>" \
  -H "Authorization: Bearer <token>"

# Phone: upload the captured signature to the public link
curl -X POST http://localhost:1349/api/v1/sign-pdf-handoff/<token>/signature \
  -F "file=@signature.png"
```

## PDF Editor {#pdf-editor}

[PDF Editor](/hi/guide/pdf-editor) एक edit document से काम करता है: एक JSON ऑब्जेक्ट जिसमें पृष्ठों का क्रम और हर बदलाव सूचीबद्ध होता है। सर्वर उसे PDF पर लागू करता है और परिणाम लौटाता है। आप वही रूट उपयोग कर सकते हैं जो वेब editor करता है। हर रूट को अन्य टूल जैसा ही प्रमाणीकरण चाहिए और वह `/api/v1/tools/pdf/edit-pdf` के अंतर्गत है।

इमेज, जोड़ी जाने वाली PDF या सर्टिफ़िकेट के बिना एक बार के संपादन के लिए सत्र छोड़ दें और `file` तथा `ops` को एक ही अनुरोध में `POST /api/v1/tools/pdf/edit-pdf` पर भेजें।

### सत्र प्रवाह {#pdf-editor-session-flow}

नीचे के पथ `/api/v1/tools/pdf/edit-pdf` के सापेक्ष हैं।

| मेथड | पथ | विवरण |
|--------|------|-------------|
| `POST` | `/session` | Multipart `file`, वैकल्पिक `password` और `fileId` (लाइब्रेरी की फ़ाइल)। पहले कुछ पृष्ठों के लिए दस्तावेज़ के पृष्ठ, टेक्स्ट span, एनोटेशन, फ़ॉर्म फ़ील्ड और रूपरेखा के साथ `{"sessionId", "inspect"}` लौटाता है। बड़ी फ़ाइल `jobId` के साथ `202` लौटाती है; जॉब पूरा होने पर वही बॉडी `/session/:id/inspect-result/:jobId` से पढ़ें। |
| `GET` | `/session/:id/inspect?from=0&to=19` | शून्य-आधारित रेंज के पृष्ठ विवरण, प्रति कॉल अधिकतम 20 पृष्ठ। |
| `POST` | `/session/:id/assets` | Multipart जिसमें पहले `kind`, फिर `file`। `kind` है `image`, `pdf` (जोड़े जाने वाले पृष्ठ), `cert` (`.p12` या `.pfx`, अधिकतम 100 KB) या `attachment`। `{"assetId"}` लौटाता है; `pdf` अपना `inspect` भी लौटाता है। edit document से इस id का संदर्भ दें। |
| `GET` | `/session/:id/signatures` | फ़ाइल में पहले से मौजूद डिजिटल हस्ताक्षर: हस्ताक्षरकर्ता, समय, `intact`, `modifiedAfter`, `coversWholeDocument`। `trusted` हमेशा `false` रहता है; ऑनलाइन कुछ नहीं जाँचा जाता। |
| `POST` | `/session/:id/ocr` | JSON `{"language":"eng"}`। OCR चलाता है, सत्र की PDF को खोजने योग्य परिणाम से बदल देता है और `{"ocr", "inspect"}` लौटाता है। |
| `GET` | `/session/:id/source` | सत्र की वर्तमान PDF (पासवर्ड देने पर डिक्रिप्ट की हुई)। |
| `GET` | `/fonts/:fontId/:style` | editor के साथ आने वाली एक फ़ॉन्ट फ़ाइल। |
| `POST` | `/` | सेव: `sessionId` (या `file` और `password`), `ops`, और वैकल्पिक रूप से `clientJobId`, `fileId` और `saveMode`। सामान्य टूल पेलोड के साथ `warnings`, `replaceSkipped` और `readOnlyFilled` लौटाता है; लंबा सेव `202` लौटाता है और वही फ़ील्ड जॉब के पूर्णता `result` में आती हैं। |
| `DELETE` | `/session/:id` | सत्र समाप्त करें और उसकी फ़ाइलें हटाएँ। |

सत्र उसी उपयोगकर्ता के होते हैं जिसने उन्हें बनाया, और `PDF_EDITOR_SESSION_TTL_HOURS` तक निष्क्रिय रहने पर समाप्त हो जाते हैं। सत्र, inspect, OCR और हस्ताक्षर कॉल `MAX_AI_JOBS_PER_USER` में गिने जाते हैं, इसलिए उन्हें एक-एक करके चलाएँ। कुछ गलत होने पर रूट क्या लौटाते हैं, इसके लिए [PDF editor त्रुटि कोड](/hi/api/errors#pdf-editor-codes) देखें।

```bash
# 1. Open a session
curl -X POST http://localhost:1349/api/v1/tools/pdf/edit-pdf/session \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf"
# {"sessionId":"<id>","inspect":{...}}

# 2. Save edits
curl -X POST http://localhost:1349/api/v1/tools/pdf/edit-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "sessionId=<id>" \
  -F "ops=<edit.json"

# 3. Close the session
curl -X DELETE http://localhost:1349/api/v1/tools/pdf/edit-pdf/session/<id> \
  -H "Authorization: Bearer si_your-api-key"
```

### edit document {#pdf-editor-ops}

सर्वर `ops` को `packages/shared/src/pdf-editor/ops.ts` (`editDocumentSchema`) के स्कीमा से सत्यापित करता है और पहली समस्याओं का नाम बताने वाली `details` स्ट्रिंग के साथ `INVALID_OPS` कोड वाला `400` लौटाता है। वैकल्पिक फ़ील्ड अपने डिफ़ॉल्ट लेती हैं।

| फ़ील्ड | सामग्री |
|-------|----------|
| `version` | हमेशा `1`। |
| `pages` | क्रम में आउटपुट पृष्ठ सूची। हर प्रविष्टि का एक अद्वितीय `id` और `0`, `90`, `180` या `270` का `rotate` होता है, और वह इनमें से एक है: `{"kind":"source","source":"base","index":N}` (सत्र की PDF का पृष्ठ N, शून्य-आधारित, या `source` को जोड़ी गई PDF के asset id पर सेट करें), `{"kind":"blank","width","height"}` (पॉइंट में) या `{"kind":"image","assetId","width","height"}`। वैकल्पिक `cropBox` क्रॉप तय करता है। सूची से छोड़ा गया source पृष्ठ हटा दिया जाता है। |
| `objects` | जो कुछ जोड़ा या बदला गया। हर एक का एक अद्वितीय `id`, `pages` से एक `pageId` और एक `type` होता है। |
| `document` | `formValues` (फ़ील्ड के नाम से), `deleteFields`, `redactSearch`, `replaceAll`, `bookmarks`, `metadata`, `pageLabels`, `headerFooter`, `bates`, `watermark` और `attachments`। |
| `export` | `flatten`, `scrubMetadata`, `linearize`, `encrypt` (पासवर्ड और अनुमतियाँ) और `digitalSignature` (एक `cert` asset, उसका पासवर्ड, एक फ़ील्ड, और वैकल्पिक कारण, स्थान और संपर्क)। |

ज्यामिति बिना घुमाए गए पृष्ठ स्पेस में PDF पॉइंट में है, जिसका मूल बिंदु ऊपर बाएँ है। रंग `#rrggbb` हैं। `inspect` प्रतिक्रिया आपको वे span, बॉक्स और xref देती है जिनसे आप बना सकते हैं।

ऑब्जेक्ट के `type` मान:

| `type` | उद्देश्य |
|--------|---------|
| `textEdit` | एक मौजूदा टेक्स्ट span बदलें: `bbox`, `origin`, `dir`, `originalText`, `text`, `font`, `originalFont`, `size`, `color`। |
| `textBox` | नया टेक्स्ट: `rect`, `text`, `font`, `size`, `color`, साथ में संरेखण, पृष्ठभूमि, बॉर्डर, घुमाव और अपारदर्शिता। `mode` `content` या `annotation` है। |
| `image` | रखी गई इमेज: `rect`, `assetId`, घुमाव, अपारदर्शिता, क्रॉप। |
| `whiteout` | भरी हुई आयत। सामग्री को ढँकती है, हटाती नहीं। |
| `link` | `url` (`http`, `https`, `mailto`) या `page` लक्ष्य वाला क्लिक करने योग्य `rect`। |
| `markup` | `quads` पर `highlight`, `underline`, `strikeout` या `squiggly`। |
| `note`, `ink`, `shape`, `stamp`, `measure` | नेटिव एनोटेशन: स्टिकी नोट, फ़्रीहैंड स्ट्रोक, आकृतियाँ (rect, ellipse, line, arrow, polyline, polygon, cloud), स्टैम्प और माप। एनोटेशन में टिप्पणी टेक्स्ट, जवाब और समीक्षा स्थिति वाला वैकल्पिक `meta` होता है। |
| `redaction` | `rects` के नीचे स्थायी निष्कासन, `fill` और वैकल्पिक `overlayText` के साथ। |
| `formField` | नया या बदला हुआ फ़ॉर्म फ़ील्ड: text, checkbox, radio, combo, list, signature या button। |
| `annotPatch`, `annotDelete`, `widgetDelete` | `xref` से किसी मौजूदा एनोटेशन या विजेट को बदलें या हटाएँ। |

फ़ॉन्ट `family` से चुने जाते हैं: `noto-sans`, `noto-serif`, `noto-sans-mono`, `helvetica`, `times` या `courier` जैसा कैटलॉग id, कोई CJK या स्क्रिप्ट परिवार, या `original` जो span के embedded फ़ॉन्ट को तब दोबारा उपयोग करता है जब वह टेक्स्ट को समेटता हो। पृष्ठों, ऑब्जेक्ट, edit document के आकार और जोड़ी गई फ़ाइलों पर सीमाएँ लागू होती हैं; [Configuration](/hi/guide/configuration#processing-limits) में `PDF_EDITOR_*` variables देखें।

यह document पृष्ठ 1 पर एक टेक्स्ट बॉक्स जोड़ता है, एक पंक्ति हाइलाइट करता है, एक आयत redact करता है और एक फ़ॉर्म फ़ील्ड भरता है:

```json
{
  "version": 1,
  "pages": [{ "id": "p1", "kind": "source", "source": "base", "index": 0, "rotate": 0 }],
  "objects": [
    {
      "id": "t1",
      "pageId": "p1",
      "type": "textBox",
      "rect": { "x0": 72, "y0": 72, "x1": 300, "y1": 100 },
      "text": "Reviewed",
      "font": { "family": "noto-sans" },
      "size": 14,
      "color": "#1f2937"
    },
    {
      "id": "h1",
      "pageId": "p1",
      "type": "markup",
      "subtype": "highlight",
      "quads": [[{ "x": 72, "y": 200 }, { "x": 300, "y": 200 }, { "x": 72, "y": 214 }, { "x": 300, "y": 214 }]],
      "color": "#ffd400",
      "opacity": 0.5
    },
    {
      "id": "r1",
      "pageId": "p1",
      "type": "redaction",
      "rects": [{ "x0": 72, "y0": 300, "x1": 240, "y1": 320 }]
    }
  ],
  "document": { "formValues": { "fullName": "Ada Lovelace" } },
  "export": { "scrubMetadata": true }
}
```

सेव के परिणामों में `warnings` हो सकती हैं: ऐसे ऑब्जेक्ट जिनमें एक `code` (उदाहरण के लिए `FONT_FALLBACK`, `TEXT_OVERFLOW`, `SIGNATURE_INVALIDATED`, `REDACT_NO_MATCH`), संबंधित `objectId` और एक संदेश होता है। चेतावनी सेव को विफल नहीं करती। `replaceSkipped` उन find-and-replace मिलानों को गिनता है जो अलग-अलग शैली के टेक्स्ट को पार करते थे, और `readOnlyFilled` उन read-only फ़ील्ड के नाम बताता है जो फिर भी भर दी गईं।

## फ़ाइल लाइब्रेरी {#file-library}

संस्करण इतिहास के साथ स्थायी फ़ाइल संग्रहण।

| मेथड | पथ | विवरण |
|--------|------|-------------|
| `POST` | `/api/v1/upload` | वर्कस्पेस में फ़ाइलें अपलोड करें (अस्थायी प्रोसेसिंग) |
| `POST` | `/api/v1/files/upload` | स्थायी फ़ाइल लाइब्रेरी में फ़ाइलें अपलोड करें |
| `POST` | `/api/v1/files/save-result` | किसी टूल प्रोसेसिंग परिणाम को एक नए फ़ाइल संस्करण के रूप में सहेजें |
| `GET` | `/api/v1/files` | सहेजी गई फ़ाइलों की सूची बनाएँ (पृष्ठांकित, खोज के साथ) |
| `GET` | `/api/v1/files/:id` | फ़ाइल मेटाडेटा + संस्करण श्रृंखला प्राप्त करें |
| `GET` | `/api/v1/files/:id/download` | फ़ाइल डाउनलोड करें |
| `GET` | `/api/v1/files/:id/thumbnail` | 300px JPEG थंबनेल प्राप्त करें |
| `DELETE` | `/api/v1/files` | फ़ाइलें और उनकी संस्करण श्रृंखलाएँ बल्क में हटाएँ (बॉडी: `{ ids: [...] }`) |
| `POST` | `/api/v1/files/download` | कई फ़ाइलें एक ZIP के रूप में download करें (बॉडी: `{ ids: [...] }`) |
| `POST` | `/api/v1/files/restore` | हटाने के एक घंटे के भीतर हटाई गई फ़ाइलों और उनकी संस्करण श्रृंखलाओं को पुनर्स्थापित करें (बॉडी: `{ ids: [...] }`) |
| `POST` | `/api/v1/fetch-urls` | URL-आधारित आयात के लिए रिमोट URL को वर्कस्पेस में लाएँ |
| `POST` | `/api/v1/preview` | एक ब्राउज़र-संगत WebP प्रीव्यू जेनरेट करें (HEIC/HEIF/RAW फ़ॉर्मेट के लिए) |
| `GET` | `/api/v1/files/:id/preview` | किसी सहेजी गई PDF, ऑफ़िस डॉक्यूमेंट, वीडियो, या ऑडियो फ़ाइल के लिए कैश किया गया या जेनरेट किया गया ब्राउज़र-संगत प्रीव्यू स्ट्रीम करें |
| `POST` | `/api/v1/preview/generate` | अपलोड की गई मीडिया फ़ाइल के लिए पहले सहेजे बिना एक ऑन-डिमांड MP4 या MP3 प्रीव्यू जेनरेट करें |
| `GET` | `/api/v1/download/:jobId/:filename` | किसी वर्कस्पेस से एक संसाधित फ़ाइल डाउनलोड करें |

किसी टूल परिणाम को लाइब्रेरी में स्वतः सहेजने के लिए, किसी मौजूदा लाइब्रेरी फ़ाइल को संदर्भित करने वाले एक मल्टीपार्ट फ़ॉर्म फ़ील्ड के रूप में `fileId` शामिल करें। संसाधित परिणाम एक नए संस्करण के रूप में सहेजा जाएगा।

## परिणाम साझा करना {#result-sharing}

एक तैयार टूल परिणाम को सार्वजनिक लिंक के साथ साझा किया जा सकता है। लिंक `/s/<token>` पेज खोलता है, जिसमें कोई ऐप शेल नहीं है और किसी खाते की आवश्यकता नहीं है: यूआरएल में टोकन ही एकमात्र क्रेडेंशियल है। टोकन 43-वर्ण बेस 64url मान हैं, जिन्हें निर्माण के समय एक बार लौटाया जाता है और SHA-256 डाइजेस्ट के रूप में संग्रहीत किया जाता है, इसलिए पढ़ा गया डेटाबेस किसी लिंक को दोबारा नहीं चला सकता है।

| मेथड | पथ | पहुँच | विवरण |
|--------|------|--------|-------------|
| `POST` | `/api/v1/result-shares` | प्रमाणित | कॉल करने वाले के स्वामित्व वाले एक तैयार आउटपुट के लिए एक लिंक बनाएं। शरीर `{jobId,filename,expiresIn,password?}`; `201` रिटर्न `{id,token,path,expiresAt,passwordProtected,clamped}` |
| `DELETE` | `/api/v1/result-shares/:id` | प्रमाणित | एक लिंक निरस्त करें. निरस्त किया गया लिंक तुरंत समाधान करना बंद कर देता है |
| `GET` | `/api/v1/shares/:token` | सार्वजनिक | लिंक अनलॉक होने तक मेटाडेटा, या `{requiresPassword,expiresAt}` का समाधान करें |
| `POST` | `/api/v1/shares/:token/unlock` | सार्वजनिक | पासवर्ड जांचें और प्रति घंटा ब्राउज़र अनुदान सेट करें |
| `GET` | `/api/v1/shares/:token/content` | सार्वजनिक | पूर्वावलोकन के लिए स्ट्रीम बाइट्स। रेखापुंज छवियाँ इनलाइन, अन्य प्रकार अनुलग्नक के लिए बाध्य |
| `GET` | `/api/v1/shares/:token/download` | सार्वजनिक | अनुलग्नक के रूप में बाइट्स स्ट्रीम करें |

`expiresIn` `1h`, `24h`, या `7d` है। समाप्ति कभी भी परिणाम की अवधारण समय सीमा को समाप्त नहीं करती है, और `clamped: true` का कहना है कि समय सीमा ने इसे छोटा कर दिया है। वैकल्पिक पासवर्ड 4 से 128 अक्षरों का है। पांच गलत प्रयास पंद्रह मिनट के लिए लिंक को लॉक कर देते हैं और `429` का उत्तर `Retry-After` से देते हैं; एक सही पासवर्ड लिंक समाप्ति तक प्रति घंटा अनुदान निर्धारित करता है।

जब कार्य, आउटपुट, या शेष प्रतिधारण समाप्त हो जाए तो `404` के साथ प्रतिक्रिया बनाएं और साझाकरण अक्षम होने पर `403` के साथ प्रतिक्रिया बनाएं। यह उस उदाहरण पर होता है जिसका प्रत्येक विज़िटर एक ही प्रतिबंधित अनाम उपयोगकर्ता (#778) होता है, और वैकल्पिक-प्रमाणीकरण उदाहरणों पर तब तक होता है जब तक कोई साइन इन नहीं करता (#132)। अज्ञात, निरस्त, समाप्त हो चुके और स्वेप्ट लिंक सभी `404` के साथ प्रतिक्रिया करते हैं, कभी भी कोई अलग स्थिति नहीं होती जो टोकन के अस्तित्व की पुष्टि करती हो। एक पासवर्ड-सुरक्षित लिंक सामग्री और डाउनलोड मार्गों से `401` के साथ प्रतिक्रिया करता है जब तक कि `unlock` सफल नहीं हो जाता। `unlock` गलत पासवर्ड के लिए `401`, विकृत बॉडी के लिए `400` और मृत लिंक के लिए `404` के साथ प्रतिक्रिया करता है। किसी गुम या विदेशी लिंक के लिए रिवोक `404` के साथ प्रतिक्रिया देता है।

मेटाडेटा, सामग्री और डाउनलोड मार्ग `Cache-Control: private, no-store`, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, और `X-Robots-Tag: noindex, nofollow` भेजते हैं। `/s/<token>` पेज `robots` और `referrer` मेटा टैग भी सेट करता है। प्रति-मार्ग दर सीमा निर्धारित नहीं है, इसलिए वैश्विक सीमक लागू होता है।


## API की प्रबंधन {#api-key-management}

| मेथड | पथ | पहुँच | विवरण |
|--------|------|--------|-------------|
| `POST` | `/api/v1/api-keys` | प्रमाणित | नई की जेनरेट करें - एक बार दिखाई जाती है |
| `GET` | `/api/v1/api-keys` | प्रमाणित | कीज़ की सूची बनाएँ (name, id, lastUsedAt - कच्ची की नहीं) |
| `DELETE` | `/api/v1/api-keys/:id` | प्रमाणित | की हटाएँ |

## टीमें {#teams}

| मेथड | पथ | पहुँच | विवरण |
|--------|------|--------|-------------|
| `GET` | `/api/v1/teams` | एडमिन (`teams:manage`) | टीमों की सूची बनाएँ |
| `POST` | `/api/v1/teams` | एडमिन (`teams:manage`) | टीम बनाएँ |
| `PUT` | `/api/v1/teams/:id` | एडमिन (`teams:manage`) | टीम अपडेट करें (कम से कम एक फ़ील्ड आवश्यक है) |
| `DELETE` | `/api/v1/teams/:id` | एडमिन (`teams:manage`) | टीम हटाएँ (डिफ़ॉल्ट टीम या सदस्यों वाली टीमें नहीं हटा सकते) |

## सेटिंग्स {#settings}

रनटाइम कॉन्फ़िगरेशन मान्य कीज़ के एक बंद सेट का उपयोग करता है। पढ़ने के लिए `settings:read` और लिखने के लिए `settings:write` आवश्यक है; सुरक्षा और अनुपालन कीज़ के लिए क्रमशः `security:manage` या `compliance:manage` भी आवश्यक है। गोपनीय सेटिंग्स के लिए पूर्ण एडमिन अधिकार आवश्यक हैं, जबकि समर्पित एंडपॉइंट द्वारा प्रबंधित क्रेडेंशियल और स्थिति यहाँ केवल पढ़ने योग्य हैं। कोई भी मान लिखे जाने से पहले बल्क अपडेट को पूरी तरह मान्य किया जाता है।

| मेथड | पथ | विवरण |
|--------|------|-------------|
| `GET` | `/api/v1/settings` | सभी सेटिंग्स प्राप्त करें |
| `PUT` | `/api/v1/settings` | सेटिंग्स बल्क में अपडेट करें (की-वैल्यू जोड़ों के साथ JSON बॉडी) |
| `GET` | `/api/v1/settings/:key` | की के आधार पर एक विशिष्ट सेटिंग प्राप्त करें |

प्रतिनिधि कीज़: `disabledTools` (टूल ID का JSON ऐरे), `enableExperimentalTools` (बूलियन), `loginAttemptLimit` (सुरक्षा नीति), और `auditRetentionDays` (अनुपालन नीति)। अज्ञात कीज़ अस्वीकार की जाती हैं।

## प्राथमिकताएँ {#preferences}

प्रति-उपयोगकर्ता प्राथमिकताएँ इंस्टेंस सेटिंग्स से अलग हैं। कोई भी प्रमाणित उपयोगकर्ता अपने स्वयं के प्राथमिकता मानचित्र को पढ़ और अपडेट कर सकता है।

| मेथड | पथ | विवरण |
|--------|------|-------------|
| `GET` | `/api/v1/preferences` | वर्तमान उपयोगकर्ता की प्राथमिकताएँ `{ "preferences": { ... } }` के रूप में प्राप्त करें |
| `PUT` | `/api/v1/preferences` | वर्तमान उपयोगकर्ता के लिए एक या अधिक प्राथमिकता कीज़ अपसर्ट करें |

## सहेजे गए टूल प्रीसेट {#saved-tool-presets}

प्रीसेट एक टूल के लिए एक नामित सेटिंग ऑब्जेक्ट है, जिसका दायरा फ़ाइल लाइब्रेरी की तरह होता है: उपयोगकर्ता अपनी पंक्तियों को देखते हैं और बदलते हैं, और `files:all` प्रत्येक मालिक तक पहुंचता है। एक टूल पेज अपने पास मौजूद सेटिंग्स को सहेजता है और उन्हें वापस उसी फॉर्म में लोड करता है, इसलिए `settings` वही JSON ऑब्जेक्ट है जिसे टूल अनुरोध स्वीकार करता है। यह 16 KB तक सीमित है.

| मेथड | पथ | पहुँच | विवरण |
|--------|------|--------|-------------|
| `GET` | `/api/v1/tool-presets?toolId=<id>` | प्रमाणित | एक टूल के लिए उपयोगकर्ता के प्रीसेट को सबसे पहले सूचीबद्ध करें |
| `POST` | `/api/v1/tool-presets` | प्रमाणित | `{toolId,name,settings}` सहेजें और `201` के साथ `{preset}` लौटाएँ |
| `PATCH` | `/api/v1/tool-presets/:id` | प्रमाणित | प्रीसेट का नाम बदलें, उसकी सेटिंग्स बदलें, या दोनों |
| `DELETE` | `/api/v1/tool-presets/:id` | प्रमाणित | एक प्रीसेट हटाएं और `{ok:true}` लौटाएं |

प्रत्येक उपयोगकर्ता और उपकरण के नाम अद्वितीय हैं; एक डुप्लिकेट `409` का उत्तर `CONFLICT` के साथ देता है। एक गुम, विदेशी, या पहले से ही हटा दिया गया प्रीसेट `404` का उत्तर `NOT_FOUND` के साथ देता है, कभी भी `403` का नहीं। सत्यापन एक अज्ञात टूल आईडी, एक रिक्त या 80-अक्षर से अधिक नाम, और एक गैर-ऑब्जेक्ट या `400` और `VALIDATION_ERROR` के साथ 16 KB से अधिक सेटिंग्स पेलोड को अस्वीकार करता है। ये मार्ग वैश्विक सीमक का उपयोग करते हैं और प्रति-मार्ग कोई सीमा निर्धारित नहीं करते हैं।


## भूमिकाएँ {#roles}

विस्तृत अनुमतियों के साथ कस्टम भूमिका प्रबंधन।

भूमिका का निर्माण और परिवर्तन प्राधिकार नियंत्रण द्वारा सीमित हैं: प्रस्तावित या वर्तमान भूमिका कर्ता से उच्च पद की नहीं हो सकती, कर्ता की प्रभावी अनुमतियों से अधिक नहीं हो सकती, या कर्ता के टूल दायरे को विस्तृत नहीं कर सकती। API कुंजी स्कोप इस जाँच में शामिल होते हैं। किसी कस्टम भूमिका को हटाने के लिए उसके सदस्यों हेतु प्रयुक्त अंतर्निहित `user` फ़ॉलबैक भूमिका सौंपने का प्राधिकार भी आवश्यक है।

| मेथड | पथ | पहुँच | विवरण |
|--------|------|--------|-------------|
| `GET` | `/api/v1/roles` | एडमिन (`audit:read`) | उपयोगकर्ता गिनती के साथ सभी भूमिकाओं की सूची बनाएँ |
| `POST` | `/api/v1/roles` | एडमिन (`security:manage`) | एक कस्टम भूमिका बनाएँ (`name`, `description`, `permissions`) |
| `PUT` | `/api/v1/roles/:id` | एडमिन (`security:manage`) | एक कस्टम भूमिका अपडेट करें (अंतर्निहित भूमिकाओं को संशोधित नहीं कर सकते) |
| `DELETE` | `/api/v1/roles/:id` | एडमिन (`security:manage`) | एक कस्टम भूमिका हटाएँ (अंतर्निहित भूमिकाओं को नहीं हटा सकते; प्रभावित उपयोगकर्ता `user` भूमिका पर वापस आ जाते हैं) |

उपलब्ध अनुमतियाँ (17): `tools:use`, `files:own`, `files:all`, `apikeys:own`, `apikeys:all`, `pipelines:own`, `pipelines:all`, `settings:read`, `settings:write`, `users:manage`, `teams:manage`, `features:manage`, `system:health`, `audit:read`, `compliance:manage`, `webhooks:manage`, `security:manage`।

## ऑडिट लॉग {#audit-log}

सुरक्षा-संबंधी क्रियाओं की समीक्षा के लिए केवल-एडमिन एंडपॉइंट।

| मेथड | पथ | पहुँच | विवरण |
|--------|------|--------|-------------|
| `GET` | `/api/v1/audit-log` | एडमिन (`audit:read`) | वैकल्पिक फ़िल्टर के साथ पृष्ठांकित ऑडिट लॉग |

क्वेरी पैरामीटर:

| पैरामीटर | विवरण |
|-----------|-------------|
| `page` | पेज संख्या (डिफ़ॉल्ट: 1) |
| `limit` | प्रति पेज प्रविष्टियाँ (डिफ़ॉल्ट: 50, अधिकतम: 100) |
| `action` | क्रिया प्रकार द्वारा फ़िल्टर करें (जैसे `ROLE_CREATED`, `ROLE_DELETED`) |
| `ip` | स्रोत IP पते द्वारा फ़िल्टर करें |
| `from` | इस ISO 8601 तिथि के बाद की प्रविष्टियाँ फ़िल्टर करें |
| `to` | इस ISO 8601 तिथि से पहले की प्रविष्टियाँ फ़िल्टर करें |

## एनालिटिक्स {#analytics}

| मेथड | पथ | पहुँच | विवरण |
|--------|------|--------|-------------|
| `GET` | `/api/v1/config/analytics` | सार्वजनिक | प्रभावी एनालिटिक्स कॉन्फ़िगरेशन प्राप्त करें (PostHog की, Sentry DSN, सैंपल रेट)। जब एनालिटिक्स बंद हो, चाहे कंपाइल-टाइम बेक से हो या इंस्टेंस `analyticsEnabled` सेटिंग से, तब कीज़, DSN, और इंस्टेंस ID खाली रहते हैं। |
| `POST` | `/api/v1/feedback` | प्रमाणित | कॉन्फ़िगर किए गए PostHog प्रोजेक्ट में स्पष्ट उपयोगकर्ता फ़ीडबैक `feedback_submitted` के रूप में सबमिट करें। यह रूट एनालिटिक्स गेट का सम्मान करता है, सबमिशन को रेट-लिमिट करता है, जब तक `contactOk` true न हो तब तक संपर्क फ़ील्ड हटा देता है, और फ़ाइल सामग्री, फ़ाइल नाम, अपलोड पथ, या कच्चा निजी त्रुटि टेक्स्ट कभी स्वीकार नहीं करता। जब एनालिटिक्स अक्षम हो, तो यह `{ "ok": true, "accepted": false }` लौटाता है। |
| `PUT` | `/api/v1/settings` | एडमिन (`settings:write`) | इंस्टेंस-व्यापी ऑप्ट-आउट सेट करें। सभी के लिए एनालिटिक्स बंद करने हेतु एक JSON बॉडी `{ "analyticsEnabled": "false" }` भेजें, या इसे वापस चालू करने हेतु `"true"`। |

## फ़ीचर / AI बंडल {#features-ai-bundles}

AI फ़ीचर बंडल प्रबंधित करें (Docker वातावरण में AI मॉडल पैकेज इंस्टॉल/अनइंस्टॉल करें)। कस्टम ऑटोमेशन से किसी टूल को सक्षम करते समय टूल-स्तरीय इंस्टॉल एंडपॉइंट को प्राथमिकता दें: कुछ AI टूल को एक से अधिक साझा बंडल की आवश्यकता होती है, और यह एंडपॉइंट पहले से इंस्टॉल किए गए बंडल को छोड़ देता है और केवल गायब बंडल को क्यू करता है।

OCR एक कठिन निर्भरता के बजाय एक वैकल्पिक वृद्धि है। इसका `fast` Tesseract टियर बिना पैक के काम करता है; `POST /api/v1/admin/features/ocr/install` `balanced` और `best` के लिए Linux amd64 या arm64 पर हस्ताक्षरित RapidOCR पैक स्थापित करता है। सटीक OCR रनटाइम केवल CPU और NVIDIA होस्ट पर CPU का उपयोग करता है और इसके लिए कम से कम 4 GiB प्रभावी मेमोरी (कॉन्फ़िगर कंटेनर cgroup सीमा, अन्यथा होस्ट मेमोरी) की आवश्यकता होती है। SnapOtter `requiredMemoryBytes`, `effectiveMemoryBytes` और एक `insufficient-memory` संगतता कारण की रिपोर्ट करता है, और डाउनलोड से पहले एक असंगत इंस्टॉल को अस्वीकार कर देता है। यह मेमोरी आवश्यकता `fast` पर लागू नहीं होती है। लक्ष्य के आधार पर पैक को डाउनलोड करने के लिए लगभग 208-234 MiB और 409-488 MiB इंस्टॉल करना है; हस्ताक्षरित सूचकांक स्थापना के दौरान लागू किए गए सटीक आकारों को बांधता है।

| मेथड | पथ | पहुँच | विवरण |
|--------|------|--------|-------------|
| `GET` | `/api/v1/features` | प्रमाणित | सभी फ़ीचर बंडल और उनकी इंस्टॉल स्थिति की सूची बनाएँ |
| `POST` | `/api/v1/admin/features/:bundleId/install` | एडमिन (`features:manage`) | एक फ़ीचर बंडल इंस्टॉल करें (async, प्रगति ट्रैकिंग के लिए `jobId` लौटाता है) |
| `POST` | `/api/v1/admin/tools/:toolId/features/install` | एडमिन (`features:manage`) | किसी टूल के लिए आवश्यक हर बंडल इंस्टॉल करें; प्रति-बंडल queued/skipped स्थिति लौटाता है |
| `POST` | `/api/v1/admin/features/:bundleId/uninstall` | एडमिन (`features:manage`) | एक फ़ीचर बंडल अनइंस्टॉल करें और मॉडल फ़ाइलें साफ़ करें |
| `GET` | `/api/v1/admin/features/disk-usage` | एडमिन (`features:manage`) | AI मॉडल का कुल डिस्क उपयोग प्राप्त करें |
| `POST` | `/api/v1/admin/features/import` | व्यवस्थापक (`features:manage`) | एक लीगेसी AI बंडल (`file`) या एक हस्ताक्षरित ऑफ़लाइन OCR रिलीज़ (`index` प्लस `archive`) आयात करें |

एक एयर-गैप्ड OCR आयात में रिलीज़ के हस्ताक्षरित `ocr-runtime-index.json` और मिलान प्लेटफ़ॉर्म संग्रह शामिल होना चाहिए। SnapOtter ऑनलाइन इंस्टॉलेशन द्वारा उपयोग किए जाने वाले समान Ed25519 हस्ताक्षर, आर्टिफैक्ट हैश, संगतता, निष्कर्षण और धुआं-परीक्षण जांच लागू करता है:

```bash
curl -X POST http://localhost:1349/api/v1/admin/features/import \
  -H "Authorization: Bearer <admin-token>" \
  -F "index=@ocr-runtime-index.json" \
  -F "archive=@ocr-linux-amd64-cpu-py312.tar.gz"
```

arm64 पर `linux-arm64-cpu-py312` संग्रह का उपयोग करें। किसी अन्य लक्ष्य के लिए हस्ताक्षरित कलाकृति को स्थापित करने के बजाय अस्वीकार कर दिया जाता है।

## एडमिन संचालन {#admin-operations}

अवलोकनीयता, समर्थन, उपयोग रिपोर्टिंग, और बैकअप स्थिति के लिए संचालन एंडपॉइंट।

| मेथड | पथ | पहुँच | विवरण |
|--------|------|--------|-------------|
| `GET` | `/api/v1/admin/log-level` | एडमिन (`settings:write`) | वर्तमान रनटाइम लॉग स्तर पढ़ें |
| `POST` | `/api/v1/admin/log-level` | एडमिन (`settings:write`) | रनटाइम लॉग स्तर बदलें (`fatal`, `error`, `warn`, `info`, `debug`, `trace`, या `silent`) |
| `GET` | `/api/v1/metrics` | एडमिन (`system:health`) | टेक्स्ट फ़ॉर्मेट में Prometheus मेट्रिक्स |
| `GET` | `/api/v1/admin/support-bundle` | एडमिन (`system:health`) | एक संपादित नैदानिक समर्थन बंडल ZIP डाउनलोड करें |
| `GET` | `/api/v1/admin/usage` | एडमिन (`audit:read`) | उपयोग डैशबोर्ड डेटा, वैकल्पिक `days` क्वेरी पैरामीटर के साथ |
| `GET` | `/api/v1/admin/backup-status` | एडमिन (`system:health`) | अंतिम बैकअप मेटाडेटा और ताज़गी स्थिति पढ़ें |
| `POST` | `/api/v1/admin/backup-status` | एडमिन (`system:health`) | एक पूर्ण बैकअप रिकॉर्ड करें (`type`, वैकल्पिक `sizeBytes`, वैकल्पिक `notes`) |

## एंटरप्राइज़ APIs {#enterprise-apis}

ये रूट अपने संबंधित एंटरप्राइज़ फ़ीचर द्वारा लाइसेंस-गेटेड हैं। इनके लिए अभी भी सूचीबद्ध SnapOtter अनुमति आवश्यक है।

**पूर्ण अंतर्निहित एडमिन** का अर्थ है कि प्रमाणित कर्ता के पास `admin` भूमिका और एडमिन अनुमतियों का पूरा प्रभावी सेट है। ऐसा API कुंजी स्कोप जिसमें एडमिन की एक भी अनुमति छूट गई हो, योग्य नहीं है।

| मेथड | पथ | पहुँच | विवरण |
|--------|------|--------|-------------|
| `GET` | `/api/v1/enterprise/audit/export` | एडमिन (`audit:read`) | फ़िल्टर के साथ ऑडिट प्रविष्टियों को JSON या CSV के रूप में निर्यात करें |
| `GET` | `/api/v1/enterprise/config/export` | पूर्ण अंतर्निहित एडमिन | संपादित इंस्टेंस कॉन्फ़िग, कस्टम भूमिकाएँ, और टीमें निर्यात करें |
| `POST` | `/api/v1/enterprise/config/import` | पूर्ण अंतर्निहित एडमिन | कॉन्फ़िग आयात करें, वैकल्पिक ड्राई रन के साथ |
| `GET` | `/api/v1/enterprise/ip-allowlist` | एडमिन (`security:manage`) | कॉन्फ़िगर किया गया CIDR अनुमति-सूची पढ़ें |
| `PUT` | `/api/v1/enterprise/ip-allowlist` | एडमिन (`security:manage`) | सेल्फ़-लॉकआउट रोकथाम के साथ CIDR अनुमति-सूची अपडेट करें |
| `GET` | `/api/v1/enterprise/legal-hold` | एडमिन (`compliance:manage`) | उपयोगकर्ता और टीम लीगल होल्ड की सूची बनाएँ |
| `PUT` | `/api/v1/enterprise/legal-hold` | एडमिन (`compliance:manage`) | किसी उपयोगकर्ता या टीम पर एक लीगल होल्ड लागू करें या जारी करें |
| `POST` | `/api/v1/enterprise/scim/token` | पूर्ण अंतर्निहित एडमिन | एक SCIM बियरर टोकन जेनरेट करें, एक बार लौटाया जाता है |
| `DELETE` | `/api/v1/enterprise/scim/token` | पूर्ण अंतर्निहित एडमिन | वर्तमान SCIM बियरर टोकन रद्द करें |
| `GET` | `/api/v1/enterprise/siem/config` | एडमिन (`webhooks:manage`) | SIEM फ़ॉरवर्डिंग कॉन्फ़िग पढ़ें |
| `PUT` | `/api/v1/enterprise/siem/config` | एडमिन (`webhooks:manage`) | SIEM फ़ॉरवर्डिंग कॉन्फ़िग अपडेट करें |
| `GET` | `/api/v1/enterprise/webhooks` | एडमिन (`webhooks:manage`) | वेबहुक गंतव्यों की सूची बनाएँ |
| `POST` | `/api/v1/enterprise/webhooks` | एडमिन (`webhooks:manage`) | एक वेबहुक गंतव्य बनाएँ |
| `PUT` | `/api/v1/enterprise/webhooks/:index` | एडमिन (`webhooks:manage`) | एक वेबहुक गंतव्य अपडेट करें |
| `DELETE` | `/api/v1/enterprise/webhooks/:index` | एडमिन (`webhooks:manage`) | एक वेबहुक गंतव्य हटाएँ |
| `POST` | `/api/v1/enterprise/webhooks/:index/test` | एडमिन (`webhooks:manage`) | एक परीक्षण वेबहुक पेलोड भेजें |
| `POST` | `/api/v1/enterprise/users/:id/export` | एडमिन (`compliance:manage`) | एक GDPR उपयोगकर्ता निर्यात जॉब शुरू करें |
| `GET` | `/api/v1/enterprise/users/:id/export/:jobId` | एडमिन (`compliance:manage`) | GDPR निर्यात स्थिति और डाउनलोड URL पढ़ें |
| `DELETE` | `/api/v1/enterprise/users/:id/purge` | एडमिन (`compliance:manage`; लक्ष्य प्राधिकार) | पुष्टि के बाद किसी उपयोगकर्ता का डेटा स्थायी रूप से हटाएँ |
| `DELETE` | `/api/v1/enterprise/teams/:id/purge` | एडमिन (`compliance:manage`; सभी-सदस्य प्राधिकार) | पुष्टि के बाद किसी टीम का डेटा स्थायी रूप से हटाएँ |
| `GET` | `/api/v1/admin/version` | एडमिन (`system:health`) | ऐप, बिल्ड, Node, और स्कीमा संस्करण मेटाडेटा पढ़ें |
| `GET` | `/api/v1/admin/migrations/pending` | एडमिन (`system:health`) | पैकेज किए गए माइग्रेशन की लागू किए गए माइग्रेशन से तुलना करें |
| `GET` | `/api/v1/admin/upgrade-check` | एडमिन (`system:health`) | अपग्रेड रेडीनेस जाँचें चलाएँ |

### SCIM 2.0 {#scim-2-0}

SCIM डिस्कवरी एंडपॉइंट सार्वजनिक हैं। उपयोगकर्ता और समूह एंडपॉइंट के लिए ऊपर जेनरेट किया गया SCIM बियरर टोकन आवश्यक है। पुराने बिना संस्करण वाले टोकन अमान्य हैं और उन्हें किसी पूर्ण अंतर्निहित एडमिन द्वारा `so_scim_v2_...` टोकन के रूप में फिर से जारी किया जाना चाहिए।

| मेथड | पथ | पहुँच | विवरण |
|--------|------|--------|-------------|
| `GET` | `/api/v1/scim/v2/ServiceProviderConfig` | सार्वजनिक | SCIM सर्वर क्षमताएँ |
| `GET` | `/api/v1/scim/v2/Schemas` | सार्वजनिक | SCIM स्कीमा डिस्कवरी |
| `GET` | `/api/v1/scim/v2/ResourceTypes` | सार्वजनिक | SCIM संसाधन प्रकार डिस्कवरी |
| `GET` | `/api/v1/scim/v2/Users` | SCIM टोकन | उपयोगकर्ताओं की सूची बनाएँ, वैकल्पिक SCIM फ़िल्टर के साथ |
| `POST` | `/api/v1/scim/v2/Users` | SCIM टोकन | एक उपयोगकर्ता बनाएँ |
| `GET` | `/api/v1/scim/v2/Users/:id` | SCIM टोकन | एक उपयोगकर्ता प्राप्त करें |
| `PUT` | `/api/v1/scim/v2/Users/:id` | SCIM टोकन | एक उपयोगकर्ता को बदलें |
| `DELETE` | `/api/v1/scim/v2/Users/:id` | SCIM टोकन | एक उपयोगकर्ता को सॉफ़्ट निष्क्रिय करें |
| `GET` | `/api/v1/scim/v2/Groups` | SCIM टोकन | टीमों को SCIM समूहों के रूप में सूचीबद्ध करें |
| `POST` | `/api/v1/scim/v2/Groups` | SCIM टोकन | एक टीम बनाएँ |
| `GET` | `/api/v1/scim/v2/Groups/:id` | SCIM टोकन | एक टीम प्राप्त करें |
| `PUT` | `/api/v1/scim/v2/Groups/:id` | SCIM टोकन | एक टीम और समूह सदस्यता को बदलें |
| `DELETE` | `/api/v1/scim/v2/Groups/:id` | SCIM टोकन | एक टीम हटाएँ |

## मीम टेम्पलेट {#meme-templates}

मीम जेनरेटर टूल के लिए सहायक API।

| मेथड | पथ | पहुँच | विवरण |
|--------|------|--------|-------------|
| `GET` | `/api/v1/meme-templates` | प्रमाणित | टेक्स्ट बॉक्स स्थितियों के साथ सभी उपलब्ध मीम टेम्पलेट की सूची बनाएँ |
| `GET` | `/api/v1/meme-templates/full/:filename` | प्रमाणित | पूर्ण-आकार टेम्पलेट इमेज परोसें |
| `GET` | `/api/v1/meme-templates/thumbs/:filename` | प्रमाणित | टेम्पलेट थंबनेल परोसें |
| `GET` | `/api/v1/meme-templates/fonts/:filename` | प्रमाणित | मीम टेक्स्ट रेंडरिंग के लिए उपयोग की जाने वाली फ़ॉन्ट फ़ाइल परोसें |

## त्रुटि प्रतिक्रियाएँ {#error-responses}

सभी त्रुटियाँ JSON लौटाती हैं:

```json
{
  "error": "Human-readable message",
  "code": "MACHINE_READABLE_CODE"
}
```

| स्थिति | अर्थ |
|--------|---------|
| 400 | अमान्य अनुरोध / सत्यापन विफल |
| 401 | प्रमाणित नहीं |
| 403 | अपर्याप्त अनुमतियाँ |
| 404 | संसाधन नहीं मिला |
| 413 | फ़ाइल बहुत बड़ी (`MAX_UPLOAD_SIZE_MB` देखें) |
| 422 | सत्यापन के बाद प्रोसेसिंग विफल |
| 429 | रेट लिमिटेड (`RATE_LIMIT_PER_MIN` देखें) |
| 409 | आवश्यक AI फ़ीचर बंडल इंस्टॉल नहीं है (`FEATURE_NOT_INSTALLED`) |
| 500 | आंतरिक सर्वर त्रुटि |
| 503 | सर्वर अपलोड या परिणाम संग्रहीत नहीं कर सकता, या आवश्यक इंजन चला नहीं सकता। `code` बताता है कि कौन-सी स्थिति है। संग्रहण गड़बड़ी इनमें से एक है: `workspace-cap` (अपलोड शेष कार्यक्षेत्र संग्रहण में नहीं फ़िट होता), `disk-free-floor` (डिस्क खाली स्थान की निचली सीमा से नीचे है), `storage-full`, `storage-not-writable`, `storage-write-failed` या `storage-unavailable` (स्थानीय फ़ाइल सिस्टम या S3 सेवा तक नहीं पहुँचा जा सकता)। `ENGINE_UNAVAILABLE` का अर्थ है कि डिकोडर, ffprobe या qpdf नहीं चल सका। थोड़ी देर बाद पुनः प्रयास करें। संग्रहण गड़बड़ी स्थान खाली होने या संग्रहण सेवा ठीक होने पर हट जाती है; `ENGINE_UNAVAILABLE` तब हटती है जब कोई व्यवस्थापक इंजन की मरम्मत या पुनःस्थापना करता है। |
