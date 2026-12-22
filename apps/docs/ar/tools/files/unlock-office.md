---
description: "إزالة حماية ورقة العمل والمصنف من ملفات Office، أو فك تشفير ملف بكلمة مرور معروفة."
i18n_source_hash: bcf4e9fd1c0a
i18n_provenance: machine
i18n_output_hash: 1852eb5013c4
i18n_hash_version: 2
---

# فتح قفل ملف Office {#unlock-office}

أزل حماية ورقة العمل والمصنف من ملف Excel، أو فك تشفير ملف .xlsx أو .docx أو .pptx عندما تعرف كلمة المرور.

## نقطة نهاية API {#api-endpoint}

`POST /api/v1/tools/files/unlock-office`

يقبل بيانات نموذج multipart مع ملف Office وحقل JSON `settings`.

## المعاملات {#parameters}

| المعامل | النوع | مطلوب | الافتراضي | الوصف |
|-----------|------|----------|---------|-------------|
| password | string | لا | - | كلمة مرور لفك تشفير ملف مشفر (من 1 إلى 256 حرفًا) |

## مثال على الطلب {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/unlock-office \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@budget.xlsx" \
  -F 'settings={}'
```

## مثال على الاستجابة {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/budget_unlocked.xlsx",
  "originalSize": 18200,
  "processedSize": 18140
}
```

## ملاحظات {#notes}

- حماية ورقة العمل والمصنف ليست تشفيرًا. اترك كلمة المرور فارغة لإزالتها دون كلمة مرور.
- بالنسبة لملف مشفر بكلمة مرور فتح، أدخل كلمة المرور هذه في حقل الإعدادات.
- تُزال عناصر الحماية فقط. تبقى قيم الخلايا والصيغ والأنماط والعلاقات كما هي.
- كلمة المرور الخاطئة تُرجع خطأ 400 ولا تُنتج ملف إخراج.
- ملفات .xls و.doc و.ppt القديمة تستخدم تنسيقًا ثنائيًا مختلفًا وغير مدعومة.
