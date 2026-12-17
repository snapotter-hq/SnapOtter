---
description: "إضافة مربعات نص ومستطيلات وخطوط في أي مكان من ملف PDF."
i18n_source_hash: 0bce56abc159
i18n_provenance: machine
i18n_output_hash: 9a5e4d4755c6
i18n_hash_version: 2
---

# Annotate PDF {#annotate-pdf}

أضف نصاً ومستطيلات وخطوطاً جديدة إلى صفحات ملف PDF. في التطبيق، انقر على **إضافة نص وأشكال**، واختر أداة، ثم اسحب على الصفحة. حدّد عنصراً لتغيير نصه أو خطه أو حجمه أو لونه أو تعبئته أو سماكة خطه.

تضيف هذه الأداة محتوى جديداً فقط. تحرير النص الموجود أصلاً في ملف PDF غير مدعوم. لإزالة نص موجود، استخدم [Redact PDF](/ar/tools/pdf/redact-pdf).

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/pdf/annotate-pdf`

يقبل بيانات نموذج multipart تحتوي على ملف PDF وحقل `settings` بصيغة JSON.

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| items | object[] | Yes | - | من 1 إلى 200 عنصر للرسم. لكل عنصر `kind` قيمته `text` أو `rect` أو `line`، إضافة إلى حقول الموضع أدناه |

يحمل كل عنصر موضعاً، يستخدم كسور الصفحة نفسها المستخدمة في [Sign PDF](/ar/tools/pdf/sign-pdf):

| Field | Type | Description |
|-------|------|-------------|
| page | integer | فهرس صفحة PDF يبدأ من الصفر |
| x, y | number | الزاوية العلوية اليسرى بوصفها كسوراً من الصفحة كما تُعرض (مع تطبيق تدوير الصفحة وصندوق الاقتصاص) |
| w, h | number | العرض والارتفاع بوصفهما كسوراً من الصفحة |

عناصر النص (`kind: "text"`):

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| text | string | - | حتى 2000 حرف. الأحرف اللاتينية والأرقام وعلامات الترقيم الشائعة فقط |
| fontSize | number | `12` | الحجم بالنقاط، من 4 إلى 144. النص الذي يتجاوز صندوقه يُصغَّر حتى يتسع |
| font | string | `"helv"` | `helv` (بدون زخارف)، أو `tiro` (بزخارف)، أو `cour` (عرض ثابت) |
| bold | boolean | `false` | استخدام الخط العريض |
| color | string | `"#000000"` | لون سداسي عشري |

عناصر المستطيل (`kind: "rect"`): ‏`color` (الإطار، الافتراضي `#000000`)، و`fill` (لون سداسي عشري أو `null`، الافتراضي `null`)، و`strokeWidth` (بالنقاط، من 0 إلى 24، الافتراضي `2`).

عناصر الخط (`kind: "line"`): ‏`color`، و`strokeWidth` (بالنقاط، من 0.25 إلى 24، الافتراضي `2`)، و`flip`. يمتد الخط من الزاوية العلوية اليسرى لصندوقه إلى الزاوية السفلية اليمنى؛ ويجعله `flip: true` يمتد من أسفل اليسار إلى أعلى اليمين.

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/annotate-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"items": [
    {"kind": "text", "page": 0, "x": 0.1, "y": 0.05, "w": 0.4, "h": 0.05, "text": "Approved", "fontSize": 14, "color": "#0a7f2e"},
    {"kind": "rect", "page": 0, "x": 0.08, "y": 0.04, "w": 0.44, "h": 0.07, "color": "#0a7f2e"},
    {"kind": "line", "page": 0, "x": 0.1, "y": 0.9, "w": 0.3, "h": 0, "strokeWidth": 1}
  ]}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract_annotated.pdf",
  "originalSize": 245000,
  "processedSize": 247000,
  "placed": 3
}
```

## Notes {#notes}

- صيغة الإدخال المقبولة: `.pdf`.
- هذه أداة سريعة (متزامنة) تُعيد النتيجة مباشرة.
- تُكتب العناصر ضمن محتوى الصفحة، لذا لا يمكن تحريرها لاحقاً في عارض PDF.
- يستخدم النص خطوط PDF القياسية، فلا يعتمد شيء على الخطوط المثبّتة على الخادم. تُرفض الأحرف الواقعة خارج النطاق اللاتيني بالخطأ 400.
- تُعالَج الصفحات المُدارة والصفحات ذات صندوق الاقتصاص المُزاح: المواضع كسور من الصفحة كما يعرضها العارض.
