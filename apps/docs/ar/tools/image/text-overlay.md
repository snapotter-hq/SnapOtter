---
description: "إضافة تراكبات نصية منسّقة مع ظلال ساقطة وصناديق خلفية."
i18n_source_hash: b4ee89d77bca
i18n_provenance: human
i18n_output_hash: 2c1964e98ada
i18n_hash_version: 2
---

# تراكب النص {#text-overlay}

أضف نصًا منسّقًا إلى الصور مع ظل ساقط اختياري وصندوق خلفية شبه شفاف. مناسب للعناوين أو التعليقات أو الشروح على الصور.

## نقطة نهاية API {#api-endpoint}

`POST /api/v1/tools/image/text-overlay`

تقبل بيانات نموذج متعدد الأجزاء تحتوي على ملف صورة وحقل `settings` بصيغة JSON.

## المعاملات {#parameters}

| المعامل | النوع | مطلوب | الافتراضي | الوصف |
|-----------|------|----------|---------|-------------|
| text | string | نعم | - | النص المراد تراكبه. لا يوجد حد ثابت للطول؛ حجم حمولة الإعدادات هو الحد. |
| fontSize | number | لا | `48` | حجم الخط بالبكسل (8 إلى 200) |
| color | string | لا | `"#FFFFFF"` | لون النص بصيغة hex (`#RRGGBB`) |
| position | string | لا | `"bottom"` | الموضع: `top` أو `center` أو `bottom`، أو `custom` لوضع النص عند `x` و`y` |
| x | number | لا | `50` | مركز كتلة النص أفقيًا كنسبة مئوية من عرض الصورة (0 إلى 100). يُستخدم فقط عندما يكون `position` هو `custom` |
| y | number | لا | `50` | مركز كتلة النص عموديًا كنسبة مئوية من ارتفاع الصورة (0 إلى 100). يُستخدم فقط عندما يكون `position` هو `custom` |
| wrap | boolean | لا | `true` | لفّ النص الطويل على عدة أسطر |
| maxWidth | number | لا | `90` | أقصى عرض يمكن أن يبلغه السطر الملفوف، كنسبة مئوية من عرض الصورة (10 إلى 100) |
| backgroundBox | boolean | لا | `false` | إظهار مستطيل خلفية شبه شفاف خلف النص |
| backgroundColor | string | لا | `"#000000"` | لون صندوق الخلفية بصيغة hex (`#RRGGBB`) |
| shadow | boolean | لا | `true` | تطبيق ظل ساقط خلف النص |

## مثال طلب {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "Hello World", "fontSize": 64, "color": "#FFFFFF", "position": "bottom", "shadow": true}'
```

موضوع في موضع مخصص، ومُلفّ إلى نصف عرض الصورة:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "A longer caption that wraps", "fontSize": 40, "position": "custom", "x": 30, "y": 20, "maxWidth": 50}'
```

مع صندوق خلفية:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "Caption", "fontSize": 36, "position": "bottom", "backgroundBox": true, "backgroundColor": "#000000"}'
```

## مثال استجابة {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 2470000
}
```

## ملاحظات {#notes}

- مع `top` أو `center` أو `bottom` يُوسَّط النص أفقيًا. يحتفظ `top` و`bottom` بهامش يساوي حجم الخط من الحافة.
- مع `custom` تتمركز الكتلة على `x` و`y` وتبقى داخل الصورة متى اتسعت لها.
- تُوسَّط الأسطر الملفوفة. تنكسر الكلمة الواحدة الأعرض من `maxWidth` بين الأحرف.
- يستخدم الظل الساقط إزاحة 2 بكسل مع تمويه 3 بكسل وعتامة سوداء بنسبة 70%.
- يمتد صندوق الخلفية على كامل عرض الصورة بعتامة 70%، ويغطي كتلة النص مع حشو قدره 0.4 ضعف حجم الخط فوقها وتحتها.
- يُصيَّر النص بخط sans-serif الافتراضي للخادم.
- تحصل مدخلات GIF وWebP المتحركة على النص في كل إطار.
- يُرفض بالرمز 400 النص الذي يتجاوز حجمه المصيَّر 32767 بكسل في أي ضلع. استخدم حجم خط أصغر أو نصًا أقصر.
- تطابق صيغة المخرجات صيغة المدخلات. تُفكّ ترميزات مدخلات HEIC وRAW وPSD وSVG تلقائيًا قبل المعالجة.
