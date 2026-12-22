---
description: "تحويل مستند Word إلى Markdown مع الاحتفاظ بالصور في مجلد media."
i18n_source_hash: 5914acfdd8cd
i18n_provenance: human
i18n_output_hash: f0fbd6e354b4
i18n_hash_version: 2
---

# Word إلى Markdown {#word-to-markdown}

حوّل مستند Word ‏(DOCX) إلى Markdown يمكنك حفظه في ويكي أو موقع توثيق أو مستودع Git.

## نقطة نهاية API {#api-endpoint}

`POST /api/v1/tools/files/docx-to-markdown`

يقبل بيانات نموذج multipart مع ملف `.docx`.

## المعاملات {#parameters}

لا يملك هذا الأداة أي معاملات قابلة للضبط. ارفع مستند Word واحصل على Markdown.

## مثال على الطلب {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/docx-to-markdown \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@report.docx"
```

## مثال على الاستجابة {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/report.zip",
  "originalSize": 240000,
  "processedSize": 118000
}
```

## ما تحصل عليه {#what-you-get-back}

المستند الذي لا يحتوي على صور يعود في ملف `.md` واحد. أما المستند الذي يحتوي على صور فيعود في ملف `.zip` يضم `<name>.md` ومجلد `media/`. روابط الصور في Markdown نسبية، لذا أبقِ المجلد بجوار الملف.

تتحول العناوين والقوائم والخط العريض والمائل والروابط وكتل الشيفرة والجداول إلى Markdown. يجري التحويل على الخادم عبر Pandoc.

## ملاحظات {#notes}

- صيغة الإدخال المقبولة: `.docx`.
- يُرفض ملف DOCX التالف أو غير المقروء بالرمز `400` والرمز `DOCUMENT_UNREADABLE` بدل إرجاع ملف فارغ.
- للاتجاه المعاكس، يقرأ [Markdown إلى Word](./markdown-to-docx) ملفات `.md`.
- [PDF إلى Markdown](../pdf/pdf-to-markdown) يفعل الشيء نفسه مع ملفات PDF.
