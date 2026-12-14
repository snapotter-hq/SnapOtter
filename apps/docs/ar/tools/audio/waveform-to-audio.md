---
description: "أعد بناء غلاف صوتي من صورة موجة صوتية."
i18n_source_hash: eaf78e23892e
i18n_provenance: machine
i18n_output_hash: d1c43a041797
i18n_hash_version: 2
---

# تحويل الموجة الصوتية إلى صوت {#waveform-to-audio}

حوّل صورة موجة صوتية إلى صوت. تتبع النتيجة غلاف سعة الصورة، وليس التسجيل الأصلي. تحتفظ صورة الموجة بالعلو عبر الزمن وتفقد طور الأصل ومحتواه الترددي، لذا تكتب هذه الأداة نغمة أو ضجيجاً جديداً يشكّله ذلك الغلاف.

## نقطة نهاية API {#api-endpoint}

`POST /api/v1/tools/audio/waveform-to-audio`

تقبل بيانات نموذج multipart مع ملف صورة وحقل `settings` بصيغة JSON.

## المعاملات {#parameters}

| المعامل | النوع | مطلوب | الافتراضي | الوصف |
|-----------|------|----------|---------|-------------|
| duration | number | لا | `5` | طول المخرجات بالثواني (0.5 إلى 120) |
| carrier | string | لا | `"tone"` | `tone` أو `noise`؛ الإشارة التي يشكّلها الغلاف |
| frequency | number | لا | `220` | تردد النغمة بالهرتز (40 إلى 12000)؛ يُتجاهل مع الضجيج |
| gainDb | number | لا | `0` | الكسب بالديسيبل (-30 إلى 24) |
| channelMode | string | لا | `"mono"` | `mono` يقرأ موجة واحدة؛ `stereo` يقرأ موجتين متراكبتين، العلوية يسار والسفلية يمين |

## مثال على الطلب {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/waveform-to-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@waveform.png" \
  -F 'settings={"duration": 8, "carrier": "tone", "frequency": 180, "gainDb": -3}'
```

## مثال على الاستجابة {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/waveform_waveform.wav",
  "originalSize": 180000,
  "processedSize": 705644
}
```

## ملاحظات {#notes}

- تقدّر الأداة خط أساس الموجة كالصف الأكثر حبراً، وتأخذ سعة واحدة لكل عمود في الصورة، وتوزّع تلك الأعمدة على مدة المخرجات.
- الخلفية البسيطة هي الأفضل؛ يُؤخذ لون الخلفية من زوايا الصورة. الصورة التي لا تحتوي موجة مقروءة تعيد 400 بدلاً من ملف صامت.
- المخرجات دائماً WAV PCM 16 بت بتردد 44.1 kHz. أحادي قناة واحدة؛ الستيريو يتوقع موجتين متراكبتين.
- هذا تحويل الصورة إلى صوت، وليس استعادة. استخدم ملف الصوت الأصلي عندما تحتاج الصوت الأصلي.
