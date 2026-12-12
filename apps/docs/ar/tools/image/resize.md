---
description: "تغيير حجم الصور بالبكسل أو بالنسبة المئوية أو باستخدام أوضاع الملاءمة."
i18n_source_hash: 156bd44896ea
i18n_provenance: human
i18n_output_hash: 27a65d63af9b
i18n_hash_version: 2
---

# تغيير حجم الصورة {#resize}

غيّر حجم الصور بتحديد أبعاد بكسل دقيقة، أو معامل قياس بالنسبة المئوية، أو وضع ملاءمة يتحكم في كيفية تكيّف الصورة مع الأبعاد المستهدفة.

## نقطة نهاية الـ API {#api-endpoint}

`POST /api/v1/tools/image/resize`

يقبل بيانات نموذج متعدد الأجزاء مع ملف صورة وحقل JSON باسم `settings`.

## المعاملات {#parameters}

| المعامل | النوع | مطلوب | القيمة الافتراضية | الوصف |
|-----------|------|----------|---------|-------------|
| width | integer | لا | - | العرض المستهدف بالبكسل (أقصى 16383) |
| height | integer | لا | - | الارتفاع المستهدف بالبكسل (أقصى 16383) |
| fit | string | لا | `"contain"` | كيف تلائم الصورة الأبعاد: `contain`، `cover`، `fill`، `inside`، `outside` |
| withoutEnlargement | boolean | لا | `false` | منع التكبير إذا كانت الصورة أصغر من الهدف |
| percentage | number | لا | - | القياس بالنسبة المئوية (مثل 50 لنصف الحجم) |
| preset | string | لا | - | معرّف لوحة وسائل التواصل الاجتماعي من القائمة أدناه. يضبط العرض والارتفاع، ويجعل `fit` افتراضيًا `cover`. |
| background | string | لا | - | لون الحشو السداسي (hex) لـ `fit: "contain"` (مثل `"#ffffff"`). بدونه تبقى الصيغ ذات قناة ألفا شفافة ويُحشى JPEG بالأسود. |

يجب توفير واحد على الأقل من `width` أو `height` أو `percentage` أو `preset`. يحدد الإعداد الجاهز `preset` الحجم، لذا لا يمكن إرساله مع `width` أو `height` أو `percentage`.

### أوضاع الملاءمة {#fit-modes}

- **contain** - تغيير الحجم للملاءمة ضمن الأبعاد مع الحفاظ على نسبة العرض إلى الارتفاع (قد يترك مساحة فارغة)
- **cover** - تغيير الحجم لتغطية الأبعاد مع الحفاظ على نسبة العرض إلى الارتفاع (قد يقص)
- **fill** - التمدد لمطابقة الأبعاد بالضبط (يتجاهل نسبة العرض إلى الارتفاع)
- **inside** - مثل `contain`، لكنه يُصغّر فقط ولا يُكبّر أبدًا
- **outside** - مثل `cover`، لكنه يُصغّر فقط ولا يُكبّر أبدًا

### إعدادات وسائل التواصل الاجتماعي الجاهزة {#social-media-presets}

يسمّي `preset` لوحة منصة ما ويوفّر عرضها وارتفاعها بدقة، فلا تحتاج إلى حساب البكسلات بنفسك. يملأ الإعداد الجاهز وحده اللوحة بالقص (`fit: "cover"`). اضبط `fit: "contain"` لإظهار الصورة كاملة مع هوامش (letterbox) بدلًا من القص، واضبط `background` لاختيار لون الحشو. يرفض الـ API معرّف إعداد جاهز غير معروف.

- Instagram: `instagram-post-square`، `instagram-story`، `instagram-profile`، `instagram-landscape-post`، `instagram-portrait-post`
- Twitter/X: `x-post-image`، `x-header`، `x-profile`
- Facebook: `facebook-post-image`، `facebook-cover`، `facebook-profile`، `facebook-event-cover`
- YouTube: `youtube-thumbnail`، `youtube-channel-banner`، `youtube-profile`
- LinkedIn: `linkedin-post-image`، `linkedin-banner`، `linkedin-profile`
- TikTok: `tiktok-video-cover`، `tiktok-profile`
- WhatsApp: `whatsapp-profile`
- Pinterest: `pinterest-pin`
- Threads: `threads-post-image`

## مثال على الطلب {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"width": 800, "height": 600, "fit": "contain"}'
```

تغيير الحجم بالنسبة المئوية:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"percentage": 50}'
```

## مثال على الاستجابة {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 980000
}
```

## ملاحظات {#notes}

- أقصى بُعد هو 16383 بكسل على أي من المحورين (حد Sharp/libvips).
- تطابق صيغة الإخراج صيغة الإدخال. تُفكّ ترميزات مدخلات HEIC وRAW وPSD وSVG تلقائيًا قبل المعالجة.
- يُطبَّق اتجاه EXIF تلقائيًا قبل تغيير الحجم.
- تُعد الراية `withoutEnlargement` مفيدة في المعالجة الدفعية حيث قد تكون بعض الصور أصغر بالفعل من الهدف.
