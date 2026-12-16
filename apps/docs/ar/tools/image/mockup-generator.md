---
description: "ضع تصميمًا على قالب هاتف أو حاسوب محمول أو ملصق أو كوب أو قميص باستخدام تشويه المنظور، أو على صورة القالب الخاصة بك."
i18n_source_hash: fd56c74fd8d0
i18n_provenance: machine
i18n_output_hash: f542dc137534
i18n_hash_version: 2
---

# منشئ المحاكاة {#mockup-generator}

ضع تصميمًا على قالب منتج. يُشوَّه التصميم على شاشة القالب أو منطقة الطباعة فيه بتحويل المنظور، ثم يُركَّب مع ظل وخلفية اختياريين. تشمل القوالب المدمجة الهواتف والأجهزة اللوحية والحواسيب المحمولة وشاشة وملصقات وكوبًا وقميصًا. يقبل الوضع المخصص صورة القالب الخاصة بك والزوايا الأربع لمنطقة الطباعة.

## نقطة نهاية API {#api-endpoint}

`POST /api/v1/tools/image/mockup-generator`

يقبل بيانات نموذج multipart مع ملف صورة واحد (التصميم) وحقل JSON باسم `settings`. في الوضع المخصص، أرسل ملفَّي صورة: التصميم أولًا ثم صورة القالب.

## المعاملات {#parameters}

| المعامل | النوع | مطلوب | الافتراضي | الوصف |
|-----------|-----------|-----------|-----------|-----------|
| template | string | لا | `"iphone"` | معرّف قالب مدمج، أو `"custom"` |
| customCorners | array | لا | مستطيل بإزاحة 10% | أربع نقاط `{x, y}`، كل قيمة بين 0 و1، ككسور من صورة القالب، باتجاه عقارب الساعة بدءًا من أعلى اليسار. في الوضع المخصص فقط |
| fit | string | لا | `"cover"` | كيفية ملء التصميم لمنطقة الطباعة: `cover` أو `contain` أو `stretch` |
| backgroundType | string | لا | `"transparent"` | `transparent` أو `solid` أو `linear-gradient` أو `radial-gradient` |
| backgroundColor | string | لا | `"#f3f4f6"` | لون hex للخلفية الخالصة |
| gradientStops | array | لا | تدرّج بنفسجي | محطتان أو أكثر من `{color, position}` (الموضع 0-100) |
| gradientAngle | number | لا | `135` | زاوية التدرّج الخطي (0-360) |
| padding | integer | لا | `0` | المسافة حول المحاكاة بالبكسل (0-256) |
| shadowPreset | string | لا | `"none"` | `none` أو `subtle` أو `medium` أو `dramatic` |
| outputFormat | string | لا | `"png"` | `png` أو `jpeg` أو `webp` |

معرّفات القوالب المدمجة: `iphone`, `iphone-dark`, `ipad`, `ipad-dark`, `macbook`, `macbook-dark`, `phone-tilted`, `monitor`, `poster-frame`, `poster-angled`, `mug`, `tshirt`.

## مثال على الطلب {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/mockup-generator \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@design.png" \
  -F 'settings={"template": "phone-tilted", "backgroundType": "solid", "padding": 48, "shadowPreset": "medium"}'
```

قالب مخصص:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/mockup-generator \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@design.png" \
  -F "file=@my-template.jpg" \
  -F 'settings={"template": "custom", "customCorners": [{"x":0.2,"y":0.25},{"x":0.78,"y":0.22},{"x":0.8,"y":0.7},{"x":0.19,"y":0.72}]}'
```

## مثال على الاستجابة {#example-response}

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

## ملاحظات {#notes}

- يعطي `designCorners` موضع الزوايا الأربع للتصميم بالبكسل في الإخراج (أعلى اليسار، أعلى اليمين، أسفل اليمين، أسفل اليسار)، بعد تطبيق الحشو والظل.
- يجب أن تشكّل الزوايا الأربع المخصصة شكلًا محدبًا بهذا الترتيب. يُرفض الشكل المتقاطع أو المقعّر برمز 400.
- يستخدم قالبا الكوب والقميص منطقة طباعة مسطحة مع تظليل خفيف. لا يلتف التصميم حول انحناء الكوب.
- مع `contain`، يبقى أي جزء غير مغطى من شاشة الجهاز أسود، ويُظهر أي جزء غير مغطى من منطقة الطباعة المنتج.
- يتبع حجم الإخراج القالب (أو صورة القالب الخاصة بك) مضافًا إليه الحشو والظل، ويخضع لحدود الإخراج نفسها المطبقة على تغيير الحجم.
