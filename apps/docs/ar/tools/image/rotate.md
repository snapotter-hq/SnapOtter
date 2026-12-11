---
description: "تدوير الصور بأي زاوية وقلبها أفقيًا أو رأسيًا."
i18n_source_hash: acd7099eef06
i18n_provenance: human
i18n_output_hash: 8fa6de48699a
i18n_hash_version: 2
---

# تدوير وعكس الصورة {#rotate-flip}

دوّر الصور بزاوية اختيارية و/أو اقلبها أفقيًا أو رأسيًا. يمكن دمج عمليات التدوير والقلب في طلب واحد.

## نقطة نهاية الـ API {#api-endpoint}

`POST /api/v1/tools/image/rotate`

يقبل بيانات نموذج متعدد الأجزاء مع ملف صورة وحقل JSON باسم `settings`.

## المعاملات {#parameters}

| المعامل | النوع | مطلوب | القيمة الافتراضية | الوصف |
|-----------|------|----------|---------|-------------|
| angle | number | لا | `0` | زاوية التدوير بالدرجات (باتجاه عقارب الساعة). تقبل أي قيمة عددية. |
| horizontal | boolean | لا | `false` | قلب الصورة أفقيًا (مرآة) |
| vertical | boolean | لا | `false` | قلب الصورة رأسيًا |
| transparent | boolean | لا | `false` | تعبئة الزوايا التي تضيفها عملية التدوير بزاوية غير قائمة بالشفافية. يمكن لصيغ PNG وWebP وAVIF وTIFF وJXL فقط حمل قناة ألفا؛ وتبقى JPEG وGIF سوداء معتمة. وتبقى الخلفية الصريحة، عند تحديدها، هي الأولوية. |

## مثال على الطلب {#example-request}

التدوير 90 درجة باتجاه عقارب الساعة:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/rotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"angle": 90}'
```

القلب أفقيًا:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/rotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"horizontal": true}'
```

التدوير والقلب معًا:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/rotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"angle": 45, "vertical": true}'
```

## مثال على الاستجابة {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 2480000
}
```

## ملاحظات {#notes}

- يُطبَّق التدوير أولًا، ثم عمليات القلب.
- عمليات التدوير غير المضاعفة لـ 90 درجة (مثل 45 درجة) ستوسّع اللوحة لتناسب الصورة المدوّرة. تصبح الزوايا المكشوفة شفافة عندما تكون قيمة `transparent` صحيحة وتدعم صيغة الإخراج قناة ألفا (PNG وWebP وAVIF وTIFF وJXL)؛ أما JPEG وGIF فتبقيان بزوايا سوداء معتمة.
- القيم الشائعة: 90 و180 و270 للتدويرات بمقدار ربع دورة.
- يُطبَّق اتجاه EXIF تلقائيًا قبل المعالجة، لذا يكون التدوير نسبةً إلى الاتجاه المرئي.
