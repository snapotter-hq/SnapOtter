---
description: "مرجع REST API الكامل. نقاط نهاية الأدوات، والمعالجة الدفعية، وخطوط المعالجة، ومكتبة الملفات، والمصادقة، والفرق، وعمليات الإدارة."
i18n_source_hash: 2be5240e2303
i18n_provenance: human
i18n_output_hash: 0f5275363b67
i18n_hash_version: 2
---

# مرجع REST API {#rest-api-reference}

تتوفر وثائق API تفاعلية مع أمثلة للطلبات والاستجابات على [http://localhost:1349/api/docs](http://localhost:1349/api/docs).

المواصفات القابلة للقراءة آليًا:
- `/api/v1/openapi.yaml` - مواصفات OpenAPI 3.1
- `/llms.txt` - ملخص ملائم لنماذج اللغة الكبيرة
- `/llms-full.txt` - وثائق كاملة ملائمة لنماذج اللغة الكبيرة

## حدود المعدل {#rate-limits}

كل عملية تخضع لمحدد المعدل العام، لذا يمكن لأي نقطة نهاية أن تعيد `429` عندما يتجاوز العميل نافذته، حتى إذا لم تحدد العملية حدًا خاصًا بها. العمليات التي لها حد خاص تسرد أيضًا `429` في استجاباتها. يخبر رأس `Retry-After` بموعد إعادة المحاولة.

## المصادقة {#authentication}

تتطلب جميع نقاط النهاية المصادقة ما لم يكن `AUTH_ENABLED=false`.

### رمز الجلسة {#session-token}

في التثبيت الجديد، يجب على الحساب الافتراضي `admin` تغيير كلمة مروره قبل أن يعمل استدعاء الأداة أدناه. راجع [تسجيل الدخول الأول](#first-login).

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

تنتهي صلاحية الجلسات بعد 7 أيام (قابلة للتهيئة عبر `SESSION_DURATION_HOURS`).

### تسجيل الدخول الأول {#first-login}

إلى أن يغيّر الحساب الافتراضي `admin` كلمة مروره، يتلقى رمز جلسته الرمز `403` مع رمز الخطأ `MUST_CHANGE_PASSWORD` من معظم نقاط النهاية، بما في ذلك استدعاءات الأدوات وإنشاء مفاتيح API. وينطبق الأمر نفسه على أي حساب أعاد مسؤول تعيين كلمة مروره. تشير استجابة تسجيل الدخول إلى ذلك بالحقل `user.mustChangePassword: true`. غيّر كلمة المرور باستخدام رمز الجلسة الناتج عن تسجيل الدخول:

```bash
curl -X POST http://localhost:1349/api/auth/change-password \
  -H "Authorization: Bearer <session-token>" \
  -H "Content-Type: application/json" \
  -d '{"currentPassword":"admin","newPassword":"<new-password>"}'
```

تبقى الجلسة التي أرسلت الطلب صالحة. يُسجَّل الخروج من جميع جلسات الحساب الأخرى وتُلغى جميع مفاتيح API الخاصة به. يؤدي تعيين `SKIP_MUST_CHANGE_PASSWORD=true` إلى إيقاف هذا الشرط، وهو مخصص لبيئات CI والتطوير.

### مفاتيح API {#api-keys}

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

تُسبق المفاتيح بـ `si_` وتُخزَّن كتجزئات scrypt، ويُعرض المفتاح الخام مرة واحدة فقط ولا يمكن استرجاعه أبدًا مرة أخرى.

### نقاط نهاية المصادقة {#auth-endpoints}

| الطريقة | المسار | الوصول | الوصف |
|--------|------|--------|-------------|
| `POST` | `/api/auth/login` | عام | تسجيل الدخول، والحصول على رمز الجلسة |
| `POST` | `/api/auth/logout` | مصادَق | إنهاء الجلسة الحالية |
| `GET` | `/api/auth/session` | مصادَق | التحقق من صحة الجلسة الحالية |
| `POST` | `/api/auth/change-password` | مصادَق | تغيير كلمة المرور الخاصة (يُبطل جميع الجلسات ومفاتيح API الأخرى) |
| `GET` | `/api/auth/users` | مسؤول | سرد جميع المستخدمين |
| `POST` | `/api/auth/register` | مسؤول (`users:manage`؛ صلاحية الدور المقترح) | إنشاء مستخدم جديد |
| `PUT` | `/api/auth/users/:id` | مسؤول (`users:manage`؛ صلاحية الهدف) | تحديث دور المستخدم أو فريقه |
| `POST` | `/api/auth/users/:id/reset-password` | مسؤول (`users:manage`؛ صلاحية الهدف) | إعادة تعيين كلمة مرور المستخدم |
| `DELETE` | `/api/auth/users/:id` | مسؤول (`users:manage`؛ صلاحية الهدف) | حذف مستخدم |
| `GET` | `/api/v1/config/auth` | عام | التحقق مما إذا كانت المصادقة مُفعَّلة وأي طرق SSO متاحة |
| `POST` | `/api/auth/mfa/enroll` | مصادَق | بدء تسجيل المصادقة متعددة العوامل TOTP MFA. يتطلب ميزة `mfa` للمؤسسات |
| `POST` | `/api/auth/mfa/verify` | مصادَق | تأكيد تسجيل MFA باستخدام رمز TOTP |
| `POST` | `/api/auth/mfa/complete` | عام | إكمال تحدي تسجيل دخول MFA معلّق |
| `POST` | `/api/auth/mfa/disable` | مصادَق | تعطيل MFA للمستخدم الحالي |
| `POST` | `/api/auth/users/:id/mfa/reset` | مسؤول (`users:manage`؛ صلاحية الهدف) | إعادة تعيين MFA لمستخدم |
| `GET` | `/api/auth/oidc/login` | عام | بدء تسجيل دخول OIDC عند تفعيل OIDC |
| `GET` | `/api/auth/oidc/callback` | عام | استدعاء تفويض OIDC |
| `GET` | `/api/auth/saml/metadata` | عام | XML لبيانات وصف SAML SP عند تفعيل SAML |
| `GET` | `/api/auth/saml/login` | عام | بدء تسجيل دخول SAML |
| `POST` | `/api/auth/saml/callback` | عام | خدمة استهلاك تأكيدات SAML |

عند تفعيل MFA لمستخدم، يُرجع `POST /api/auth/login` القيمة `{"requiresMfa":true,"mfaToken":"..."}` بدلًا من رمز الجلسة. أرسل ذلك `mfaToken` إضافةً إلى رمز TOTP أو رمز استرداد إلى `/api/auth/mfa/complete`.

`GET /api/v1/config/auth` returns `authEnabled`, `authMode`, `libraryEnabled`, `pipelinesEnabled`, `apiKeysEnabled`, `jobHistoryEnabled`, `toolPresetsEnabled` and `ssoEnforced` on every instance. `authMode` is `required`, `optional`, `disabled` or `sso`, and `breakGlassActive` reports whether an SSO-only instance has its time-limited local recovery window open. `libraryEnabled`, `pipelinesEnabled`, `apiKeysEnabled`, `jobHistoryEnabled` and `toolPresetsEnabled` are false on a no-login instance whose restricted anonymous role withholds the shared file library, saved pipelines, API keys, job history and cancellation, or tool presets. `authOptional` is true when the app stays open without a login and still shows a sign-in entry. OIDC adds `oidcEnabled`, `oidcProviderName` (null when unset) and `oidcLoginUrl` only when OIDC is enabled. SAML adds `samlEnabled`, `samlProviderName` and `samlLoginUrl` only when SAML is enabled and licensed. `defaultCredentialsActive` is present only when authentication is enabled. When authentication is disabled, or when it is optional and nobody has signed in, `anonymousRole` and `anonymousPermissions` describe the synthetic user. `ssoEnforced` stays false unless the instance is licensed for SSO enforcement.

### الأذونات {#permissions}

| الإذن | مسؤول | مستخدم |
|-----------|:-----:|:----:|
| استخدام الأدوات | ✓ | ✓ |
| الملفات/خطوط المعالجة/مفاتيح API الخاصة | ✓ | ✓ |
| رؤية ملفات/خطوط معالجة/مفاتيح جميع المستخدمين | ✓ | - |
| كتابة الإعدادات | ✓ | - |
| إدارة المستخدمين والفرق | ✓ | - |
| إدارة العلامة التجارية | ✓ | - |

## فحص الصحة {#health-check}

| الطريقة | المسار | الوصول | الوصف |
|--------|------|--------|-------------|
| `GET` | `/api/v1/health` | عام | فحص صحة أساسي. يُرجع `{"status":"healthy","version":"..."}` مع 200، أو `{"status":"unhealthy"}` مع 503 إذا تعذر الوصول إلى قاعدة البيانات. |
| `GET` | `/api/v1/readyz` | عام | فحص الجاهزية. يفحص PostgreSQL وRedis ومساحة القرص وS3 عند تهيئته. يُرجع 503 عندما لا ينبغي أن يستقبل مثيل الخادم أي حركة مرور. |
| `GET` | `/api/v1/admin/health` | مسؤول (`system:health`) | تشخيصات مفصلة تشمل مدة التشغيل، ووضع التخزين، وحالة قاعدة البيانات، وحالة الطابور، وتوفر وحدة معالجة الرسوميات GPU. |

## استخدام الأدوات {#using-tools}

تتبع كل أداة النمط نفسه:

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

يكون `<section>` واحدًا من `image` أو `video` أو `audio` أو `pdf` أو `files`.

- الرفع هو `multipart/form-data`.
- `settings` عبارة عن سلسلة JSON تحمل خيارات خاصة بالأداة.
- `clientJobId` حقل نموذج اختياري لربط التقدم المُقدَّم من المستدعي.
- `fileId` حقل نموذج اختياري يشير إلى عنصر موجود في مكتبة الملفات. عند وجوده، يُحفظ الناتج المُعالَج كإصدار جديد وتتضمن الاستجابة `savedFileId`.
- **الأدوات السريعة** تُرجع عادةً JSON بحالة 200: `{"jobId":"...","downloadUrl":"/api/v1/download/<jobId>/<filename>","originalSize":1234,"processedSize":567}`. اجلب الملف المُعالَج من `downloadUrl`.
- **أي أداة مُدرجة في طابور** يمكن أن تُرجع JSON بحالة 202 إذا كانت طويلة التشغيل أو تجاوزت نافذة الانتظار المتزامن: `{"jobId":"...","async":true,"statusUrl":"/api/v1/jobs/<jobId>","progressUrl":"/api/v1/jobs/<jobId>/progress"}`. يحمل الترويس `Location` قيمة `statusUrl` نفسها. اتصل بـ SSE لمتابعة التقدم، أو استعلم عن [حالة المهمة](#job-status)، ثم نزّل عند الاكتمال (راجع [تتبع التقدم](#progress-tracking)).
- **المسارات الدفعية** تُرجع أرشيف ZIP يُبَث مباشرةً (مع ترويسة `X-Job-Id`) للأدوات المُسجَّلة في سجل الدفعات العام.

## مرجع الأدوات {#tools-reference}

### إعدادات التحويل الجاهزة {#conversion-presets}

يتضمن الكتالوج المشترك 121 نقطة نهاية مخصصة لإعدادات التحويل الجاهزة مثل `jpg-to-png` و`mov-to-mp4` و`m4a-to-mp3` و`pdf-to-jpg` و`excel-to-csv`. الإعدادات الجاهزة هي مسارات أدوات من الدرجة الأولى:

`POST /api/v1/tools/<section>/<presetId>`

يقفل كل إعداد جاهز صيغة الإخراج ويفوّض إلى أداة أساسية مثل `convert` أو `convert-video` أو `extract-audio` أو `convert-audio` أو `image-to-pdf` أو `pdf-to-image` أو `svg-to-raster` أو `convert-spreadsheet`. راجع [إعدادات التحويل الجاهزة](/ar/tools/conversion-presets) للاطلاع على جدول المسارات الكامل والإعدادات الاختيارية.

تعمل الإعدادات الجاهزة للضغط بالطريقة نفسها. تشغّل `compress-image-to-20kb` و`compress-image-to-50kb` و`compress-image-to-100kb` و`compress-image-to-200kb` و`compress-image-to-500kb` الأداة `compress`؛ وتشغّل `compress-pdf-to-100kb` و`compress-pdf-to-200kb` و`compress-pdf-to-500kb` و`compress-pdf-to-1mb` و`compress-pdf-to-2mb` الأداة `compress-pdf`. يثبّت كل واحد منها `mode` على `targetSize` و`targetSizeKb` على الحجم المذكور في اسمه. مسارات `compress-image-to-*kb` الخمسة مهجورة لكنها لا تزال تعمل. استدعِ `compress` مع `{"mode":"targetSize","targetSizeKb":N}` بدلًا منها.

### الأساسيات {#essentials}

| معرّف الأداة | الاسم | الإعدادات الرئيسية |
|---------|------|-------------|
| `resize` | تغيير الحجم | `width`، `height` (بالبكسل، أو حجم فيزيائي عندما تكون `unit` هي `cm`/`mm`/`in`)، `unit` (`px`/`cm`/`mm`/`in`)، `dpi` (1-2400، الافتراضي 300)، `fit` (cover/contain/fill/inside/outside)، `percentage`، `withoutEnlargement`، `preset` (23 معرّف لوحة لوسائل التواصل الاجتماعي)، `background` (لون حشو hex لوضع contain) |
| `crop` | قص | `left`، `top`، `width`، `height`، `unit` (px/percent) |
| `document-scanner` | مسح مستند | `corners` (percent), `mode` (color/grayscale/black-white), `maxDimension` |
| `rotate` | تدوير وقلب | `angle`، `horizontal` (منطقي)، `vertical` (منطقي)، `transparent` (منطقي؛ PNG/WebP/AVIF/TIFF/JXL فقط، وتبقى JPEG/GIF سوداء) |
| `convert` | تحويل | `format` (jpg/png/webp/avif/tiff/gif/heic/heif)، `quality` |
| `compress` | ضغط | `mode` (quality/targetSize)، `quality` (1–100)، `targetSizeKb` |
| `signature-for-forms` | توقيع للنماذج | `width`, `height`, `background` (white/transparent), `format` (png/jpeg), `maxSizeKb`, `threshold` (1-254) |

### التحسين {#optimization}

| معرّف الأداة | الاسم | الإعدادات الرئيسية |
|---------|------|-------------|
| `optimize-for-web` | التحسين للويب | `format` (webp/jpeg/avif/png)، `quality`، `maxWidth`، `maxHeight`، `progressive`، `stripMetadata` |
| `optimize-svg` | تحسين SVG | `precision` (0-8)، `multipass` (منطقي)، `removeMetadata` (منطقي)، `pretty` (منطقي) |
| `strip-metadata` | إزالة البيانات الوصفية | - |
| `edit-metadata` | تحرير البيانات الوصفية | `title`، `description`، `author`، `copyright`، `keywords`، `gps` (خط العرض/خط الطول)، `dateTime` |
| `image-dpi` | تعيين DPI للصورة | `dpi` (1-2400، قيم مسبقة 72/96/150/300/600)، `mode` (metadataOnly/resample) |
| `bulk-rename` | إعادة التسمية الجماعية | `pattern` (يدعم `{n}` و`{date}` و`{original}`)، `startIndex`، `padding` |
| `image-to-pdf` | صورة إلى PDF | `pageSize` (A4/Letter/...)، `orientation`، `margin`، `targetSize` ({value, unit}) |
| `favicon` | مُولِّد Favicon | `padding`، `backgroundColor`، `borderRadius` - يُولِّد جميع الأحجام القياسية |

### التعديلات {#adjustments}

| معرّف الأداة | الاسم | الإعدادات الرئيسية |
|---------|------|-------------|
| `adjust-colors` | ضبط الألوان | `brightness`، `contrast`، `exposure`، `saturation`، `temperature`، `tint`، `hue`، `sharpness`، `red`، `green`، `blue`، `effect` (none/grayscale/sepia/invert) |
| `sharpening` | التحديد | `method` (adaptive/unsharp-mask/high-pass)، `sigma`، `m1`، `m2`، `x1`، `y2`، `y3`، `amount`، `radius`، `threshold`، `strength`، `kernelSize` (3/5)، `denoise` (off/light/medium/strong) |
| `replace-color` | استبدال اللون | `sourceColor`، `targetColor` (البديل)، `makeTransparent`، `tolerance` |
| `color-blindness` | محاكاة عمى الألوان | `simulationType` (protanopia/deuteranopia/tritanopia/protanomaly/deuteranomaly/tritanomaly/achromatopsia/blueConeMonochromacy، الافتراضي "deuteranomaly") |
| `duotone` | ثنائي اللون | `shadow` (hex)، `highlight` (hex)، `intensity` (0-100) |
| `pixelate` | تبكسل | `blockSize` (2-128)، `region` ({left, top, width, height} للتبكسل الجزئي) |
| `vignette` | تظليل حواف | `strength` (0.1-1)، `color` (hex)، `radius`، `softness`، `roundness`، `centerX`، `centerY` |

### أدوات الذكاء الاصطناعي {#ai-tools}

تعمل جميع أدوات الذكاء الاصطناعي على عتادك: على المعالج المركزي CPU افتراضيًا، أو على NVIDIA CUDA عند توفر وحدة معالجة رسوميات NVIDIA مدعومة. لا يُدعم حاليًا تسريع وحدات معالجة الرسوميات المدمجة Intel/AMD iGPU عبر VA-API أو Quick Sync أو OpenCL لاستدلال الذكاء الاصطناعي. لا حاجة إلى اتصال بالإنترنت.

| معرّف الأداة | الاسم | نموذج الذكاء الاصطناعي | الإعدادات الرئيسية |
|---------|------|---------|-------------|
| `remove-background` | إزالة الخلفية | rembg (BiRefNet / U2-Net) | المرحلة 1: `model`، `edgeRefine` (0-3)، `decontaminate`. المرحلة 2 (`/api/v1/tools/image/remove-background/effects`) و`/batch` وخطوط المعالجة: `backgroundType` (transparent/color/gradient/blur، بالإضافة إلى image على `/effects`)، `backgroundColor`، `gradientColor1`، `gradientColor2`، `gradientAngle`، `blurEnabled`، `blurIntensity`، `shadowEnabled`، `shadowOpacity`، `outputFormat` (png/webp/avif) |
| `remove-gif-background` | إزالة خلفية GIF | rembg، إطاراً بإطار | `model`، `outputFormat` (webp/gif/apng)، `backgroundType` (transparent/color/gradient/blur/image)، `backgroundColor`، `gradientColor1`، `gradientColor2`، `gradientAngle`، `blurIntensity` (0-100)، `shadowEnabled`، `shadowOpacity` (0-100)، `edgeRefine` (0-3)، `decontaminate` |
| `upscale` | تكبير الصورة | RealESRGAN | `scale` (2/4)، `model`، `faceEnhance`، `denoise`، `format`، `quality` |
| `erase-object` | ممحاة الكائنات | LaMa (ONNX) | يُرسل القناع كجزء الملف الثاني (اسم الحقل `mask`)، `format`، `quality` |
| `ocr` | OCR / استخراج النص | Tesseract (سريع)؛ RapidOCR + PP-OCR ONNX (متوازن/الأفضل) | `quality` (سريع/متوازن/الأفضل)، `language`، `enhance` |
| `blur-faces` | تمويه الوجه / معلومات التعريف الشخصية | MediaPipe | `blurRadius`، `sensitivity` |
| `smart-crop` | قص ذكي | MediaPipe + Sharp | `mode` (subject/face/trim)، `strategy` (attention/entropy)، `width`، `height`، `padding`، `facePreset` (closeup/head-shoulders/upper-body/half-body)، `sensitivity`، `threshold`، `padToSquare`، `padColor`، `targetSize`، `quality` |
| `remove-text-watermark` | إزالة العلامة المائية النصية | LaMa (ONNX) + Tesseract / RapidOCR | `regions`, `detect`, `sensitivity`, `padding`, `detector` (fast/balanced/best), `language`, `outputFormat` (png/jpeg/webp/avif), `quality` |
| `product-photo-finish` | إنهاء صور المنتجات | rembg (BiRefNet) + Sharp | `margin`، `liftStrength`، `backdrop` (keep/color)، `backgroundColor`، `outputFormat` (png/jpeg/webp/avif)، `quality` |
| `image-enhancement` | تحسين الصورة | قائم على التحليل | `mode` (auto/exposure/contrast/color/sharpness)، `strength` |
| `enhance-faces` | تحسين الوجه | GFPGAN / CodeFormer | `model` (gfpgan/codeformer)، `strength`، `sensitivity`، `centerFace` |
| `colorize` | التلوين بالذكاء الاصطناعي | DDColor | `intensity`، `model` |
| `alt-text` | AI Alt Text | Salesforce BLIP | `length` (short/medium/detailed), `style` (neutral/descriptive) |
| `noise-removal` | إزالة الضوضاء | إزالة ضوضاء متدرجة | `tier` (quick/balanced/quality/maximum)، `strength`، `detailPreservation`، `colorNoise`، `format`، `quality` |
| `red-eye-removal` | إزالة العين الحمراء | معالم الوجه + تحليل اللون | `sensitivity`، `strength` |
| `restore-photo` | ترميم الصور | خط معالجة متعدد الخطوات | `mode` (auto/light/heavy)، `scratchRemoval`، `faceEnhancement`، `fidelity`، `denoise`، `denoiseStrength`، `colorize` |
| `passport-photo` | صورة جواز السفر | معالم MediaPipe | تدفق ثنائي المرحلة. يستخدم التحليل multipart `file`؛ ويستخدم الإنشاء JSON مع `countryCode` و`bgColor` و`printLayout` (none/4x6/a4)، ومعالم، وأبعاد الصورة |
| `content-aware-resize` | تغيير الحجم المدرك للمحتوى | نحت اللُّحمات (caire) | `width`، `height`، `protectFaces`، `blurRadius`، `sobelThreshold`، `square` |
| `transparency-fixer` | مُصلِح شفافية PNG | BiRefNet HR-matting | `defringe` (0-100)، `outputFormat` (png/webp) |
| `background-replace` | استبدال الخلفية | rembg (BiRefNet) | `backgroundType` (color/gradient)، `color` (hex)، `gradientColor1`، `gradientColor2`، `gradientAngle`، `feather` (0-20)، `format` (png/webp) |
| `blur-background` | تمويه الخلفية | rembg (BiRefNet) | `intensity` (1-100)، `feather` (0-20)، `format` (png/webp) |
| `ai-canvas-expand` | توسيع اللوحة بالذكاء الاصطناعي | LaMa (رسم خارجي) | `extendTop`، `extendRight`، `extendBottom`، `extendLeft` (px)، `tier` (fast/balanced/high)، `format`، `quality` |

### العلامة المائية والطبقة الفوقية {#watermark-overlay}

| معرّف الأداة | الاسم | الإعدادات الرئيسية |
|---------|------|-------------|
| `watermark-text` | علامة مائية نصية | `text`، `font`، `fontSize`، `color`، `opacity`، `position`، `rotation`، `tile` |
| `watermark-image` | علامة مائية بصورة | `opacity`، `position`، `scale` - الملف الثاني هو العلامة المائية |
| `text-overlay` | طبقة نص فوقية | `text`، `font`، `fontSize`، `color`، `x`، `y`، `background`، `padding`، `borderRadius` |
| `compose` | تركيب الصور | `x`، `y`، `opacity`، `blend` - يُطبَّق الملف الثاني كطبقة في الأعلى |
| `meme-generator` | مُولِّد الميمات | `templateId`، `textLayout` (top-bottom/top-only/bottom-only/center/side-by-side)، `textBoxes` ([{id, text}])، `fontFamily` (anton/arial-black/comic-sans/montserrat/bebas-neue/permanent-marker/roboto)، `fontSize`، `textColor`، `strokeColor`، `textAlign`، `allCaps`. يدعم وضع القالب (نص JSON مع `templateId`) أو وضع الصورة المخصصة (multipart مع ملف). |
| `annotate` | إضافة تعليقات توضيحية | `file` ثانٍ اختياري كطبقة PNG شفافة أو مصفوفة `annotations` (`arrow`, `rect`, `ellipse`, `line`, `text`, `blur`)، و`format` (auto/png/jpeg/webp/avif/tiff)، و`quality` (1-100) |

### الأدوات المساعدة {#utilities}

| معرّف الأداة | الاسم | الإعدادات الرئيسية |
|---------|------|-------------|
| `info` | معلومات الصورة | - (يُرجع العرض والارتفاع والصيغة والحجم والقنوات وhasAlpha وDPI وEXIF) |
| `compare` | مقارنة الصور | `mode` (side-by-side/overlay/diff)، `diffThreshold` - الملف الثاني هو هدف المقارنة |
| `find-duplicates` | العثور على التكرارات | `threshold` (مسافة التجزئة الإدراكية، الافتراضي 8) - متعدد الملفات |
| `color-palette` | لوحة الألوان | `count` (عدد الألوان السائدة)، `format` (hex/rgb) |
| `qr-generate` | مُولِّد رمز QR | `data`، `size`، `margin`، `colorDark`، `colorLight`، `errorCorrectionLevel`، `dotStyle`، `cornerStyle`، `logo` (ملف اختياري) |
| `barcode-read` | قارئ الباركود | - (يكتشف تلقائيًا QR وEAN وCode128 وDataMatrix وغيرها) |
| `image-to-base64` | صورة إلى Base64 | `format` (data-uri/plain)، `mimeType` |
| `html-to-image` | HTML إلى صورة | `url`، `format` (png/jpg/webp)، `quality`، `fullPage`، `devicePreset` (desktop/tablet/mobile/custom)، `viewportWidth`، `viewportHeight` |
| `histogram` | المخطط البياني | `scale` (linear/log) - يُرجع مخطط رسم بياني RGB + إحصائيات لكل قناة |
| `lqip-placeholder` | عنصر نائب LQIP | `width` (4-64)، `blur`، `strategy` (blur/pixelate/solid)، `format` (webp/png/jpeg)، `quality` |
| `barcode-generate` | مُولِّد الباركود | `text`، `type` (code128/ean13/upca/code39/itf14/datamatrix)، `scale` (1-8)، `includeText` (منطقي). نص JSON، دون رفع ملف. |
| `aspect-ratio-calculator` | حاسبة نسبة العرض إلى الارتفاع | `width`، `height`، `newWidth`، `newHeight`، `round` (منطقي). نص JSON، دون رفع ملف؛ يُعيد القيمة المفقودة. |

### التخطيط والتركيب {#layout-composition}

| معرّف الأداة | الاسم | الإعدادات الرئيسية |
|---------|------|-------------|
| `collage` | كولاج / شبكة | `template`، `gap`، `backgroundColor`، `borderRadius` - متعدد الملفات |
| `stitch` | خياطة / دمج | `direction` (horizontal/vertical/grid)، `gap`، `backgroundColor`، `alignment` - متعدد الملفات |
| `split` | تقسيم الصورة | `mode` (grid/rows/cols)، `rows`، `cols`، `tileWidth`، `tileHeight` |
| `multi-photo-extract` | استخراج الصور | `backgroundTolerance` (1-255), `minArea` (0.1-50, percent of page), `maxPhotos` (1-50), `padding` (0-200 px), `outputFormat` (png/jpg/webp), `quality` (1-100) |
| `border` | حدود وإطار | `width`، `color`، `style` (solid/gradient/pattern)، `borderRadius`، `padding`، `shadow` |
| `beautify` | تجميل لقطة الشاشة | `backgroundType` (solid/linear-gradient/radial-gradient/image/transparent)، `gradientStops`، `padding`، `borderRadius`، `shadowPreset`، `frame` (none/macos-light/macos-dark/windows-light/windows-dark/browser-light/browser-dark/iphone/macbook/ipad/...)، `socialPreset` (none/twitter/linkedin/instagram-square/instagram-story/facebook/producthunt)، `watermarkText`، `outputFormat` |
| `mockup-generator` | مولّد النماذج | `template` (iphone/ipad/macbook/phone-tilted/monitor/poster-frame/poster-angled/mug/tshirt/custom), `customCorners`, `fit` (cover/contain/stretch), `backgroundType`, `padding`, `shadowPreset`, `outputFormat` |
| `circle-crop` | قص دائري | `zoom` (1-5)، `offsetX`، `offsetY`، `borderWidth`، `borderColor`، `background` (transparent/hex)، `outputSize` |
| `rounded-crop` | اقتصاص مستدير | `shape` (rounded-square/squircle)، `cornerRadius` (0-50، نسبة مئوية من الضلع الأقصر)، `zoom` (1-5)، `offsetX`، `offsetY`، `borderWidth`، `borderColor`، `background` (transparent/hex)، `outputSize` |
| `image-pad` | تبطين الصورة | `target` (16:9/9:16/1:1/4:3/3:4/custom)، `ratioW`، `ratioH`، `background` (color/transparent/blur)، `color` (hex)، `padding` (0-50%) |
| `sprite-sheet` | ورقة العفاريت | `columns` (1-16)، `padding`، `background` (hex)، `format` (png/webp/jpeg)، `quality` - متعدد الملفات (2-64 صورة) |

### الصيغة والتحويل {#format-conversion}

| معرّف الأداة | الاسم | الإعدادات الرئيسية |
|---------|------|-------------|
| `svg-to-raster` | SVG إلى صورة نقطية | `format` (png/jpeg/webp/avif/tiff/gif/heif)، `width`، `height`، `scale`، `dpi`، `background` |
| `vectorize` | صورة إلى SVG | `colorMode` (bw/color)، `threshold`، `colorPrecision`، `filterSpeckle`، `pathMode` (none/polygon/spline) |
| `gif-tools` | أدوات GIF | `mode` (resize/optimize/speed/reverse/extract/rotate)، `width`، `height`، `percentage`، `colors` (2/4/16/256)، `dither`، `effort`، `speedFactor`، `extractMode` (single/range/all)، `frameNumber`، `frameStart`، `frameEnd`، `extractFormat` (png/webp)، `angle` (90/180/270)، `flipH`، `flipV`، `loop` |
| `gif-webp` | محوِّل GIF/WebP | `quality` (1-100)، `lossless` (منطقي)، `resizePercent` (10-100) |

### أدوات الفيديو {#video-tools}

| معرّف الأداة | الاسم | الإعدادات الرئيسية |
|---------|------|-------------|
| `convert-video` | تحويل الفيديو | `format` (mp4/mov/webm/avi/mkv)، `quality` (high/balanced/small) |
| `compress-video` | ضغط الفيديو | `mode` (quality/targetSize)، `quality` (light/balanced/strong)، `resolution` (original/1080p/720p/480p)، `targetSizeKb` |
| `trim-video` | قص الفيديو | `mode` (range/ends)، `startS`، `endS`، `cutStartS`، `cutEndS`، `precise` (منطقي، قص دقيق بالإطار) |
| `mute-video` | كتم الفيديو | - |
| `video-to-gif` | فيديو إلى GIF | `fps` (1-30)، `width`، `startS`، `durationS` (بحد أقصى 60 ثانية) |
| `resize-video` | تغيير حجم الفيديو | `width`، `height`، `preset` (custom/2160p/1440p/1080p/720p/480p/360p) |
| `crop-video` | قص إطار الفيديو | `width`، `height`، `x`، `y` |
| `rotate-video` | تدوير الفيديو | `transform` (cw90/ccw90/180/hflip/vflip) |
| `change-fps` | تغيير FPS | `fps` (1-120) |
| `interpolate-video` | استيفاء الفيديو | `mode` (fps/multiplier), `fps` (1-240), `multiplier` (2/4), `quality` (standard/high) |
| `upscale-video` | تكبير الفيديو | `scale` (2/4) |
| `video-color` | لون الفيديو | `brightness`، `contrast`، `saturation`، `gamma` |
| `video-speed` | سرعة الفيديو | `factor` (0.25-4)، `keepPitch` (منطقي) |
| `reverse-video` | عكس الفيديو | - (بحد أقصى 5 دقائق افتراضيًا؛ `REVERSE_VIDEO_MAX_DURATION_S`) |
| `video-loudnorm` | تسوية الصوت | - (EBU R128) |
| `aspect-pad` | تبطين النسبة | `target` (16:9/9:16/1:1/4:5/4:3/3:4/custom)، `ratioW`، `ratioH`، `fill` (pad/blur/crop)، `color` (hex)، `blur` (2-50) |
| `blur-pad` | تبطين بالتمويه | `target` (16:9/9:16/1:1/4:3/3:4)، `blur` (2-50) |
| `watermark-video` | علامة مائية على الفيديو | `text`، `position`، `fontSize`، `opacity`، `color` |
| `stabilize-video` | تثبيت الفيديو | `smoothing` (5-60، بالإطارات) |
| `gif-to-video` | GIF إلى فيديو | `format` (mp4/webm/mov) |
| `video-to-webp` | فيديو إلى WebP | `fps`، `width`، `quality`، `loop` (منطقي) |
| `video-to-avif` | فيديو إلى AVIF | `fps` (1-30)، `width` (64-1280)، `startS`، `durationS` (بحد أقصى 60 ثانية)، `quality` (1-100)، `loop` (منطقي) |
| `video-to-frames` | فيديو إلى إطارات | `mode` (all/nth/timestamps)، `n`، `timestamps`، `format` (png/jpg) |
| `merge-videos` | دمج مقاطع الفيديو | - (متعدد الملفات، مُطبَّق على دقة الفيديو الأول) |
| `replace-audio` | استبدال الصوت | - (فيديو + ملف صوتي، ملفان) |
| `burn-subtitles` | حرق الترجمات | `fontSize` (8-72) - فيديو + ملف ترجمة |
| `embed-subtitles` | تضمين الترجمات | `language` (رمز ISO 639-2/B) - فيديو + ملف ترجمة |
| `extract-subtitles` | استخراج الترجمات | - (يُخرج SRT) |
| `convert-subtitles` | تحويل الترجمات | `format` (srt/vtt/ass)، `encoding` (auto/utf-8/windows-1252/windows-1250/windows-1251/windows-1256/iso-8859-2/gb18030/big5/shift_jis/euc-kr) |
| `images-to-video` | صور إلى فيديو | `secondsPerImage` (0.5-10)، `resolution` (1080p/720p/square)، `fps` - متعدد الملفات |
| `video-metadata` | تنظيف البيانات الوصفية للفيديو | - |
| `auto-subtitles` | ترجمات تلقائية (ذكاء اصطناعي) | `language` (auto/en/de/fr/es/zh/ja/ko/id/th/vi)، `format` (srt/vtt) |
| `extract-audio` | استخراج الصوت | `format` (mp3/wav/m4a/ogg) |

### أدوات الصوت {#audio-tools}

| معرّف الأداة | الاسم | الإعدادات الرئيسية |
|---------|------|-------------|
| `convert-audio` | تحويل الصوت | `format` (mp3/wav/ogg/flac/m4a)، `mode` (bitrate/targetSize)، `bitrateKbps` (32-320)، `targetSizeKb`، `sampleRate` |
| `trim-audio` | قص الصوت | `mode` (range/ends)، `startS`، `endS`، `cutStartS`، `cutEndS` |
| `volume-adjust` | ضبط مستوى الصوت | `gainDb` (-30 إلى 30) |
| `normalize-audio` | تسوية الصوت | - (EBU R128، -16 LUFS) |
| `fade-audio` | تلاشي الصوت | `fadeInS` (0-30)، `fadeOutS` (0-30)؛ يجب أن تكون إحداهما على الأقل أكبر من 0 |
| `reverse-audio` | عكس الصوت | - |
| `audio-speed` | سرعة الصوت | `factor` (0.25-4) |
| `pitch-shift` | إزاحة النغمة | `semitones` (-12 إلى 12) |
| `audio-channels` | قنوات الصوت | `mode` (stereo-to-mono/mono-to-stereo/swap) |
| `silence-removal` | إزالة الصمت | `thresholdDb` (-80 إلى -20)، `minSilenceS` (0.1-5) |
| `noise-reduction` | تقليل الضوضاء | `strength` (light/medium/strong) |
| `merge-audio` | دمج الصوت | `format` (mp3/wav/flac/m4a) - متعدد الملفات |
| `split-audio` | تقسيم الصوت | `mode` (time/parts/silence)، `segmentS`، `parts`، `thresholdDb`، `minSilenceS` |
| `ringtone-maker` | صانع النغمات | `startS`، `durationS` (1-30) |
| `waveform-image` | صورة الموجة الصوتية | `width`، `height`، `color` (hex) |
| `waveform-to-audio` | تحويل الموجة الصوتية إلى صوت | `duration` (0.5-120), `carrier` (tone/noise), `frequency` (40-12000), `gainDb` (-30 to 24), `channelMode` (mono/stereo) |
| `audio-metadata` | البيانات الوصفية للصوت | `strip` (منطقي)، `title`، `artist`، `album` |
| `transcribe-audio` | نسخ الصوت (ذكاء اصطناعي) | `language` (auto/en/de/fr/es/zh/ja/ko/id/th/vi)، `outputFormat` (txt/srt/vtt) |
| `stem-separation` | فصل المسارات (ذكاء اصطناعي) | `mode` (two-stem/four-stem)، `model` (htdemucs/htdemucs_ft)، `outputFormat` (mp3/wav/flac) |

### أدوات المستندات {#document-tools}

| معرّف الأداة | الاسم | الإعدادات الرئيسية |
|---------|------|-------------|
| `merge-pdf` | دمج ملفات PDF | - (متعدد الملفات، حتى 20 ملف PDF) |
| `split-pdf` | تقسيم PDF | `mode` (range/every)، `range`، `everyN` (1-500) |
| `compress-pdf` | ضغط PDF | `mode` (quality/targetSize)، `quality` (1-100)، `targetSizeKb` |
| `rotate-pdf` | تدوير PDF | `angle` (90/180/270)، `range` (نطاق الصفحات) |
| `extract-pages` | استخراج الصفحات | `range` (صيغة qpdf، مثال "1-5,8,10-z") |
| `remove-pages` | إزالة الصفحات | `pages` (نطاق qpdf للإزالة) |
| `organize-pdf` | تنظيم PDF | `order` (ترتيب صفحات qpdf، مثال "3,1,2,5-z") |
| `multi-tool-pdf` | الأداة المتعددة لـ PDF | `items` (خطة الصفحات، `[{doc, page, rot}]`، حتى 1200 صفحة)، `pageCounts` - متعدد الملفات (حتى 20 ملف PDF) |
| `protect-pdf` | حماية PDF | `userPassword`، `ownerPassword` (AES-256) |
| `unlock-pdf` | إلغاء قفل PDF | `password` |
| `repair-pdf` | إصلاح PDF | - |
| `linearize-pdf` | تحسين PDF للويب | - (تحسين خطي للعرض السريع على الويب) |
| `grayscale-pdf` | PDF بتدرج رمادي | - |
| `pdfa-convert` | التحويل إلى PDF/A | - (PDF/A-2 للأرشفة) |
| `crop-pdf` | قص PDF | `mode` (uniform/sides/region), `margin` (0-2000 نقطة), `top`/`right`/`bottom`/`left`, `x`/`y`/`width`/`height` |
| `resize-pdf-pages` | تغيير حجم صفحات PDF | `pageSize` (`4x6in`, `100x150mm`, `a4`, `a5`, `a6`, `letter`, `legal`, `custom`), `width`, `height`, `unit` (`in`, `mm`), `keepOrientation` |
| `nup-pdf` | PDF N-up | `perSheet` (2/3/4/8/9/12/16), `border` (الافتراضي: true), `margin` (بالنقاط، 0-72، الافتراضي 0) |
| `booklet-pdf` | كتيّب PDF | `perSheet` (2/4/6/8) |
| `watermark-pdf` | علامة مائية على PDF | `text`، `position`، `fontSize`، `opacity`، `rotation` |
| `pdf-page-numbers` | أرقام صفحات PDF | `position` (bl/bc/br/tl/tc/tr)، `fontSize` |
| `flatten-pdf` | تسطيح PDF | - (يدمج النماذج والتعليقات التوضيحية) |
| `fill-pdf-form` | تعبئة نموذج PDF | `fields` (object), `flatten` (bool) |
| `redact-pdf` | تنقيح PDF | `terms` (string[]), `areas` (`{page,x,y,w,h}[]`), `fill` (black/white), `caseSensitive` (bool) |
| `annotate-pdf` | التعليق على PDF | `items` (`{page,x,y,w,h}`) |
| `edit-pdf` | PDF Editor | مسار multipart مخصص مع PDF `file` (و`password` عند التشفير) أو `sessionId` لمحرر، إضافة إلى JSON لمستند التحرير `ops` |
| `sign-pdf` | توقيع PDF | مسار multipart مخصص مع PDF `file`، وملفات التوقيع `sig0`، و`sig1`، ومصفوفة JSON `placements` |
| `pdf-to-text` | PDF إلى نص | - |
| `pdf-to-excel` | PDF إلى Excel | `mode` (tables/text), `output` (xlsx/csv), `pages` |
| `pdf-to-word` | PDF إلى Word | - |
| `extract-pdf-images` | استخراج الصور من PDF | `pages` (all/range)، `minSize`، `format` (original/png/jpg) |
| `pdf-to-markdown` | PDF إلى Markdown | - (يُخرج ملف `.md`) |
| `pdf-metadata` | البيانات الوصفية لـ PDF | `title`، `author`، `subject`، `keywords`، `stripAll` |
| `convert-document` | تحويل مستند | `format` (docx/odt/rtf/txt) |
| `convert-presentation` | تحويل عرض تقديمي | `format` (pptx/odp) |
| `convert-spreadsheet` | تحويل جدول بيانات | `format` (xlsx/ods/csv) |
| `excel-to-pdf` | Excel إلى PDF | - |
| `word-to-pdf` | Word إلى PDF | - |
| `unlock-office` | فتح قفل ملفات Office | `password` (اختياري) |
| `powerpoint-to-pdf` | PowerPoint إلى PDF | - |
| `html-to-pdf` | HTML إلى PDF | - (الموارد البعيدة مُعطَّلة) |
| `docx-to-markdown` | Word إلى Markdown | - (ملف ZIP عندما يحتوي المستند على صور) |
| `markdown-to-docx` | Markdown إلى Word | - |
| `markdown-to-html` | Markdown إلى HTML | - |
| `markdown-to-pdf` | Markdown إلى PDF | - (الموارد البعيدة مُعطَّلة) |
| `epub-convert` | تحويل EPUB | `format` (pdf/docx/html/md) |
| `to-epub` | التحويل إلى EPUB | - (يقبل .docx و.md و.html و.txt) |
| `ocr-pdf` | PDF OCR (ذكاء اصطناعي) | `quality` (fast/balanced/best)، `language` (auto/en/de/fr/es/zh/ja/ko)، `pages` |
| `pdf-to-image` | PDF إلى صورة | `pages` (all/range)، `format`، `dpi`، `quality` |
| `pdf-to-jpg` | PDF إلى JPG | `pages`، `dpi`، `quality`، `colorMode` |
| `pdf-to-png` | PDF إلى PNG | `pages`، `dpi`، `quality`، `colorMode` |
| `pdf-to-tiff` | PDF إلى TIFF | `pages`، `dpi`، `quality`، `colorMode` |

### أدوات الملفات {#file-tools}

| معرّف الأداة | الاسم | الإعدادات الرئيسية |
|---------|------|-------------|
| `chart-maker` | صانع المخططات | `kind` (bar/line/pie)، `title`، `width`، `height` |
| `csv-excel` | CSV إلى Excel | `sheet` (رقم ورقة العمل لإدخال XLSX) - ثنائي الاتجاه |
| `csv-json` | CSV إلى JSON | `pretty` (منطقي) - ثنائي الاتجاه |
| `csv-to-sql` | CSV / Excel إلى SQL | `tableName`، `dialect` (postgres/mysql/sqlite)، `createTable` (منطقي)، `rowsPerInsert` (1-1000)، `sheet` (ورقة عمل XLSX) |
| `json-xml` | JSON إلى XML | `pretty` (منطقي) - ثنائي الاتجاه |
| `split-csv` | تقسيم CSV | `rowsPerFile` (1-1000000)، `keepHeader` (منطقي) |
| `merge-csvs` | دمج ملفات CSV | - (متعدد الملفات، أعمدة متطابقة) |
| `merge-text` | دمج الملفات النصية | `separator` (blank-line/rule/filename-heading) - متعدد الملفات، 2-50 ملفًا |
| `yaml-json` | YAML / JSON | - (ثنائي الاتجاه) |
| `xml-to-csv` | XML إلى CSV | - (يعثر تلقائيًا على العناصر المتكررة) |
| `convert-font` | تحويل خط | `format` (ttf, otf, woff, woff2) |
| `convert-case` | تحويل حالة الأحرف | `text`، `mode` (upper/lower/sentence/title/capitalized/inverse/alternating/camel/pascal/snake/kebab)، `locale` (وسم BCP 47). نص JSON، دون رفع ملف؛ يُعيد النص المحوَّل. |
| `proportion-calculator` | حاسبة التناسب | `a`، `b`، `c`، `mode` (direct/inverse). نص JSON، دون رفع ملف؛ يُعيد القيمة المفقودة. |
| `base64` | ترميز / فك ترميز Base64 | `text`، `mode` (encode/decode)، `urlSafe` (منطقي). نص JSON، دون رفع ملف؛ يُعيد النص المحوَّل. |
| `excel-to-csv` | Excel إلى CSV | إعداد تحويل جاهز مخصص مدعوم بـ `convert-spreadsheet` |
| `otf-to-ttf` | OTF إلى TTF | إعداد تحويل جاهز مخصص مدعوم بـ `convert-font` |
| `woff-to-ttf` | WOFF إلى TTF | إعداد تحويل جاهز مخصص مدعوم بـ `convert-font` |
| `woff2-to-ttf` | WOFF2 إلى TTF | إعداد تحويل جاهز مخصص مدعوم بـ `convert-font` |
| `ttf-to-woff2` | TTF إلى WOFF2 | إعداد تحويل جاهز مخصص مدعوم بـ `convert-font` |
| `create-zip` | إنشاء ZIP | - (متعدد الملفات، 2-50 ملفًا) |
| `extract-zip` | استخراج ZIP | - (محمي من قنابل الضغط) |

### HTML إلى صورة {#html-to-image}

التقاط صفحة ويب كصورة. على خلاف الأدوات الأخرى، تقبل نقطة النهاية هذه `application/json` بدلًا من بيانات نموذج multipart (لا حاجة لرفع ملف).

**نقطة النهاية:** `POST /api/v1/tools/image/html-to-image`

**Content-Type:** `application/json`

| المعامل | النوع | الافتراضي | الوصف |
|-----------|------|---------|-------------|
| `url` | سلسلة | (مطلوب) | عنوان URL للالتقاط (http/https فقط) |
| `format` | سلسلة | `"png"` | صيغة الإخراج: `jpg`، `png`، `webp` |
| `quality` | رقم | `90` | الجودة 1-100 (JPG/WebP فقط) |
| `fullPage` | منطقي | `false` | التقاط الصفحة القابلة للتمرير بالكامل |
| `devicePreset` | سلسلة | `"desktop"` | `desktop`، `tablet`، `mobile`، `custom` |
| `viewportWidth` | رقم | `1280` | عرض إطار عرض مخصص 320-3840 |
| `viewportHeight` | رقم | `720` | ارتفاع إطار عرض مخصص 320-2160 |
| `clientJobId` | string | (يُولَّد تلقائيًا) | معرّف مهمة من اختيارك، لتتمكن من فتح بث التقدم قبل وصول الرد |

**مثال:**

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/html-to-image \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"url": "https://snapotter.com", "format": "png", "devicePreset": "desktop"}'
```

**الاستجابة:**

```json
{
  "jobId": "uuid",
  "downloadUrl": "/api/v1/download/{jobId}/screenshot.png",
  "originalSize": 0,
  "processedSize": 54321
}
```

يعمل الالتقاط كمهمة في قائمة الانتظار. إذا انتهى ضمن نافذة الانتظار المتزامن، فستحصل على النتيجة أعلاه مع `200`. أما الالتقاط الأبطأ فيرد بـ `202` مع `{"jobId":"...","async":true}`؛ تابعه كما هو موضح في [تتبع التقدم](#progress-tracking). حتى الإصدار 2.3.0 كانت نقطة النهاية هذه تنتظر دائمًا وترد بـ `200`، لذا يجب على السكربتات التي تتعامل مع `200` فقط أن تتعامل أيضًا مع `202`.

### المسارات الفرعية للأدوات {#tool-sub-routes}

تُتيح بعض الأدوات نقاط نهاية إضافية إلى جانب `POST /api/v1/tools/<section>/<toolId>` القياسية:

| الطريقة | المسار | الوصف |
|--------|------|-------------|
| `GET` | `/api/v1/tools/popular` | إرجاع معرّفات الأدوات الشائعة، مع الرجوع إلى قائمة افتراضية منسّقة عندما تكون بيانات الاستخدام قليلة |
| `POST` | `/api/v1/tools/image/remove-background/effects` | تطبيق تأثيرات الخلفية (لون/تدرج/تمويه/ظل) دون إعادة تشغيل الذكاء الاصطناعي. يستخدم القناع المخزَّن مؤقتًا من عملية الإزالة الأولية. |
| `POST` | `/api/v1/tools/image/edit-metadata/inspect` | قراءة البيانات الوصفية EXIF/IPTC/XMP الموجودة من صورة |
| `POST` | `/api/v1/tools/image/strip-metadata/inspect` | فحص حقول البيانات الوصفية قبل إزالتها |
| `POST` | `/api/v1/tools/image/passport-photo/analyze` | المرحلة 1: كشف الوجه بالذكاء الاصطناعي + إزالة الخلفية. يُرجع معالم الوجه والبيانات المخزَّنة مؤقتًا. |
| `POST` | `/api/v1/tools/image/passport-photo/generate` | المرحلة 2: القص وتغيير الحجم والتبليط باستخدام التحليل المخزَّن مؤقتًا. دون إعادة تشغيل الذكاء الاصطناعي. |
| `POST` | `/api/v1/tools/image/gif-tools/info` | الحصول على البيانات الوصفية لـ GIF (عدد الإطارات، الأبعاد، المدة) |
| `POST` | `/api/v1/tools/pdf/pdf-to-image/info` | الحصول على البيانات الوصفية لـ PDF (عدد الصفحات، الأبعاد) |
| `POST` | `/api/v1/tools/pdf/pdf-to-image/preview` | إنشاء معاينة لصفحة PDF محددة |
| `POST` | `/api/v1/tools/pdf/pdf-to-jpg/info` | الحصول على البيانات الوصفية لـ PDF للإعداد الجاهز المخصص لـ JPG |
| `POST` | `/api/v1/tools/pdf/pdf-to-jpg/preview` | إنشاء معاينة صفحة PDF بإعداد JPG الجاهز |
| `POST` | `/api/v1/tools/pdf/pdf-to-png/info` | الحصول على البيانات الوصفية لـ PDF للإعداد الجاهز المخصص لـ PNG |
| `POST` | `/api/v1/tools/pdf/pdf-to-png/preview` | إنشاء معاينة صفحة PDF بإعداد PNG الجاهز |
| `POST` | `/api/v1/tools/pdf/pdf-to-tiff/info` | الحصول على البيانات الوصفية لـ PDF للإعداد الجاهز المخصص لـ TIFF |
| `POST` | `/api/v1/tools/pdf/pdf-to-tiff/preview` | إنشاء معاينة صفحة PDF بإعداد TIFF الجاهز |
| `POST` | `/api/v1/tools/image/svg-to-raster/batch` | تحويل دفعي لعدة ملفات SVG إلى صور نقطية |
| `POST` | `/api/v1/tools/image/image-enhancement/analyze` | تحليل جودة الصورة وإرجاع توصيات التحسين |
| `POST` | `/api/v1/tools/image/optimize-for-web/preview` | معاينة خفيفة لضبط المعاملات المباشر. يُرجع صورة محسَّنة مع ترويسات الحجم. |

## المعالجة الدفعية {#batch-processing}

تطبيق أداة عامة مُفعَّلة للدفعات على عدة ملفات دفعةً واحدة. يُرجع أرشيف ZIP. تستخدم المسارات المخصصة متعددة الملفات أو متعددة الخطوات، مثل توقيع PDF ومسارات الإعدادات الجاهزة PDF إلى صورة، عقد نقطة نهاية خاصة بها بدلًا من مسار `/batch` العام.

تدعم أداة `ocr-pdf` مسار `/batch` العام هذا.

```bash example
curl -X POST http://localhost:1349/api/v1/tools/image/compress/batch \
  -H "Authorization: Bearer <token>" \
  -F "files=@a.jpg" \
  -F "files=@b.jpg" \
  -F "files=@c.jpg" \
  -F 'settings={"quality":80}'
```

يتحكم في التزامن `CONCURRENT_JOBS` (الافتراضي: يُكتشف تلقائيًا من أنوية المعالج). يحدّ `MAX_BATCH_SIZE` عدد الملفات لكل دفعة (الافتراضي: 100؛ اضبطه على 0 لغير محدود).

## خطوط المعالجة {#pipelines}

### تنفيذ خط معالجة {#execute-a-pipeline}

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

ناتج كل خطوة هو مدخل الخطوة التالية. تسمح خطوط المعالجة بـ 20 خطوة افتراضيًا، قابلة للتهيئة عبر `MAX_PIPELINE_STEPS`. اضبط `MAX_PIPELINE_STEPS=0` لإزالة الحد.

### حفظ خطوط المعالجة وإدارتها {#save-and-manage-pipelines}

| الطريقة | المسار | الوصف |
|--------|------|-------------|
| `POST` | `/api/v1/pipeline/save` | حفظ خط معالجة مُسمّى (`name`، `description`، `steps[]`) |
| `GET` | `/api/v1/pipeline/list` | سرد خطوط المعالجة المحفوظة (يرى المسؤولون الكل؛ ويرى المستخدمون ما يخصهم) |
| `GET` | `/api/v1/pipeline/:id` | قراءة خط معالجة محفوظ (المالك أو المسؤول أو خط معالجة قديم بلا مالك) |
| `PUT` | `/api/v1/pipeline/:id` | تحديث اسم خط معالجة ووصفه وخطواته (المالك أو المسؤول) |
| `DELETE` | `/api/v1/pipeline/:id` | حذف (المالك أو المسؤول) |
| `GET` | `/api/v1/pipeline/tools` | سرد معرّفات الأدوات الصالحة لخطوات خط المعالجة، مع الاسم والوسائط والمدخلات المقبولة عندما تمتلك الأداة بيانات وصفية من الكتالوج |

## تتبع التقدم {#progress-tracking}

تُصدر المهام طويلة التشغيل والأدوات المُدرجة في طابور والمهام الدفعية وخطوط المعالجة تقدمًا لحظيًا عبر الأحداث المُرسَلة من الخادم Server-Sent Events. يتطلب التدفق المصادقة مثل أي نقطة نهاية أخرى: أرسل رمز جلسة أو مفتاح API في ترويسة `Authorization` (يمكن للمتصفح الاعتماد على ملف تعريف ارتباط الجلسة). لا يمكن قراءته إلا لمالك المهمة، أو لمستخدم لديه `files:all`، أو لمستخدم لديه `features:manage` في حالة مهمة تثبيت ميزة. يحصل أي شخص آخر على `404`.

```bash
# Connect to the SSE stream (jobId is in the JSON response body from the tool endpoint)
curl -N http://localhost:1349/api/v1/jobs/<jobId>/progress \
  -H "Authorization: Bearer <token>"
```

صيغة الحدث:
```
data: {"jobId":"...","type":"single","phase":"processing","stage":"Upscaling","percent":42}
data: {"jobId":"...","type":"single","phase":"complete","percent":100,"result":{"downloadUrl":"/api/v1/download/..."}}
data: {"jobId":"...","type":"batch","status":"processing","completedFiles":2,"totalFiles":5,"failedFiles":0,"errors":[]}
data: {"jobId":"...","type":"batch","status":"failed","completedFiles":0,"totalFiles":5,"failedFiles":5,"errors":[{"filename":"","error":"FFmpeg is not available: Check FFMPEG_PATH"}],"code":"ENGINE_UNAVAILABLE","details":"Check FFMPEG_PATH"}
data: {"jobId":"...","type":"batch","status":"completed","completedFiles":5,"totalFiles":5,"failedFiles":0,"errors":[],"result":{"downloadUrl":"/api/v1/download/...","fileResults":{}}}
```

عند إلغاء دفعة بعد اكتمال بعض الملفات، يحزم العامل الملفات المكتملة ويغلق التدفق بإطار نهائي `status: "completed"` يحمل ملف ZIP الجزئي في `result`. وتُقرأ المهمة نفسها عبر `GET /api/v1/jobs/:jobId` بحالة `status: "canceled"`. هذا الاختلاف مقصود: يعيد التدفق استخدام مفردات الاكتمال كي يتمكن العملاء الذين ينتظرون نتيجة نهائية من تنزيل ما أُنتج، بينما نقطة نهاية المهام هي المكان الوحيد للتمييز بين دفعة أُلغيت وأخرى اكتملت بالكامل. تعامل مع إطار `completed` على أنه «انتهى، نزّل `result` إن وُجد» وليس «اكتملت كل الملفات».

يمكنك طلب إلغاء مهمة مُدرجة في طابور أو قيد التشغيل باستخدام `POST /api/v1/jobs/:jobId/cancel`. الاستجابة هي `{"canceled":true|false}`.

### حالة المهمة {#job-status}

تُرجع `GET /api/v1/jobs/:jobId` الحالة المخزنة للمهمة دون إبقاء اتصال مفتوح. استعلم عنها بعد استجابة `202`، أو ارجع إليها عند انقطاع التدفق. وتخضع لقواعد الوصول نفسها المطبقة على تدفق التقدم.

On a restricted no-login instance, job history (`GET /api/v1/jobs`), job status, cancellation, restore, input download, and the progress stream (`GET /api/v1/jobs/:jobId/progress`) return `403` with code `JOB_CONTROL_DISABLED`. A `202` answer carries a per-job token in its `progressUrl`; following that URL keeps the visitor's own run streaming without sharing another visitor's job. The output download (`GET /api/v1/download/:jobId/:filename`) stays open by its unguessable job id.

```bash
curl http://localhost:1349/api/v1/jobs/<jobId> \
  -H "Authorization: Bearer <token>"
# Returns: {"jobId":"...","status":"completed","createdAt":"...","progress":{"percent":100},"result":{"downloadUrl":"/api/v1/download/..."},"progressUrl":"/api/v1/jobs/.../progress"}
```

قيمة `status` هي إحدى القيم `queued` أو `processing` أو `completed` أو `failed` أو `canceled`. تتضمن المهمة الفاشلة `error.message`، و`error.code` عند توفره. قد تحمل المهمة الملغاة مع ذلك `result` جزئيًا، مثل ملف ZIP للملفات التي اكتملت، لذا اقرأ `result` كلما كان موجودًا. يعرض تدفق التقدم المهمة نفسها بحالة `status: "completed"` مع النتيجة نفسها `result` (انظر [تتبع التقدم](#progress-tracking))، لذا اقرأ `status` هنا وليس من التدفق عندما تحتاج إلى معرفة ما إذا أُلغيت الدفعة.

## تسليم التوقيع {#signature-handoff}

يمكن للأداة `sign-pdf` أن تأخذ توقيعًا من الهاتف. قم بإنشاء جلسة تسليم لمهمة التوقيع، وقم بعرض `/sign/<token>` كرمز QR، واستقصاء حتى يقوم الهاتف بتحميل ملف PNG. تحتاج مسارات سطح المكتب إلى رمز الجلسة؛ يأخذ المساران العامان رمز التسليم فقط.

| الطريقة | المسار | الوصول | الوصف |
|--------|------|--------|-------------|
| `POST` | `/api/v1/tools/pdf/sign-pdf/handoff` | مصادَق | قم بإنشاء جلسة من `jobId`. إرجاع معرف الجلسة والرمز المميز ومسار الهاتف المحمول وانتهاء الصلاحية بـ `201`. |
| `GET` | `/api/v1/tools/pdf/sign-pdf/handoff/:sessionId?jobId=...` | مصادَق | تحقق من الجلسة. إرجاع حالة pending، أو ready مع التوقيع. يمكن فقط للمنشئ الذي يتحقق من نفس الوظيفة قراءتها. |
| `GET` | `/api/v1/sign-pdf-handoff/:token` | عام | يقوم الهاتف بالتحقق من الارتباط. إرجاع الحالة pending أو used وانتهاء الصلاحية. |
| `POST` | `/api/v1/sign-pdf-handoff/:token/signature` | عام | قم بتحميل توقيع PNG واحد، بحجم يصل إلى 1 ميجابايت. إرجاع `{"ok":true}`. |

الرمز المميز هو القدرة الكاملة التي يحصل عليها الهاتف. وهي صالحة مرة واحدة، وتنتهي بعد خمس دقائق، ولا تصل إلى أي مستند أو صف مهمة أو بيانات مستخدم. رابط يقبل تحميل واحد. الاستطلاع الأول الذي يجد التوقيع يستهلكه. `404` يعني أن الرابط لم يكن موجودًا على الإطلاق، و`409` يعني أنه تم استخدامه بالفعل، و`410` يعني أن صلاحيته انتهت. يحصل التحميل بصيغة غير PNG على `415`، والصورة المفقودة أو غير الصالحة تحصل على `400`، أما التحميل الذي يزيد حجمه عن 1 ميغابايت فيحصل على `413`. لا تحدد هذه المسارات حدًا للسعر لكل مسار؛ لا يزال المحدد العالمي ساريًا.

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

يعمل [PDF Editor](/ar/guide/pdf-editor) انطلاقًا من مستند تحرير: كائن JSON واحد يسرد ترتيب الصفحات وكل تغيير. يطبّقه الخادم على ملف PDF ويعيد النتيجة. يمكنك استخدام المسارات نفسها التي يستخدمها محرر الويب. يحتاج كل مسار إلى المصادقة نفسها المطلوبة للأدوات الأخرى، ويقع تحت `/api/v1/tools/pdf/edit-pdf`.

لتعديل لمرة واحدة بلا صور أو ملفات PDF مُدرَجة أو شهادات، تجاوز الجلسة وأرسل `file` و`ops` إلى `POST /api/v1/tools/pdf/edit-pdf` في طلب واحد.

### تدفق الجلسة {#pdf-editor-session-flow}

المسارات أدناه نسبية إلى `/api/v1/tools/pdf/edit-pdf`.

| الطريقة | المسار | الوصف |
|--------|------|-------------|
| `POST` | `/session` | multipart مع `file`، و`password` و`fileId` (ملف من المكتبة) اختياريان. يعيد `{"sessionId", "inspect"}` مع صفحات المستند ومقاطع النص والتعليقات التوضيحية وحقول النماذج والمخطط التفصيلي لأول الصفحات. الملف الكبير يعيد `202` مع `jobId`؛ اقرأ المحتوى نفسه من `/session/:id/inspect-result/:jobId` عند انتهاء المهمة. |
| `GET` | `/session/:id/inspect?from=0&to=19` | تفاصيل الصفحات لنطاق يبدأ من الصفر، بحد أقصى 20 صفحة في الاستدعاء. |
| `POST` | `/session/:id/assets` | multipart مع `kind` أولًا ثم `file`. قيمة `kind` هي `image` أو `pdf` (صفحات للإدراج) أو `cert` (ملف `.p12` أو `.pfx` بحد أقصى 100 كيلوبايت) أو `attachment`. يعيد `{"assetId"}`؛ وملف `pdf` يعيد أيضًا `inspect` الخاص به. أشر إلى المعرّف من مستند التحرير. |
| `GET` | `/session/:id/signatures` | التوقيعات الرقمية الموجودة بالفعل في الملف: الموقِّع والوقت و`intact` و`modifiedAfter` و`coversWholeDocument`. القيمة `trusted` تكون `false` دائمًا؛ لا يُتحقَّق من شيء عبر الإنترنت. |
| `POST` | `/session/:id/ocr` | JSON `{"language":"eng"}`. يشغّل OCR، ويستبدل ملف PDF الخاص بالجلسة بالنتيجة القابلة للبحث، ويعيد `{"ocr", "inspect"}`. |
| `GET` | `/session/:id/source` | ملف PDF الحالي للجلسة (مفكوك التشفير إذا قدّمت كلمة المرور). |
| `GET` | `/fonts/:fontId/:style` | ملف خط مضمَّن في المحرر. |
| `POST` | `/` | حفظ: `sessionId` (أو `file` و`password`)، و`ops`، واختياريًا `clientJobId` و`fileId` و`saveMode`. يعيد حمولة الأداة المعتادة مع `warnings` و`replaceSkipped` و`readOnlyFilled`؛ والحفظ الأطول يعيد `202` وتصل الحقول نفسها في `result` الخاص بإكمال المهمة. |
| `DELETE` | `/session/:id` | إنهاء الجلسة وإزالة ملفاتها. |

تعود الجلسات إلى المستخدم الذي أنشأها وتنتهي صلاحيتها بعد `PDF_EDITOR_SESSION_TTL_HOURS` من الخمول. تُحتسب استدعاءات الجلسة والفحص وOCR والتوقيعات ضمن `MAX_AI_JOBS_PER_USER`، لذا شغّلها واحدًا تلو الآخر. راجع [رموز أخطاء محرر PDF](/ar/api/errors#pdf-editor-codes) لمعرفة ما تعيده المسارات عند حدوث خطأ.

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

### مستند التحرير {#pdf-editor-ops}

يتحقق الخادم من `ops` وفق المخطط في `packages/shared/src/pdf-editor/ops.ts` (`editDocumentSchema`) ويرد بـ `400` مع الرمز `INVALID_OPS` ونص `details` يسمّي أولى المشكلات. الحقول الاختيارية تأخذ قيمها الافتراضية.

| الحقل | المحتوى |
|-------|----------|
| `version` | دائمًا `1`. |
| `pages` | قائمة صفحات الإخراج بالترتيب. لكل عنصر `id` فريد و`rotate` بقيمة `0` أو `90` أو `180` أو `270`، وهو أحد: `{"kind":"source","source":"base","index":N}` (الصفحة N، من الصفر، من ملف PDF الخاص بالجلسة، أو `source` مضبوطًا على معرّف ملف PDF مُدرَج)، أو `{"kind":"blank","width","height"}` (بالنقاط)، أو `{"kind":"image","assetId","width","height"}`. يحدد `cropBox` الاختياري القص. صفحة المصدر المتروكة خارج القائمة تُحذف. |
| `objects` | كل ما أُضيف أو تغيّر. لكل منها `id` فريد و`pageId` من `pages` و`type`. |
| `document` | `formValues` (حسب اسم الحقل) و`deleteFields` و`redactSearch` و`replaceAll` و`bookmarks` و`metadata` و`pageLabels` و`headerFooter` و`bates` و`watermark` و`attachments`. |
| `export` | `flatten` و`scrubMetadata` و`linearize` و`encrypt` (كلمات المرور والأذونات) و`digitalSignature` (ملف `cert` وكلمة مروره وحقل، وسبب وموقع وجهة اتصال اختيارية). |

الهندسة بنقاط PDF في فضاء الصفحة غير المدوَّرة، والأصل في أعلى اليسار. الألوان بصيغة `#rrggbb`. تعطيك استجابة `inspect` المقاطع والصناديق وقيم xref التي تبني عليها.

قيم `type` للعناصر:

| `type` | الغرض |
|--------|-------|
| `textEdit` | استبدال مقطع نص موجود واحد: `bbox` و`origin` و`dir` و`originalText` و`text` و`font` و`originalFont` و`size` و`color`. |
| `textBox` | نص جديد: `rect` و`text` و`font` و`size` و`color`، إضافة إلى المحاذاة والخلفية والحد والتدوير والشفافية. `mode` هو `content` أو `annotation`. |
| `image` | صورة موضوعة: `rect` و`assetId` والتدوير والشفافية والقص. |
| `whiteout` | مستطيل معبّأ. يغطي المحتوى دون إزالته. |
| `link` | `rect` قابل للنقر مع `url` (`http` أو `https` أو `mailto`) أو هدف `page`. |
| `markup` | `highlight` أو `underline` أو `strikeout` أو `squiggly` فوق `quads`. |
| `note` و`ink` و`shape` و`stamp` و`measure` | تعليقات توضيحية أصلية: ملاحظة لاصقة وخطوط حرة وأشكال (rect وellipse وline وarrow وpolyline وpolygon وcloud) وأختام وقياسات. تأخذ التعليقات التوضيحية `meta` اختياريًا مع نص التعليق والردود وحالة المراجعة. |
| `redaction` | إزالة دائمة تحت `rects`، مع `fill` و`overlayText` اختياري. |
| `formField` | حقل نموذج جديد أو بديل: text أو checkbox أو radio أو combo أو list أو signature أو button. |
| `annotPatch` و`annotDelete` و`widgetDelete` | تغيير تعليق توضيحي أو عنصر واجهة موجود أو حذفه حسب `xref`. |

تُختار الخطوط حسب `family`: معرّف من الكتالوج مثل `noto-sans` أو `noto-serif` أو `noto-sans-mono` أو `helvetica` أو `times` أو `courier`، أو عائلة CJK أو عائلة لغة، أو `original` لإعادة استخدام الخط المضمَّن في المقطع عندما يغطي النص. تنطبق حدود على الصفحات والعناصر وحجم مستند التحرير والملفات المضافة؛ راجع متغيرات `PDF_EDITOR_*` في [الإعدادات](/ar/guide/configuration#processing-limits).

يضيف هذا المستند مربع نص، ويبرز سطرًا، وينقّح مستطيلًا، ويملأ حقل نموذج في الصفحة 1:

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

يمكن أن تتضمن نتائج الحفظ `warnings`: كائنات تحمل `code` (مثل `FONT_FALLBACK` و`TEXT_OVERFLOW` و`SIGNATURE_INVALIDATED` و`REDACT_NO_MATCH`) و`objectId` الذي تخصه ورسالة. التحذير لا يُفشل الحفظ. يحصي `replaceSkipped` مطابقات البحث والاستبدال التي عبرت نصًا بأنماط مختلفة، ويسمّي `readOnlyFilled` الحقول للقراءة فقط التي مُلئت مع ذلك.

## مكتبة الملفات {#file-library}

تخزين ملفات دائم مع سجل الإصدارات.

| الطريقة | المسار | الوصف |
|--------|------|-------------|
| `POST` | `/api/v1/upload` | رفع الملفات إلى مساحة العمل (معالجة مؤقتة) |
| `POST` | `/api/v1/files/upload` | رفع الملفات إلى مكتبة الملفات الدائمة |
| `POST` | `/api/v1/files/save-result` | حفظ نتيجة معالجة أداة كإصدار ملف جديد |
| `GET` | `/api/v1/files` | سرد الملفات المحفوظة (مُقسَّم إلى صفحات، مع البحث) |
| `GET` | `/api/v1/files/:id` | الحصول على البيانات الوصفية للملف + سلسلة الإصدارات |
| `GET` | `/api/v1/files/:id/download` | تنزيل الملف |
| `GET` | `/api/v1/files/:id/thumbnail` | الحصول على صورة مصغرة JPEG بحجم 300 بكسل |
| `DELETE` | `/api/v1/files` | حذف جماعي للملفات وسلاسل إصداراتها (النص: `{ ids: [...] }`) |
| `POST` | `/api/v1/files/download` | تنزيل عدة ملفات في ملف ZIP واحد (النص: `{ ids: [...] }`) |
| `POST` | `/api/v1/files/restore` | استعادة الملفات المحذوفة وسلاسل إصداراتها خلال ساعة من الحذف (النص: `{ ids: [...] }`) |
| `POST` | `/api/v1/fetch-urls` | جلب عناوين URL بعيدة إلى مساحة العمل للاستيراد المستند إلى URL |
| `POST` | `/api/v1/preview` | إنشاء معاينة WebP متوافقة مع المتصفح (لصيغ HEIC/HEIF/RAW) |
| `GET` | `/api/v1/files/:id/preview` | بث معاينة مخزَّنة مؤقتًا أو مُنشأة ومتوافقة مع المتصفح لملف PDF أو مستند Office أو فيديو أو صوت محفوظ |
| `POST` | `/api/v1/preview/generate` | إنشاء معاينة MP4 أو MP3 عند الطلب لملف وسائط مرفوع دون حفظه أولًا |
| `GET` | `/api/v1/download/:jobId/:filename` | تنزيل ملف مُعالَج من مساحة عمل |

لحفظ نتيجة أداة تلقائيًا في المكتبة، ضمّن `fileId` كحقل نموذج multipart يشير إلى ملف موجود في المكتبة. ستُحفظ النتيجة المُعالَجة كإصدار جديد.

## مشاركة النتائج {#result-sharing}

يمكن مشاركة نتيجة الأداة النهائية باستخدام رابط عام. يفتح الرابط صفحة `/s/<token>`، التي لا تحتوي على غلاف تطبيق ولا تحتاج إلى حساب: الرمز المميز في عنوان URL هو بيانات الاعتماد الوحيدة. الرموز المميزة هي قيم base64url مكونة من 43 حرفًا، ويتم إرجاعها مرة واحدة عند الإنشاء وتخزينها كملخصات SHA-256، لذلك لا يمكن لقاعدة البيانات المقروءة إعادة تشغيل الرابط.

| الطريقة | المسار | الوصول | الوصف |
|--------|------|--------|-------------|
| `POST` | `/api/v1/result-shares` | مصادَق | قم بإنشاء رابط لمخرج نهائي واحد يمتلكه المتصل. الجسم `{jobId,filename,expiresIn,password?}`؛ `201` يُرجع `{id,token,path,expiresAt,passwordProtected,clamped}` |
| `DELETE` | `/api/v1/result-shares/:id` | مصادَق | إلغاء الارتباط. يتوقف الارتباط الذي تم إبطاله عن الحل فورًا |
| `GET` | `/api/v1/shares/:token` | عام | قم بحل البيانات التعريفية، أو `{requiresPassword,expiresAt}` حتى يتم إلغاء قفل الرابط |
| `POST` | `/api/v1/shares/:token/unlock` | عام | تحقق من كلمة المرور وقم بتعيين منحة متصفح كل ساعة |
| `GET` | `/api/v1/shares/:token/content` | عام | دفق البايتات للمعاينة. الصور النقطية مضمنة، أما الأنواع الأخرى فتُفرض على المرفقات |
| `GET` | `/api/v1/shares/:token/download` | عام | دفق البايتات كمرفق |

`expiresIn` هو `1h` أو `24h` أو `7d`. لا يتجاوز انتهاء الصلاحية أبدًا الموعد النهائي للاحتفاظ بالنتيجة، ويقول `clamped: true` إن الموعد النهائي قد أدى إلى تقصيره. تتكون كلمة المرور الاختيارية من 4 إلى 128 حرفًا. خمس محاولات خاطئة لقفل الرابط لمدة خمسة عشر دقيقة والإجابة على `429` بـ `Retry-After`؛ كلمة المرور الصحيحة تحدد منحة كل ساعة محددة بانتهاء صلاحية الرابط.

قم بإنشاء استجابات باستخدام `404` عند انتهاء المهمة أو المخرجات أو الاحتفاظ المتبقي، و`403` عند تعطيل المشاركة. يحدث ذلك في مثيل يكون كل زائر فيه هو نفس المستخدم المجهول المقيد (#778)، وفي مثيلات المصادقة الاختيارية حتى يقوم شخص ما بتسجيل الدخول (#132). تستجيب الروابط غير المعروفة، والمُلغاة، ومنتهية الصلاحية، والمكتسحة جميعها بـ `404`، ولا توجد حالة مختلفة أبدًا من شأنها تأكيد وجود الرمز المميز. يستجيب الرابط المحمي بكلمة مرور بـ `401` من مسارات المحتوى والتنزيل حتى ينجح `unlock`. يستجيب `unlock` بـ `401` لكلمة مرور خاطئة، و`400` للنص المشوه، و`404` للارتباط الميت. يستجيب الإلغاء بـ `404` للارتباط المفقود أو الأجنبي.

ترسل بيانات التعريف والمحتوى ومسارات التنزيل `Cache-Control: private, no-store` و`Referrer-Policy: no-referrer` و`X-Content-Type-Options: nosniff` و`X-Robots-Tag: noindex, nofollow`. تقوم صفحة `/s/<token>` أيضًا بتعيين العلامات الوصفية `robots` و`referrer`. لم يتم تعيين حد للسعر لكل مسار، لذلك يتم تطبيق المحدد العالمي.


## إدارة مفاتيح API {#api-key-management}

| الطريقة | المسار | الوصول | الوصف |
|--------|------|--------|-------------|
| `POST` | `/api/v1/api-keys` | مصادَق | إنشاء مفتاح جديد - يُعرض مرة واحدة |
| `GET` | `/api/v1/api-keys` | مصادَق | سرد المفاتيح (الاسم، المعرّف، lastUsedAt - لا المفتاح الخام) |
| `DELETE` | `/api/v1/api-keys/:id` | مصادَق | حذف المفتاح |

## الفرق {#teams}

| الطريقة | المسار | الوصول | الوصف |
|--------|------|--------|-------------|
| `GET` | `/api/v1/teams` | مسؤول (`teams:manage`) | سرد الفرق |
| `POST` | `/api/v1/teams` | مسؤول (`teams:manage`) | إنشاء فريق |
| `PUT` | `/api/v1/teams/:id` | مسؤول (`teams:manage`) | تحديث فريق (يلزم حقل واحد على الأقل) |
| `DELETE` | `/api/v1/teams/:id` | مسؤول (`teams:manage`) | حذف فريق (لا يمكن حذف الفريق الافتراضي أو الفرق التي بها أعضاء) |

## الإعدادات {#settings}

يستخدم تكوين وقت التشغيل مجموعة مغلقة من المفاتيح المعروفة. تتطلب القراءة `settings:read` وتتطلب الكتابة `settings:write`؛ كما تتطلب مفاتيح الأمان والامتثال على التوالي `security:manage` أو `compliance:manage`. تتطلب الإعدادات السرية صلاحية مسؤول كاملة، بينما تكون بيانات الاعتماد والحالة التي تديرها نقاط نهاية مخصصة للقراءة فقط هنا. يتم التحقق من صحة التحديثات المجمّعة قبل كتابة أي قيمة.

| الطريقة | المسار | الوصف |
|--------|------|-------------|
| `GET` | `/api/v1/settings` | الحصول على جميع الإعدادات |
| `PUT` | `/api/v1/settings` | تحديث الإعدادات جماعيًا (نص JSON مع أزواج مفتاح-قيمة) |
| `GET` | `/api/v1/settings/:key` | الحصول على إعداد محدد بالمفتاح |

مفاتيح نموذجية: `disabledTools` (مصفوفة JSON من معرّفات الأدوات)، و`enableExperimentalTools` (قيمة منطقية)، و`loginAttemptLimit` (سياسة أمان)، و`auditRetentionDays` (سياسة امتثال). تُرفض المفاتيح غير المعروفة.

## التفضيلات {#preferences}

تفضيلات كل مستخدم منفصلة عن إعدادات مثيل الخادم. يمكن لأي مستخدم مصادَق قراءة خريطة تفضيلاته الخاصة وتحديثها.

| الطريقة | المسار | الوصف |
|--------|------|-------------|
| `GET` | `/api/v1/preferences` | الحصول على تفضيلات المستخدم الحالي كـ `{ "preferences": { ... } }` |
| `PUT` | `/api/v1/preferences` | إدراج أو تحديث مفتاح تفضيل واحد أو أكثر للمستخدم الحالي |

## الإعدادات المسبقة للأداة المحفوظة {#saved-tool-presets}

الإعداد المسبق هو كائن إعدادات مسمى لأداة واحدة، يتم تحديد نطاقه مثل مكتبة الملفات: يرى المستخدمون الصفوف الخاصة بهم ويغيرونها، ويصل `files:all` إلى كل مالك. تقوم صفحة الأداة بحفظ الإعدادات الموجودة بها وتحميلها مرة أخرى في نفس النموذج، لذا فإن `settings` هو نفس كائن JSON الذي يقبله طلب الأداة. يقتصر على 16 كيلو بايت.

| الطريقة | المسار | الوصول | الوصف |
|--------|------|--------|-------------|
| `GET` | `/api/v1/tool-presets?toolId=<id>` | مصادَق | قم بإدراج الإعدادات المسبقة للمستخدم لأداة واحدة، الأحدث أولاً |
| `POST` | `/api/v1/tool-presets` | مصادَق | احفظ `{toolId,name,settings}` وأعد `{preset}` باستخدام `201` |
| `PATCH` | `/api/v1/tool-presets/:id` | مصادَق | قم بإعادة تسمية الإعداد المسبق أو استبدال إعداداته أو كليهما |
| `DELETE` | `/api/v1/tool-presets/:id` | مصادَق | حذف إعداد مسبق وإرجاع `{ok:true}` |

الأسماء فريدة لكل مستخدم وأداة؛ إجابات مكررة `409` مع `CONFLICT`. الإجابات المفقودة أو الأجنبية أو المحذوفة مسبقًا `404` مع `NOT_FOUND`، أبدًا `403`. ترفض عملية التحقق من الصحة معرف أداة غير معروف، واسمًا فارغًا أو أكثر من 80 حرفًا، وحمولة إعدادات غير كائنية أو أكثر من 16 كيلوبايت مع `400` و`VALIDATION_ERROR`. تستخدم هذه المسارات المحدد العالمي ولا تحدد أي حد لكل مسار.


## الأدوار {#roles}

إدارة أدوار مخصصة بأذونات دقيقة.

تخضع عملية إنشاء الأدوار وتعديلها لتقييد الصلاحيات: لا يمكن للدور المقترح أو الحالي أن يتجاوز رتبة المنفّذ، أو يتعدى أذوناته الفعّالة، أو يوسّع نطاق أدواته. وتدخل نطاقات مفاتيح API في هذا التحقق. كما يتطلب حذف دور مخصص صلاحية تعيين الدور الاحتياطي المضمّن `user` المستخدم لأعضائه.

| الطريقة | المسار | الوصول | الوصف |
|--------|------|--------|-------------|
| `GET` | `/api/v1/roles` | مسؤول (`audit:read`) | سرد جميع الأدوار مع أعداد المستخدمين |
| `POST` | `/api/v1/roles` | مسؤول (`security:manage`) | إنشاء دور مخصص (`name`، `description`، `permissions`) |
| `PUT` | `/api/v1/roles/:id` | مسؤول (`security:manage`) | تحديث دور مخصص (لا يمكن تعديل الأدوار المدمجة) |
| `DELETE` | `/api/v1/roles/:id` | مسؤول (`security:manage`) | حذف دور مخصص (لا يمكن حذف الأدوار المدمجة؛ يعود المستخدمون المتأثرون إلى الدور `user`) |

الأذونات المتاحة (17): `tools:use`، `files:own`، `files:all`، `apikeys:own`، `apikeys:all`، `pipelines:own`، `pipelines:all`، `settings:read`، `settings:write`، `users:manage`، `teams:manage`، `features:manage`، `system:health`، `audit:read`، `compliance:manage`، `webhooks:manage`، `security:manage`.

## سجل التدقيق {#audit-log}

نقطة نهاية للمسؤول فقط لمراجعة الإجراءات المتعلقة بالأمان.

| الطريقة | المسار | الوصول | الوصف |
|--------|------|--------|-------------|
| `GET` | `/api/v1/audit-log` | مسؤول (`audit:read`) | سجل تدقيق مُقسَّم إلى صفحات مع مرشحات اختيارية |

معاملات الاستعلام:

| المعامل | الوصف |
|-----------|-------------|
| `page` | رقم الصفحة (الافتراضي: 1) |
| `limit` | المدخلات لكل صفحة (الافتراضي: 50، الحد الأقصى: 100) |
| `action` | التصفية حسب نوع الإجراء (مثال `ROLE_CREATED`، `ROLE_DELETED`) |
| `ip` | التصفية حسب عنوان IP المصدر |
| `from` | تصفية المدخلات بعد تاريخ ISO 8601 هذا |
| `to` | تصفية المدخلات قبل تاريخ ISO 8601 هذا |

## التحليلات {#analytics}

| الطريقة | المسار | الوصول | الوصف |
|--------|------|--------|-------------|
| `GET` | `/api/v1/config/analytics` | عام | الحصول على تهيئة التحليلات الفعلية (مفتاح PostHog، DSN لـ Sentry، معدل أخذ العينات). تكون المفاتيح وDSN ومعرّف مثيل الخادم فارغة عند إيقاف التحليلات، سواءً من التضمين وقت الترجمة أو من إعداد `analyticsEnabled` لمثيل الخادم. |
| `POST` | `/api/v1/feedback` | مصادَق | إرسال ملاحظات المستخدم الصريحة إلى مشروع PostHog المهيَّأ كـ `feedback_submitted`. يحترم المسار بوابة التحليلات، ويحدّ معدل الإرسال، ويزيل حقول الاتصال ما لم يكن `contactOk` صحيحًا، ولا يقبل أبدًا محتويات الملفات أو أسماء الملفات أو مسارات الرفع أو نص الخطأ الخاص الخام. عند تعطيل التحليلات، يُرجع `{ "ok": true, "accepted": false }`. |
| `PUT` | `/api/v1/settings` | مسؤول (`settings:write`) | تعيين إلغاء الاشتراك على مستوى مثيل الخادم. أرسل نص JSON `{ "analyticsEnabled": "false" }` لإيقاف التحليلات للجميع، أو `"true"` لإعادة تشغيلها. |

## الميزات / حزم الذكاء الاصطناعي {#features-ai-bundles}

إدارة حزم ميزات الذكاء الاصطناعي (تثبيت/إلغاء تثبيت حزم نماذج الذكاء الاصطناعي في بيئة Docker). فضّل نقطة نهاية التثبيت على مستوى الأداة عند تفعيل أداة من أتمتة مخصصة: تحتاج بعض أدوات الذكاء الاصطناعي إلى أكثر من حزمة مشتركة، وتتخطى هذه النقطة الحزم المثبَّتة مسبقًا وتُدرج المفقودة فقط في الطابور.

OCR هو تحسين اختياري وليس تبعية ثابتة. تعمل طبقة `fast` Tesseract بدون حزمة؛ يقوم `POST /api/v1/admin/features/ocr/install` بتثبيت حزمة RapidOCR الموقعة لـ `balanced` و`best` على Linux amd64 أو arm64. يستخدم وقت تشغيل OCR الدقيق CPU على وحدة المعالجة المركزية (CPU) فقط ومضيفي NVIDIA ويتطلب ما لا يقل عن 4 GiB من الذاكرة الفعالة (حد cgroup للحاوية التي تم تكوينها، وإلا فإن ذاكرة المضيف). يُبلغ SnapOtter عن سبب توافق `requiredMemoryBytes` و`effectiveMemoryBytes` و`insufficient-memory`، ويرفض التثبيت غير المتوافق قبل التنزيل. لا تنطبق متطلبات الذاكرة هذه على `fast`. تحتوي الحزمة على حوالي 208-234 MiB للتنزيل و409-488 MiB مثبتة، اعتمادًا على الهدف؛ يربط الفهرس الموقع الأحجام الدقيقة المفروضة أثناء التثبيت.

| الطريقة | المسار | الوصول | الوصف |
|--------|------|--------|-------------|
| `GET` | `/api/v1/features` | مصادَق | سرد جميع حزم الميزات وحالة تثبيتها |
| `POST` | `/api/v1/admin/features/:bundleId/install` | مسؤول (`features:manage`) | تثبيت حزمة ميزة (غير متزامن، يُرجع `jobId` لتتبع التقدم) |
| `POST` | `/api/v1/admin/tools/:toolId/features/install` | مسؤول (`features:manage`) | تثبيت كل حزمة تتطلبها أداة؛ يُرجع حالة مُدرَج في الطابور/متخطى لكل حزمة |
| `POST` | `/api/v1/admin/features/:bundleId/uninstall` | مسؤول (`features:manage`) | إلغاء تثبيت حزمة ميزة وتنظيف ملفات النموذج |
| `GET` | `/api/v1/admin/features/disk-usage` | مسؤول (`features:manage`) | الحصول على إجمالي استخدام القرص لنماذج الذكاء الاصطناعي |
| `POST` | `/api/v1/admin/features/import` | المشرف (`features:manage`) | استيراد حزمة AI قديمة (`file`) أو إصدار OCR دون اتصال (`index` بالإضافة إلى `archive`) |

ذو فجوة هوائية OCR يجب أن يتضمن الاستيراد موقعة الإصدار `ocr-runtime-index.json` وأرشيف النظام الأساسي المطابق. SnapOtter ينطبق نفس الشيء Ed25519 إمضاء، تجزئة قطعة أثرية, التوافق, اِستِخلاص، وفحوصات اختبار الدخان المستخدمة في التثبيت عبر الإنترنت:

```bash
curl -X POST http://localhost:1349/api/v1/admin/features/import \
  -H "Authorization: Bearer <admin-token>" \
  -F "index=@ocr-runtime-index.json" \
  -F "archive=@ocr-linux-amd64-cpu-py312.tar.gz"
```

استخدم أرشيف `linux-arm64-cpu-py312` على arm64. يتم رفض قطعة أثرية موقعة لهدف آخر بدلاً من تثبيتها.

## عمليات الإدارة {#admin-operations}

نقاط نهاية تشغيلية للرصد والدعم وإعداد تقارير الاستخدام وحالة النسخ الاحتياطي.

| الطريقة | المسار | الوصول | الوصف |
|--------|------|--------|-------------|
| `GET` | `/api/v1/admin/log-level` | مسؤول (`settings:write`) | قراءة مستوى سجل التشغيل الحالي |
| `POST` | `/api/v1/admin/log-level` | مسؤول (`settings:write`) | تغيير مستوى سجل التشغيل (`fatal`، `error`، `warn`، `info`، `debug`، `trace`، أو `silent`) |
| `GET` | `/api/v1/metrics` | مسؤول (`system:health`) | مقاييس Prometheus بصيغة نصية |
| `GET` | `/api/v1/admin/support-bundle` | مسؤول (`system:health`) | تنزيل حزمة دعم تشخيصية ZIP مُنقَّحة |
| `GET` | `/api/v1/admin/usage` | مسؤول (`audit:read`) | بيانات لوحة معلومات الاستخدام، مع معامل استعلام `days` اختياري |
| `GET` | `/api/v1/admin/backup-status` | مسؤول (`system:health`) | قراءة البيانات الوصفية لآخر نسخة احتياطية وحالة حداثتها |
| `POST` | `/api/v1/admin/backup-status` | مسؤول (`system:health`) | تسجيل نسخة احتياطية مكتملة (`type`، `sizeBytes` اختياري، `notes` اختياري) |

## واجهات برمجة تطبيقات المؤسسات {#enterprise-apis}

هذه المسارات مقيَّدة بالترخيص عبر ميزة المؤسسة المرتبطة بها. وما زالت تتطلب إذن SnapOtter المُدرَج.

**المسؤول المضمّن بكامل الصلاحيات** يعني أن الجهة المصادق عليها تحمل دور `admin` وتمتلك مجموعة أذونات المسؤول الفعّالة بالكامل. لا يتأهل نطاق مفتاح API إذا أغفل أي إذن من أذونات المسؤول.

| الطريقة | المسار | الوصول | الوصف |
|--------|------|--------|-------------|
| `GET` | `/api/v1/enterprise/audit/export` | مسؤول (`audit:read`) | تصدير مدخلات التدقيق كـ JSON أو CSV مع مرشحات |
| `GET` | `/api/v1/enterprise/config/export` | مسؤول مضمّن بكامل الصلاحيات | تصدير تهيئة مثيل الخادم المُنقَّحة والأدوار المخصصة والفرق |
| `POST` | `/api/v1/enterprise/config/import` | مسؤول مضمّن بكامل الصلاحيات | استيراد التهيئة، مع تشغيل تجريبي اختياري |
| `GET` | `/api/v1/enterprise/ip-allowlist` | مسؤول (`security:manage`) | قراءة قائمة CIDR المسموح بها المهيَّأة |
| `PUT` | `/api/v1/enterprise/ip-allowlist` | مسؤول (`security:manage`) | تحديث قائمة CIDR المسموح بها مع منع الإقفال الذاتي |
| `GET` | `/api/v1/enterprise/legal-hold` | مسؤول (`compliance:manage`) | سرد الحجوزات القانونية للمستخدمين والفرق |
| `PUT` | `/api/v1/enterprise/legal-hold` | مسؤول (`compliance:manage`) | تطبيق أو رفع حجز قانوني على مستخدم أو فريق |
| `POST` | `/api/v1/enterprise/scim/token` | مسؤول مضمّن بكامل الصلاحيات | إنشاء رمز حامل SCIM، يُرجع مرة واحدة |
| `DELETE` | `/api/v1/enterprise/scim/token` | مسؤول مضمّن بكامل الصلاحيات | إبطال رمز حامل SCIM الحالي |
| `GET` | `/api/v1/enterprise/siem/config` | مسؤول (`webhooks:manage`) | قراءة تهيئة إعادة توجيه SIEM |
| `PUT` | `/api/v1/enterprise/siem/config` | مسؤول (`webhooks:manage`) | تحديث تهيئة إعادة توجيه SIEM |
| `GET` | `/api/v1/enterprise/webhooks` | مسؤول (`webhooks:manage`) | سرد وجهات الويب هوك |
| `POST` | `/api/v1/enterprise/webhooks` | مسؤول (`webhooks:manage`) | إنشاء وجهة ويب هوك |
| `PUT` | `/api/v1/enterprise/webhooks/:index` | مسؤول (`webhooks:manage`) | تحديث وجهة ويب هوك |
| `DELETE` | `/api/v1/enterprise/webhooks/:index` | مسؤول (`webhooks:manage`) | حذف وجهة ويب هوك |
| `POST` | `/api/v1/enterprise/webhooks/:index/test` | مسؤول (`webhooks:manage`) | إرسال حمولة ويب هوك تجريبية |
| `POST` | `/api/v1/enterprise/users/:id/export` | مسؤول (`compliance:manage`) | بدء مهمة تصدير مستخدم بموجب GDPR |
| `GET` | `/api/v1/enterprise/users/:id/export/:jobId` | مسؤول (`compliance:manage`) | قراءة حالة تصدير GDPR ورابط التنزيل |
| `DELETE` | `/api/v1/enterprise/users/:id/purge` | مسؤول (`compliance:manage`؛ صلاحية الهدف) | تطهير بيانات مستخدم نهائيًا بعد التأكيد |
| `DELETE` | `/api/v1/enterprise/teams/:id/purge` | مسؤول (`compliance:manage`؛ صلاحية جميع الأعضاء) | تطهير بيانات فريق نهائيًا بعد التأكيد |
| `GET` | `/api/v1/admin/version` | مسؤول (`system:health`) | قراءة البيانات الوصفية لإصدار التطبيق والبناء وNode والمخطط |
| `GET` | `/api/v1/admin/migrations/pending` | مسؤول (`system:health`) | مقارنة عمليات الترحيل المُحزَّمة بعمليات الترحيل المُطبَّقة |
| `GET` | `/api/v1/admin/upgrade-check` | مسؤول (`system:health`) | تشغيل فحوصات جاهزية الترقية |

### SCIM 2.0 {#scim-2-0}

نقاط نهاية اكتشاف SCIM عامة. تتطلب نقاط نهاية المستخدمين والمجموعات رمز حامل SCIM المُنشأ أعلاه. الرموز القديمة غير المُصنَّفة بإصدار غير صالحة ويجب إعادة إصدارها كرموز `so_scim_v2_...` بواسطة مسؤول مضمّن بكامل الصلاحيات.

| الطريقة | المسار | الوصول | الوصف |
|--------|------|--------|-------------|
| `GET` | `/api/v1/scim/v2/ServiceProviderConfig` | عام | قدرات خادم SCIM |
| `GET` | `/api/v1/scim/v2/Schemas` | عام | اكتشاف مخطط SCIM |
| `GET` | `/api/v1/scim/v2/ResourceTypes` | عام | اكتشاف نوع مورد SCIM |
| `GET` | `/api/v1/scim/v2/Users` | رمز SCIM | سرد المستخدمين، مع مرشح SCIM اختياري |
| `POST` | `/api/v1/scim/v2/Users` | رمز SCIM | إنشاء مستخدم |
| `GET` | `/api/v1/scim/v2/Users/:id` | رمز SCIM | الحصول على مستخدم |
| `PUT` | `/api/v1/scim/v2/Users/:id` | رمز SCIM | استبدال مستخدم |
| `DELETE` | `/api/v1/scim/v2/Users/:id` | رمز SCIM | إلغاء تفعيل مستخدم بشكل مرن |
| `GET` | `/api/v1/scim/v2/Groups` | رمز SCIM | سرد الفرق كمجموعات SCIM |
| `POST` | `/api/v1/scim/v2/Groups` | رمز SCIM | إنشاء فريق |
| `GET` | `/api/v1/scim/v2/Groups/:id` | رمز SCIM | الحصول على فريق |
| `PUT` | `/api/v1/scim/v2/Groups/:id` | رمز SCIM | استبدال فريق وعضوية مجموعة |
| `DELETE` | `/api/v1/scim/v2/Groups/:id` | رمز SCIM | حذف فريق |

## قوالب الميمات {#meme-templates}

واجهة برمجة تطبيقات داعمة لأداة مُولِّد الميمات.

| الطريقة | المسار | الوصول | الوصف |
|--------|------|--------|-------------|
| `GET` | `/api/v1/meme-templates` | مصادَق | سرد جميع قوالب الميمات المتاحة مع مواضع مربعات النص |
| `GET` | `/api/v1/meme-templates/full/:filename` | مصادَق | تقديم صورة القالب بالحجم الكامل |
| `GET` | `/api/v1/meme-templates/thumbs/:filename` | مصادَق | تقديم صورة مصغرة للقالب |
| `GET` | `/api/v1/meme-templates/fonts/:filename` | مصادَق | تقديم ملف الخط المستخدم في عرض نص الميم |

## استجابات الأخطاء {#error-responses}

تُرجع جميع الأخطاء JSON:

```json
{
  "error": "Human-readable message",
  "code": "MACHINE_READABLE_CODE"
}
```

| الحالة | المعنى |
|--------|---------|
| 400 | طلب غير صالح / فشل التحقق |
| 401 | غير مصادَق |
| 403 | أذونات غير كافية |
| 404 | المورد غير موجود |
| 413 | الملف كبير جدًا (راجع `MAX_UPLOAD_SIZE_MB`) |
| 422 | فشلت المعالجة بعد التحقق |
| 429 | تم تحديد المعدل (راجع `RATE_LIMIT_PER_MIN`) |
| 409 | حزمة ميزة الذكاء الاصطناعي المطلوبة غير مثبَّتة (`FEATURE_NOT_INSTALLED`) |
| 500 | خطأ داخلي في الخادم |
| 503 | لا يمكن للخادم تخزين الرفع أو النتيجة، أو تشغيل المحرك الذي يحتاجه. يحدد `code` أي الحالتين. عطل التخزين هو أحد الرموز `workspace-cap` (لا يتسع الرفع لمساحة العمل المتبقية)، أو `disk-free-floor` (القرص أقل من حد المساحة الحرة)، أو `storage-full`، أو `storage-not-writable`، أو `storage-write-failed`، أو `storage-unavailable` (تعذر الوصول إلى نظام الملفات المحلي أو خدمة S3). يعني `ENGINE_UNAVAILABLE` أن وحدة فك ترميز أو ffprobe أو qpdf لم تتمكن من العمل. أعد المحاولة بعد انتظار قصير. يزول عطل التخزين عند تحرير مساحة أو تعافي خدمة التخزين، ويزول `ENGINE_UNAVAILABLE` عندما يصلح المسؤول المحرك أو يعيد تثبيته. |
