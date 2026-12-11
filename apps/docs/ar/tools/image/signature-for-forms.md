---
description: "اقتصاص التوقيع إلى حدود الحبر، وضبط مربع البكسل بدقة، والإبقاء على حجمه دون حد معيّن بالكيلوبايت."
i18n_source_hash: 5fefbe282325
i18n_provenance: machine
i18n_output_hash: 58170a976d4c
i18n_hash_version: 2
---

# التوقيع للنماذج {#signature-for-forms}

حوّل صورة أو مسحًا ضوئيًا لتوقيع إلى صورة نظيفة وبالحجم الصحيح لنموذج على الإنترنت. تحوّل الأداة المسح إلى حبر وورق بعتبة، وتقصّ الهامش الفارغ، وتلائم الحبر داخل مربع تختاره، وتضغط النتيجة دون حد للحجم.

## نقطة نهاية API {#api-endpoint}

`POST /api/v1/tools/image/signature-for-forms`

يقبل بيانات نموذج multipart تحتوي على ملف صورة وحقل JSON باسم `settings`.

## المعاملات {#parameters}

| المعامل | النوع | مطلوب | القيمة الافتراضية | الوصف |
|-----------|------|----------|---------|-------------|
| width | integer | لا | `140` | عرض مربع التوقيع بالبكسل |
| height | integer | لا | `60` | ارتفاع مربع التوقيع بالبكسل |
| background | string | لا | `"white"` | `white` يُبقي خلفية بيضاء معتمة؛ `transparent` يُبقي الحبر فقط ويفرض إخراج PNG |
| format | string | لا | `"png"` | `png` أو `jpeg`. الخلفية الشفافة تُرجع دائمًا PNG |
| maxSizeKb | number | لا | `10` | أكبر حجم ملف يجوز للأداة إرجاعه بالكيلوبايت (1 KB = 1000 بايت)، حتى 10240 |
| threshold | integer | لا | `180` | نقطة القطع من 1 إلى 254. تُعدّ البكسلات الأغمق من هذه القيمة حبرًا |

### ما تفعله الأداة {#what-the-tool-does}

- تسطّح الشفافية على الأبيض، وتحوّل الصورة إلى تدرج رمادي، وتطبّق عليها عتبة عند `threshold`.
- تحدد مربع الحبر وتقصّ الورق المحيط به.
- تلائم الحبر المقصوص داخل المربع `width` x `height` دون تمديده، فتُحفظ نسبة العرض إلى الارتفاع. يبقى باقي المربع أبيض أو شفافًا.
- تضغط النتيجة دون `maxSizeKb` من غير تصغير المربع.

## مثال على طلب {#example-request}

ملف PNG شفاف في مربع 140 x 60، بأقل من 10 KB:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/signature-for-forms \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@signature-scan.jpg" \
  -F 'settings={"width": 140, "height": 60, "background": "transparent", "maxSizeKb": 10}'
```

## مثال على استجابة {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/signature-scan_signature.png",
  "originalSize": 1840000,
  "processedSize": 6800,
  "width": 140,
  "height": 60,
  "background": "transparent",
  "format": "png",
  "formatChanged": false,
  "maxSizeKb": 10,
  "byteSize": 6800,
  "trimmedTo": { "width": 812, "height": 304 }
}
```

- `trimmedTo` يعرض مربع الحبر قبل ملاءمته داخل المخرجات.
- `formatChanged` تكون `true` عندما يُستبدل طلب JPEG بـ PNG بسبب الخلفية الشفافة.

## ملاحظات {#notes}

- إذا لم يكن أي بكسل داكنًا بما يكفي عند `threshold`، يفشل الطلب مع `NO_SIGNATURE_INK`. ارفع العتبة أو ارفع مسحًا أغمق.
- إذا تعذّر إنزال حجم المربع دون `maxSizeKb` من غير تصغيره، يفشل الطلب مع `TARGET_SIZE_UNREACHABLE`. ارفع `maxSizeKb` أو استخدم مربعًا أصغر.
- طلب `jpeg` مع `background: "transparent"` يُرجع PNG ويضبط `formatChanged` على `true`.
