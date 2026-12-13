---
description: "يرفع معدل إطارات الفيديو عبر توليد إطارات بينية جديدة."
i18n_source_hash: 2c574cf3a950
i18n_provenance: machine
i18n_output_hash: 0d7c93d569b2
i18n_hash_version: 2
---

# استيفاء الفيديو {#interpolate-video}

يرفع معدل إطارات الفيديو عبر توليد إطارات بينية بتقدير الحركة. يصبح مقطع 30 إطارًا في الثانية 60 إطارًا حقيقيًا بدل تكرار كل إطار. يستهلك المعالج كثيرًا وهو أبطأ بكثير من [تغيير معدل الإطارات](/ar/tools/video/change-fps).

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/video/interpolate-video`

يقبل بيانات multipart مع ملف فيديو وحقل JSON `settings`.

## Parameters {#parameters}

| المعامل | النوع | مطلوب | الافتراضي | الوصف |
|-----------|------|----------|---------|-------------|
| mode | string | No | `fps` | `fps` يضبط معدلًا مستهدفًا مطلقًا. `multiplier` يضاعف معدل المصدر |
| fps | number | No | `60` | معدل الإطارات المستهدف (1-240)، يُستخدم عندما يكون `mode` هو `fps` |
| multiplier | number | No | `2` | مضاعف معدل المصدر، `2` أو `4`، يُستخدم عندما يكون `mode` هو `multiplier` |
| quality | string | No | `standard` | `standard` أو `high`. `high` يوسّع البحث عن الحركة ويكلف وقت معالج أكبر بكثير |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/interpolate-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"mode": "multiplier", "multiplier": 2}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip_interpolated.mp4",
  "originalSize": 12500000,
  "processedSize": 18400000
}
```

## Notes {#notes}

- يحتفظ الناتج بحاوية المصدر وصوته. تُنسخ مسار الصوت، لذا لا تتغير مدته ولا تزامنه.
- يعاني تقدير الحركة عند الاحتجاب والقطوع الحادة، وقد يلطّخ الحواف. جودة `high` تبحث أوسع لكنها لا تزيل ذلك.
- يحتاج المضاعف إلى معدل إطارات مصدر مقروء. الملف الذي يفتقد المعدل أو يحمل `0/0` يرد بـ 400 ويطلب معدلًا مستهدفًا.
- تعمل هذه الأداة كمهمة طويلة. مقطع 1080p مدته عشر دقائق بهدف 2x قد يستغرق دقائق كثيرة.
