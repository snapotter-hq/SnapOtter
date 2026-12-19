---
description: "تغيير حجم الصور بالبكسل أو النسبة المئوية أو الحجم الفيزيائي عند DPI محدد أو باستخدام أوضاع الملاءمة."
i18n_source_hash: e46d9f139a0b
i18n_provenance: human
i18n_output_hash: 6a9e1f5f5202
i18n_hash_version: 2
---

# تغيير حجم الصورة {#resize}

غيّر حجم الصور بتحديد أبعاد بكسل دقيقة، أو حجم فيزيائي بالسنتيمتر أو المليمتر أو البوصة عند DPI محدد، أو معامل قياس بالنسبة المئوية، أو وضع ملاءمة يتحكم في كيفية تكيّف الصورة مع الأبعاد المستهدفة.

## نقطة نهاية الـ API {#api-endpoint}

`POST /api/v1/tools/image/resize`

يقبل بيانات نموذج متعدد الأجزاء مع ملف صورة وحقل JSON باسم `settings`.

## المعاملات {#parameters}

| المعامل | النوع | مطلوب | القيمة الافتراضية | الوصف |
|-----------|------|----------|---------|-------------|
| width | number | لا | - | العرض المستهدف بالبكسل عندما تكون `unit` هي `px` (أقصى 16383)، أو حجم فيزيائي بالوحدة المختارة |
| height | number | لا | - | الارتفاع المستهدف بالبكسل عندما تكون `unit` هي `px` (أقصى 16383)، أو حجم فيزيائي بالوحدة المختارة |
| unit | string | لا | `"px"` | وحدة `width` و`height`: `px` أو `cm` أو `mm` أو `in`. تُحوَّل الوحدات الفيزيائية إلى بكسل عند `dpi` ولا يمكن دمجها مع `percentage` أو `preset` |
| dpi | integer | لا | `300` | دقة الطباعة المستخدمة لتحويل الوحدات الفيزيائية والمكتوبة في الإخراج، من 1 إلى 2400 |
| fit | string | لا | `"contain"` | كيف تلائم الصورة الأبعاد: `contain`، `cover`، `fill`، `inside`، `outside` |
| withoutEnlargement | boolean | لا | `false` | منع التكبير إذا كانت الصورة أصغر من الهدف |
| percentage | number | لا | - | القياس بالنسبة المئوية (مثل 50 لنصف الحجم) |
| preset | string | لا | - | معرّف لوحة وسائل التواصل الاجتماعي من القائمة أدناه. يضبط العرض والارتفاع، ويجعل `fit` افتراضيًا `cover`. |
| background | string | لا | - | لون الحشو السداسي (hex) لـ `fit: "contain"` (مثل `"#ffffff"`). بدونه تبقى الصيغ ذات قناة ألفا شفافة ويُحشى JPEG بالأسود. |

يجب توفير واحد على الأقل من `width` أو `height` أو `percentage` أو `preset`. يحدد الإعداد الجاهز preset الحجم، لذا لا يمكن إرساله مع `width` أو `height` أو `percentage`.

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

### الأحجام الفيزيائية {#physical-sizes}

اضبط `unit` على `cm` أو `mm` أو `in` لتحديد `width` و`height` كحجم مطبوع بدلًا من شبكة بكسل. يُحوَّل كل جانب إلى بكسل عند `dpi` باستخدام `Math.round`، لذا يصبح 3.5 سم عند 300 DPI مساويًا 413 px. حدّد بُعدًا واحدًا ويتبع الآخر نسبة أبعاد المصدر، تمامًا كما في وضع البكسل.

يطبّق الوضع الفيزيائي حد 16383 بكسل لكل جانب والحد الإجمالي للبكسل على الحجم المحوَّل، لا على الرقم الذي أرسلته. ويكتب DPI في وسم الكثافة في الإخراج، ليطبع الملف بالحجم المطلوب. القيمة الافتراضية لـ`dpi` هي 300 ويقبل أعدادًا صحيحة من 1 إلى 2400.

لا يمكن دمج الحجم الفيزيائي مع `percentage` أو `preset`. كما يُرفض مع APNG المتحرك وTIFF متعدد الصفحات وصيغ الإخراج التي لا يمكنها تخزين وسم كثافة (WebP، GIF، AVIF، JXL). حوّل الملف إلى PNG أو JPEG أو TIFF أولًا، أو غيّر الحجم بالبكسل.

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

تغيير الحجم إلى حجم مطبوع:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"width": 3.5, "unit": "cm", "dpi": 300}'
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
