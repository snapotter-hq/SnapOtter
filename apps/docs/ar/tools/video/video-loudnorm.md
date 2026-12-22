---
description: "تسوية مستوى صوت الفيديو إلى هدف -16 LUFS للبث التدفقي والبودكاست."
i18n_source_hash: 29e0d52b3f79
i18n_provenance: human
i18n_output_hash: 67966f99b908
---

# تسوية صوت الفيديو {#normalize-audio}

سوِّ مستوى صوت الفيديو إلى -16 LUFS، وهو هدف للبث التدفقي والبودكاست، باستخدام قياس الجهارة EBU R128.

## نقطة نهاية API {#api-endpoint}

`POST /api/v1/tools/video/video-loudnorm`

يقبل بيانات نموذج متعدد الأجزاء تحتوي على ملف فيديو. لا توجد إعدادات قابلة للتهيئة لهذه الأداة.

## المعاملات {#parameters}

لا توجد معلمات لهذه الأداة. تطبق تسوية جهارة EBU R128 عند -16 LUFS على مسار الصوت.

## مثال على الطلب {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/video-loudnorm \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4"
```

## مثال على الاستجابة {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip.mp4",
  "originalSize": 12500000,
  "processedSize": 12500000
}
```

## ملاحظات {#notes}

- تستخدم مرشح `loudnorm` في FFmpeg مستهدفةً جهارة متكاملة قدرها -16 LUFS مع ذروة حقيقية -1.5 dBTP ونطاق جهارة 11 LU. EBU R128 هو قياس الجهارة، و-16 LUFS هدف للبث التدفقي والبودكاست.
- يُحفَظ معدل عينات الصوت المصدر في الإخراج.
- إذا لم يكن للفيديو مسار صوتي، يُرجع الطلب خطأ 400.
