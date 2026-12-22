---
description: "طبع علامة مائية نصية على إطارات الفيديو."
i18n_source_hash: 937bb075b894
i18n_provenance: human
i18n_output_hash: ebf40444fe58
---

# علامة مائية للفيديو {#watermark-video}

طبع علامة مائية نصية على كل إطار من إطارات الفيديو مع موضع وحجم وشفافية ولون قابلة للتهيئة.

## نقطة نهاية API {#api-endpoint}

`POST /api/v1/tools/video/watermark-video`

يقبل بيانات نموذج متعدد الأجزاء تحتوي على ملف فيديو وحقل JSON `settings`.

## المعاملات {#parameters}

| المعامل | النوع | مطلوب | الافتراضي | الوصف |
|-----------|------|----------|---------|-------------|
| text | string | نعم | - | نص العلامة المائية (1-200 حرف) |
| position | string | لا | `"br"` | الموضع على الإطار: `tl` أو `tc` أو `tr` أو `l` أو `c` أو `r` أو `bl` أو `bc` أو `br` |
| fontSize | integer | لا | `36` | حجم الخط بالبكسل (8-120) |
| opacity | number | لا | `0.5` | شفافية العلامة المائية (0.05-1) |
| color | string | لا | `"#ffffff"` | لون سداسي عشري للنص (مثل `"#ffffff"`) |

### قيم الموضع {#position-values}

- **tl** - أعلى اليسار، **tc** - أعلى الوسط، **tr** - أعلى اليمين
- **l** - منتصف اليسار، **c** - الوسط، **r** - منتصف اليمين
- **bl** - أسفل اليسار، **bc** - أسفل الوسط، **br** - أسفل اليمين

## مثال على الطلب {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/watermark-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"text": "PREVIEW", "position": "c", "fontSize": 48, "opacity": 0.3}'
```

## مثال على الاستجابة {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip.mp4",
  "originalSize": 12500000,
  "processedSize": 12400000
}
```

## ملاحظات {#notes}

- تُطبَع العلامة المائية بشكل دائم في إطارات الفيديو ولا يمكن إزالتها بعد المعالجة.
- تستخدم العلامة المائية خطاً بلا زوائد مدمجاً في FFmpeg.
- للعلامات المائية بالصور، استخدم أداة Watermark للصور بدلاً من ذلك.
