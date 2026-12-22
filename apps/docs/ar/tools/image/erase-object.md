---
description: "إزالة الكائنات غير المرغوبة من الصور بالطلاء التصحيحي بالذكاء الاصطناعي (LaMa)، بتوجيه من قناع للمنطقة المراد محوها."
i18n_source_hash: b286a8a48659
i18n_provenance: human
i18n_output_hash: d5036a04a0b2
i18n_hash_version: 2
---

# ممحاة الكائنات {#object-eraser}

أزِل الكائنات غير المرغوبة من الصور بالطلاء التصحيحي بالذكاء الاصطناعي (نموذج LaMa). يقبل صورة وقناعًا يشير إلى المنطقة المراد محوها.

## نقطة نهاية API {#api-endpoint}

`POST /api/v1/tools/image/erase-object`

**المعالجة:** غير متزامنة (تُعيد 202، استعلِم من `/api/v1/jobs/{jobId}/progress` عن الحالة عبر SSE)

**حزمة النموذج:** `object-eraser-colorize` (1-2 غيغابايت)

## المعاملات {#parameters}

| المعامل | النوع | مطلوب | الافتراضي | الوصف |
|-----------|------|----------|---------|-------------|
| file | file | نعم | - | ملف الصورة المصدر (multipart) |
| mask | file | نعم | - | صورة القناع (الأبيض = المنطقة المراد محوها، الأسود = الاحتفاظ). يجب رفعها باسم الحقل `mask` |
| format | string | لا | `"auto"` | صيغة الإخراج: `auto`، `png`، `jpg`، `jpeg`، `webp`، `tiff`، `gif`، `avif`، `heic`، `heif`، `jxl` |
| quality | integer | لا | `95` | جودة الإخراج (1-100) |
| qualityMode | string | لا | `"fast"` | يستخدم `fast` نموذج LaMa. يستخدم `hq` الطلاء التصحيحي بـ Stable Diffusion 1.5 ويتطلب حزمة `inpaint-hq` (5-7 غيغابايت) |

## مثال على الطلب {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/erase-object \
  -F "file=@photo.jpg" \
  -F "mask=@mask.png" \
  -F "format=png" \
  -F "quality=95"
```

## الاستجابة {#response}

### الاستجابة الأولية (202 Accepted) {#initial-response-202-accepted}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

### التقدّم (SSE على `/api/v1/jobs/{jobId}/progress`) {#progress-sse-at-api-v1-jobs-jobid-progress}

```
event: progress
data: {"phase":"processing","stage":"Inpainting...","percent":70}
```

### النتيجة النهائية (عبر SSE) {#final-result-via-sse}

```json
{
  "phase": "complete",
  "percent": 100,
  "result": {
    "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "downloadUrl": "/api/v1/download/{jobId}/photo_erased.png",
    "previewUrl": "/api/v1/download/{jobId}/preview.webp",
    "originalSize": 245000,
    "processedSize": 230000
  }
}
```

## ملاحظات {#notes}

- يتطلب تثبيت حزمة النموذج `object-eraser-colorize` (1-2 غيغابايت).
- يجب أن يكون القناع بالأبعاد نفسها للصورة المصدر. البكسلات البيضاء تشير إلى المناطق المراد محوها؛ يملؤها الذكاء الاصطناعي بمحتوى معقول.
- يستخدم LaMa (Large Mask Inpainting) افتراضيًا.
- يملأ `qualityMode=hq` المنطقة المقنَّعة أولًا من محيطها، ثم يحسّنها بالطلاء التصحيحي بـ Stable Diffusion 1.5. من دون حزمة `inpaint-hq` يرد بـ `409` مع `code: "FEATURE_NOT_INSTALLED"`. وعلى مضيف بمعالج فقط لا يتّسع حدّ ذاكرته للنموذج، يرد بـ `422` قبل التشغيل. إعدادات النموذج هي متغيرات [`SD15_INPAINT_*`](/ar/guide/configuration#env-sd15-inpaint-dir).
- لصيغ الإخراج غير القابلة للمعاينة في المتصفح، تُولَّد معاينة WebP إلى جانب الإخراج الرئيسي.
- يدعم صيغ الإدخال HEIC/HEIF وRAW وTGA وPSD وEXR وHDR عبر فكّ الشفرة التلقائي.
