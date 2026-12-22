---
description: "حرّر ملف PDF في المتصفح أو عبر API: غيّر النص، وأضف التعليقات التوضيحية، واملأ النماذج، ووقّع، ونقّح، وأعد ترتيب الصفحات."
i18n_source_hash: 0d4cfb7c3b69
i18n_provenance: machine
i18n_output_hash: 8188869a4907
i18n_hash_version: 2
---

# PDF Editor {#edit-pdf}

محرر PDF متكامل. في تطبيق الويب يُفتح في `/pdf-editor` ويغطي تعديل النص الموجود، وإضافة النصوص والصور، والتعليقات التوضيحية والتعليقات، وملء النماذج وبنائها، والتوقيعات المرئية وتوقيعات الشهادات، والتنقيح، وإدارة الصفحات، والإشارات المرجعية، والبيانات الوصفية، والرؤوس والتذييلات، وأرقام Bates، والعلامات المائية، وخيارات التصدير، ومقارنة ملفَّي PDF. راجع [دليل PDF Editor](/ar/guide/pdf-editor) لمعرفة كل الميزات واختصارات لوحة المفاتيح والحدود.

يُبنى كل حفظ على الخادم من مستند تحرير، لذا لا يأتي ملف PDF الذي تنزّله من المتصفح أبدًا.

## نقطة نهاية API {#api-endpoint}

`POST /api/v1/tools/pdf/edit-pdf`

يقبل بيانات نموذج multipart. هذا مسار مخصص: تُرسَل التعديلات في حقل JSON باسم `ops` بدلًا من الحقل القياسي `settings`.

## المعاملات {#parameters}

| المعامل | النوع | مطلوب | الافتراضي | الوصف |
|-----------|------|----------|---------|-------------|
| ops | سلسلة JSON أو جزء ملف | نعم | - | مستند التحرير (الإصدار 1). أرسله كجزء ملف عندما يتجاوز 1 ميغابايت |
| sessionId | سلسلة | أحد `sessionId` أو `file` | - | جلسة محرر أُنشئت بـ `POST /api/v1/tools/pdf/edit-pdf/session` |
| file | ملف | أحد `sessionId` أو `file` | - | ملف PDF لتعديل لمرة واحدة بلا جلسة. التعديلات التي تحتاج صورًا أو ملفات PDF أو شهادات مضافة تحتاج جلسة |
| password | سلسلة | لا | - | كلمة مرور فتح `file` مشفَّر |
| clientJobId | سلسلة | لا | - | معرّف اختياري لتتبع التقدم عبر SSE |
| fileId | سلسلة | لا | - | معرّف اختياري لملف في مكتبة الملفات لحفظ النتيجة المعدَّلة فيه |
| saveMode | سلسلة | لا | - | `new` أو `overwrite`، يُستخدم مع `fileId` |

مسارات الجلسة والمخطط الكامل لمستند التحرير ومثال عليه موجودة في [مرجع REST API](/ar/api/rest#pdf-editor).

## مثال على الطلب {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/edit-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'ops={"version":1,"pages":[{"id":"p1","kind":"source","source":"base","index":0,"rotate":0}],"objects":[],"document":{},"export":{}}'
```

## مثال على الاستجابة {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract.pdf",
  "originalSize": 245000,
  "processedSize": 251000,
  "warnings": [],
  "replaceSkipped": 0,
  "readOnlyFilled": []
}
```

الحفظ الذي لا يمكنه الانتهاء داخل نافذة الانتظار المتزامنة يعيد `202` مع `jobId` و`progressUrl`. اتصل بـ `/api/v1/jobs/<jobId>/progress` واقرأ الحقول نفسها من نتيجة الإكمال.

## ملاحظات {#notes}

- صيغة الإدخال المقبولة: `.pdf`.
- `warnings` يسرد ما لم يستطع الحفظ تنفيذه بدقة، مثل الرجوع إلى خط بديل أو توقيع رقمي موجود تُبطله التعديلات. لكل عنصر `code` و`objectId` الذي يخصه ورسالة.
- تأتي الحدود (الصفحات والعناصر وحجم مستند التحرير والملفات المضافة والجلسات المفتوحة) من متغيرات `PDF_EDITOR_*` في [الإعدادات](/ar/guide/configuration#processing-limits).
