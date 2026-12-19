---
description: "تقليص حجم ملف الفيديو مع التحكم في الجودة أو إلى حجم ملف مستهدف."
i18n_source_hash: 6716a522c29c
i18n_provenance: human
i18n_output_hash: d694b74c1e86
i18n_hash_version: 2
---

# Compress Video {#compress-video}

تقليص حجم ملف الفيديو باستخدام قوة ضغط قابلة للضبط وتخفيض اختياري للدقة، أو الضغط إلى حجم ملف مستهدف ليتناسب مع حد الرفع.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/video/compress-video`

يقبل بيانات نموذج متعدد الأجزاء تحتوي على ملف فيديو وحقل JSON `settings`. هذه نقطة نهاية غير متزامنة - تُرجع `202 Accepted` فوراً ويُبَثّ التقدم عبر SSE على `GET /api/v1/jobs/{jobId}/progress`.

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| mode | string | No | `"quality"` | وضع الضغط: `quality` أو `targetSize` |
| quality | string | No | `"balanced"` | قوة الضغط: `light` أو `balanced` أو `strong`. تُستخدم عندما يكون الوضع `quality` |
| resolution | string | No | `"original"` | دقة الإخراج: `original` أو `1080p` أو `720p` أو `480p` |
| targetSizeKb | number | No | - | حجم الملف المستهدف بالكيلوبايت (1 كيلوبايت = 1000 بايت). مطلوب عندما يكون الوضع `targetSize` |

## Example Request {#example-request}

الضغط بمستوى جودة ودقة:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/compress-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"quality": "strong", "resolution": "720p"}'
```

الضغط إلى حجم مستهدف 10 ميغابايت:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/compress-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"mode": "targetSize", "targetSizeKb": 10000}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

## Notes {#notes}

- يحافظ الإعداد المسبق `light` على جودة قريبة من الأصل. يقلل الإعداد المسبق `strong` حجم الملف بقوة على حساب دقة الصورة.
- تخفيض الدقة (مثلاً من 4K إلى 720p) يتضاعف مع الضغط لتقليل الحجم بشكل كبير.
- تحديثات التقدم متاحة عبر SSE على `GET /api/v1/jobs/{jobId}/progress` حتى تكتمل المهمة.
- في وضع `targetSize` تشتق الأداة معدل بت للفيديو من الحجم المستهدف ومدة الفيديو المكتشفة، وتطرح حصة المسار الصوتي، وترمز إلى MP4 بترميز H.264. تقيس الناتج وتعيد المحاولة مرة واحدة بمعدل بت أقل إذا كان الملف لا يزال أكبر من الهدف؛ حينها تضيف نتيجة المهمة `targetKb` و`targetMet: true`.
- يكتب وضع الهدف دائمًا MP4 بترميز H.264. يُتجاهل `quality` ويبقى `resolution` ساريًا.
- يوفر واجهة الويب إعدادات مسبقة لـ Discord (10 ميغابايت) وWhatsApp (16 ميغابايت) والبريد الإلكتروني (25 ميغابايت)، ترسل `targetSizeKb` بقيم 10000 و16000 و25000.
- الهدف الأصغر من أن يمول صورة قابلة للمشاهدة يُرفض بالرمز `TARGET_SIZE_EXCEEDED` بدلاً من إرجاع عرض شرائح. والفيديو الذي يتعذر اكتشاف مدته يفشل بالرمز `MEDIA_UNDECODABLE`.
