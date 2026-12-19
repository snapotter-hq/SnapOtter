---
description: "إزالة نص، أو أي منطقة ترسمها، من ملف PDF بشكل دائم (تنقيح حقيقي موثّق)."
i18n_source_hash: 786c1fd9f36e
i18n_provenance: machine
i18n_output_hash: 11de52cbe0e2
i18n_hash_version: 2
---

# Redact PDF {#redact-pdf}

أزِل بشكل دائم نصاً محدداً، أو أي منطقة تحدّدها من الصفحة، من ملف PDF باستخدام تنقيح حقيقي موثّق. يُحذف المحتوى المُنقَّح تماماً من الملف، وليس مجرد تغطيته بمربّع أسود.

في التطبيق، انقر على **Draw areas** لفتح الصفحات، ثم اسحب مربعات فوق كل ما يجب إزالته: النص، الصور، المحتوى الممسوح ضوئياً، التوقيعات. اسحب المربع لنقله، أو اسحب زاويته لتغيير حجمه. تُطبَّق المناطق المحددة على ملف واحد في كل مرة.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/pdf/redact-pdf`

يقبل بيانات نموذج multipart تحتوي على ملف PDF وحقل `settings` بصيغة JSON.

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| terms | string[] | واحد من `terms` أو `areas` | `[]` | سلاسل النصوص المراد تنقيحها (حتى 50 عبارة، كل منها بحد أقصى 200 حرف) |
| areas | object[] | واحد من `terms` أو `areas` | `[]` | المناطق المراد تنقيحها، حتى 200. كل منطقة هي `{page, x, y, w, h}`: `page` يبدأ من 0، و`x` و`y` و`w` و`h` كسور من الصفحة كما تُعرض (نقطة الأصل أعلى اليسار، مع تطبيق تدوير الصفحة وصندوق القص) |
| fill | string | No | `"black"` | لون المربع المتبقي: `black` أو `white` |
| caseSensitive | boolean | No | `false` | ما إذا كانت المطابقة حساسة لحالة الأحرف |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/redact-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"terms": ["John Doe", "555-0123"], "caseSensitive": false}'
```

اطمس منطقة بحسب موضعها (هنا، مربع قرب أعلى الصفحة 1):

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/redact-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"areas": [{"page": 0, "x": 0.1, "y": 0.08, "w": 0.35, "h": 0.04}], "fill": "black"}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract.pdf",
  "originalSize": 245000,
  "processedSize": 243000,
  "found": 7,
  "areas": 1
}
```

## Notes {#notes}

- صيغة الإدخال المقبولة: `.pdf`.
- هذه أداة سريعة (متزامنة) تُعيد النتيجة مباشرة.
- يُجري هذا تنقيحاً حقيقياً: يُزال النص المطابق من تدفّق محتوى PDF، وليس مجرد إخفائه بصرياً.
- يشير الحقل `found` في الاستجابة إلى عدد مرات ظهور العبارات التي جرى تنقيحها؛ ويشير `areas` إلى عدد المناطق التي طُبّقت.
- يُزال محتوى النص والصور الموجود تحت المنطقة: يُحذف النص الموجود في المنطقة من الصفحة، وتُفرَّغ وحدات بكسل الصور هناك. يُعاد فتح الناتج وفحصه، ويفشل الطلب إذا ظل أي نص في منطقة ما قابلاً للاستخراج.
- يمكنك تنقيح ما يصل إلى 50 عبارة و200 منطقة في طلب واحد. يحتاج الطلب إلى واحد على الأقل من الاثنين.
