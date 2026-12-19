---
description: "استخراج الصور التي يضمّنها PDF بدقتها الأصلية."
i18n_source_hash: 693018f3567b
i18n_provenance: machine
i18n_output_hash: c940d021c689
i18n_hash_version: 2
---

# استخراج الصور من PDF {#extract-pdf-images}

استخرج كائنات الصور المخزّنة داخل PDF كملفات صور منفصلة، بالدقة التي ضمّنها الناشر. هذا مختلف عن [PDF إلى صورة](/ar/tools/pdf/pdf-to-image): ذاك يحرّك الصفحات كاملة إلى صورة نقطية بالدقة التي تختارها، أما هذا فيعيد الصور الأصلية ويترك تخطيط الصفحة.

## نقطة نهاية API {#api-endpoint}

`POST /api/v1/tools/pdf/extract-pdf-images`

يقبل بيانات نموذج multipart مع ملف PDF وحقل JSON `settings` اختياري.

## المعلمات {#parameters}

| المعلمة | النوع | مطلوبة | الافتراضي | الوصف |
|-----------|------|----------|---------|-------------|
| pages | string | لا | `"all"` | الصفحات المراد قراءتها: `all` أو قائمة مثل `1-3, 5, 8-10` |
| minSize | integer | لا | `0` | يتخطى الصور الأضيق أو الأقصر من هذا العدد من البكسلات (0-16383). 0 يحتفظ بكل الأحجام |
| format | string | لا | `"original"` | `original` يحتفظ بالبايتات المخزّنة في PDF. `png` أو `jpg` يعيد ترميز كل صورة |

## مثال على الطلب {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/extract-pdf-images \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@report.pdf" \
  -F 'settings={"minSize": 64}'
```

## مثال على الاستجابة {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/report_images.zip",
  "originalSize": 2400000,
  "processedSize": 810000,
  "count": 3,
  "pages": 4,
  "format": "original",
  "images": [
    { "page": 1, "name": "page-1-img-1.jpg", "width": 1600, "height": 1200, "size": 420000, "ext": "jpg" }
  ],
  "skippedSmall": 2,
  "skippedLarge": 0,
  "duplicates": 1
}
```

## ملاحظات {#notes}

- الصورة الواحدة غالبًا ما تكون عدة كائنات صور في الملف، لأن القناع الناعم (الشفافية) كائن ثانٍ. تُدمج الأقنعة في قناة ألفا للصورة، فتخرج كل صورة مرئية مرة واحدة.
- الصورة الموضوعة على أكثر من صفحة تُستخرج مرة واحدة. `duplicates` يعد التكرارات التي تم تخطيها.
- `original` يحتفظ ببايتات الناشر عندما تكون صالحة بذاتها. تدفقات CMYK والألوان المفهرسة والأقنعة الناعمة وصيغ التدفق التي لا يفتحها العارض تُفكّ ويُكتب الناتج PNG.
- يكون الناتج ملف ZIP عندما تُستخرج أكثر من صورة. الصورة الواحدة تعود كملف الصورة نفسه.
- كل صورة محدودة بـ100 ميغابكسل، والتنفيذ يتوقف عند 1000 صورة أو 512 ميغابايت من بيانات الصور.
- تحتاج هذه الأداة إلى PyMuPDF في صورة الخادم. وهي مضمنة في الصورة الرسمية، وتجيب API بـ`503 ENGINE_UNAVAILABLE` عندما يتركها بناء مخصص خارجًا.
