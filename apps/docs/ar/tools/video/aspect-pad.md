---
description: "ملاءمة مقطع فيديو بنسبة أبعاد اجتماعية باستخدام أشرطة بلون خالص أو تعبئة مموّهة أو اقتصاص."
i18n_source_hash: 85ecab94a80b
i18n_provenance: machine
i18n_output_hash: b1a1f58c8edc
i18n_hash_version: 2
---

# Aspect Pad {#aspect-pad}

لائم مقطع فيديو ضمن نسبة أبعاد مستهدفة. يمكن للأداة إضافة أشرطة بلون خالص، أو ملء المساحة الإضافية بنسخة مموّهة من الفيديو، أو اقتصاص الإطار إلى الشكل المستهدف.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/video/aspect-pad`

يقبل بيانات نموذج multipart تحتوي على ملف فيديو وحقل `settings` بصيغة JSON.

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| target | string | No | `"9:16"` | نسبة الأبعاد المستهدفة: `16:9` أو `9:16` أو `1:1` أو `4:5` أو `4:3` أو `3:4` أو `custom` |
| ratioW | integer | No | `1` | عرض النسبة المخصّصة (1-100)، يُستخدم عندما تكون `target` بقيمة `custom` |
| ratioH | integer | No | `1` | ارتفاع النسبة المخصّصة (1-100)، يُستخدم عندما تكون `target` بقيمة `custom` |
| fill | string | No | `"pad"` | طريقة الوصول إلى النسبة المستهدفة: `pad` أو `blur` أو `crop` |
| color | string | No | `"#000000"` | لون سداسي عشري للأشرطة عندما تكون `fill` بقيمة `pad` (مثل `"#000000"` للأسود) |
| blur | number | No | `20` | سيغما التمويه الغاوسي للخلفية عندما تكون `fill` بقيمة `blur` (2-50) |

## القوالب وأوضاع التعبئة {#presets-and-fill-modes}

تغطي أربعة قوالب صيغ التواصل الاجتماعي الشائعة. تُبقي المخرجات دقة المصدر، لذا تتوسّع اللوحة (أو تُقتصّ) حول الفيديو بدلاً من إنتاجه بمقاس بكسلي ثابت.

| القالب | الاستخدام المعتاد |
|--------|-------------|
| `9:16` | Reels وTikTok وShorts والقصص |
| `4:5` | منشورات خلاصة Instagram |
| `1:1` | منشورات مربعة |
| `16:9` | YouTube والفيديو الأفقي |

لأي شكل آخر، اضبط `target` على `custom` ومرّر `ratioW` و`ratioH` كأعداد صحيحة من 1 إلى 100. على سبيل المثال، `ratioW: 21` و`ratioH: 9` يعطيان إطاراً عريضاً بنسبة 21:9.

يحدد إعداد `fill` ما يحدث للمساحة بين الفيديو والنسبة المستهدفة:

| الوضع | النتيجة |
|------|--------|
| `pad` | يبقي الإطار بمقاسه الأصلي ويضيف أشرطة بلون خالص بلون `color` حوله. |
| `blur` | يبقي الإطار بمقاسه الأصلي فوق نسخة مموّهة ومكبّرة من الفيديو. يضبط `blur` قوة التمويه، من 2 إلى 50. |
| `crop` | يكبّر الفيديو لتغطية الشكل المستهدف ويقتص الفائض. اللوحة هي أكبر نسبة مستهدفة تتسع داخل المصدر، لذا لا يكبّر الاقتصاص الفيديو أبداً. |

على سبيل المثال، لاقتصاص مقطع أفقي لمنشور في خلاصة Instagram:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/aspect-pad \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"target": "4:5", "fill": "crop"}'
```

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/aspect-pad \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"target": "1:1", "color": "#ffffff"}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip.mp4",
  "originalSize": 12500000,
  "processedSize": 13200000
}
```

## Notes {#notes}

- إذا كان المصدر يطابق بالفعل النسبة المستهدفة، فلا توجد أشرطة لإضافتها وتحتفظ المخرجات بأبعاد المصدر.
- استخدم `9:16` لصيغ وسائل التواصل الاجتماعي العمودية/الطولية (TikTok وReels وShorts) و`4:5` لمنشورات خلاصة Instagram، التي تعرض مساحة رأسية أكبر من 1:1 دون ارتفاع Reel كامل.
- يُنسخ المسار الصوتي دون إعادة ترميز، وتحتفظ المخرجات بحاوية الإدخال.
- للحشو المموّه بدلاً من اللون الخالص، اضبط `fill` على `blur`.
