---
description: "أنشئ نصًا بديلًا من جملة واحدة لصورة باستخدام نموذج BLIP المحلي."
i18n_source_hash: 6f7fa36535d1
i18n_provenance: machine
i18n_output_hash: f47190928767
i18n_hash_version: 2
---

# نص بديل بالذكاء الاصطناعي {#ai-alt-text}

صِف الصورة بجملة واحدة يمكنك لصقها في السمة `alt`. يعمل التعليق على خادمك عبر نموذج Salesforce BLIP المحلي، فلا تغادر الصورة شبكتك.

## نقطة نهاية API {#api-endpoint}

`POST /api/v1/tools/image/alt-text`

يقبل بيانات نموذج multipart مع صورة واحدة وسلسلة `settings` JSON اختيارية.

## المعلمات {#parameters}

| الإعداد | القيم | الافتراضي | الأثر |
|---------|--------|---------|--------|
| `length` | `short`، `medium`، `detailed` | `short` | يحدّ التعليق بنحو 80 أو 140 أو 220 حرفًا. |
| `style` | `neutral`، `descriptive` | `neutral` | المحايد يعطي وصفًا بسيطًا، والوصفي يطلب مشهدًا أوفى. |

## مثال على الطلب {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/alt-text \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"length":"short","style":"neutral"}'
```

## ما تحصل عليه {#what-you-get-back}

النتيجة ملف `.txt` نصي يحمل التعليق. وتتضمن نتيجة المهمة أيضًا الحقول `caption` و`length` و`style` و`truncated`.

## ملاحظات {#notes}

- التعليقات مولّدة بنموذج. راجع النص وحرّره قبل النشر.
- يتطلب حزمة الميزات `blip-image-captioning`. بدونها يعيد المسار `409 FEATURE_NOT_INSTALLED`.
- الطلب الأول يحمّل النموذج وقد يستغرق وقتًا أطول.
- تُوصف الصور المتحركة من إطارها الأول.
