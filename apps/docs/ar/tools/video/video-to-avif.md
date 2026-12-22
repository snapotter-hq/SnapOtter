---
description: "تحويل مقطع فيديو إلى صورة AVIF متحركة."
i18n_source_hash: 824c23e5d184
i18n_provenance: machine
i18n_output_hash: ad6ec1be843e
i18n_hash_version: 2
---

# فيديو إلى AVIF {#video-to-avif}

تحويل مقطع فيديو إلى صورة AVIF متحركة مع معدل إطارات وعرض وجودة ونطاق مقطع قابلة للتهيئة.

## نقطة نهاية API {#api-endpoint}

`POST /api/v1/tools/video/video-to-avif`

يقبل بيانات نموذج متعدد الأجزاء تحتوي على ملف فيديو وحقل JSON `settings`.

## المعاملات {#parameters}

| المعامل | النوع | مطلوب | الافتراضي | الوصف |
|-----------|------|----------|---------|-------------|
| fps | integer | لا | `12` | معدل إطارات الإخراج (1-30) |
| width | integer | لا | `480` | عرض الإخراج بالبكسل (64-1280). يتغير الارتفاع بشكل متناسب |
| startS | number | لا | `0` | نقطة بداية المقطع بالثواني |
| durationS | number | لا | `5` | طول المقطع بالثواني (حتى 60) |
| quality | integer | لا | `50` | جودة AVIF (1-100) |
| loop | boolean | لا | `true` | تكرار الرسوم المتحركة |

## مثال على الطلب {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/video-to-avif \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"fps": 15, "width": 640, "durationS": 4}'
```

## مثال على الاستجابة {#example-response}

ترميز AV1 أبطأ من GIF أو WebP، لذلك تستجيب هذه الأداة عادةً بالرمز `202` مع مهمة يمكن متابعتها عبر SSE على `/api/v1/jobs/{jobId}/progress`. قد ينتهي المقطع القصير داخل نافذة الانتظار المتزامن ويعيد النتيجة مباشرة:

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip.avif",
  "originalSize": 12500000,
  "processedSize": 900000
}
```

## ملاحظات {#notes}

- صيغة AVIF المتحركة خالية من رسوم الترخيص، وعادةً ما تكون أصغر من WebP أو GIF المتحرك بنفس الجودة المرئية.
- تشغّل المتصفحات الحالية صور AVIF المتحركة. بعض عارضات الصور على سطح المكتب تعرض الإطار الأول فقط.
- يتم حذف المسار الصوتي.
