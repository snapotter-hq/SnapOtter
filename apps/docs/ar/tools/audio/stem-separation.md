---
description: "قسِّم أغنية إلى مسار الغناء والطبول والباس وبقية المسارات باستخدام Demucs، كملفات منفصلة داخل ZIP."
i18n_source_hash: 11a2747236fc
i18n_provenance: machine
i18n_output_hash: 5e1077cb6a09
i18n_hash_version: 2
---

# فصل المسارات {#stem-separation}

قسِّم أغنية إلى مسارات يمكنك إعادة مزجها أو أخذ عينات منها أو الغناء فوقها. يعطيك وضع المسارين الغناء وكل ما عداه (نسخة أكابيلا ونسخة موسيقية). ويعطيك وضع الأربعة مسارات الطبول والباس والمسارات الأخرى والغناء. يعمل الفصل على خادمك باستخدام Demucs، لذلك لا يغادر المسار شبكتك.

## نقطة نهاية API {#api-endpoint}

`POST /api/v1/tools/audio/stem-separation`

يقبل بيانات نموذج متعدد الأجزاء تحتوي على ملف صوتي واحد وسلسلة JSON اختيارية بصيغة `settings`.

## المعاملات {#parameters}

| المعامل | النوع | مطلوب | الافتراضي | الوصف |
|-----------|------|----------|---------|-------------|
| mode | string | لا | `"two-stem"` | `two-stem` يُرجع `vocals` و`accompaniment`. `four-stem` يُرجع `drums` و`bass` و`other` و`vocals`. |
| model | string | لا | `"htdemucs"` | `htdemucs` هو النموذج القياسي. `htdemucs_ft` يشغّل أربعة نماذج مضبوطة بدقة، ويستغرق نحو أربعة أضعاف الوقت، ويفصل بنظافة أعلى قليلًا. |
| outputFormat | string | لا | `"mp3"` | صيغة كل مسار: `mp3` (320 kbps) أو `wav` (16 بت) أو `flac` (16 بت). |

## مثال على الطلب {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/stem-separation \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@song.mp3" \
  -F 'settings={"mode": "four-stem", "outputFormat": "wav"}'
```

## مثال على الاستجابة {#example-response}

هذه أداة غير متزامنة. تُرجع API الرمز `202 Accepted` فورًا:

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

تابع التقدم عبر SSE على `GET /api/v1/jobs/{jobId}/progress`. عند اكتمال المهمة، يرسل بث SSE النتيجة النهائية مع `downloadUrl`. التنزيل عبارة عن ملف ZIP باسم `<file>_stems.zip` يحتوي على ملف واحد لكل مسار، مثل `song_vocals.wav` و`song_drums.wav`. تسرد نتيجة المهمة أسماء المسارات في `resultPayload.stems`.

## ملاحظات {#notes}

- يتطلب تثبيت حزمة الميزات **stem-separation**. يُرجع `409` مع الرمز `FEATURE_NOT_INSTALLED` و`feature` المفقود و`featureName` و`estimatedSize` إذا لم تكن الحزمة متاحة. حجم الحزمة نحو 2-3 GB وتتضمن أوزان النموذجين، لذلك لا يُنزَّل شيء وقت الطلب.
- الفصل بطيء على CPU: توقّع عدة أضعاف مدة الأغنية، ونحو أربعة أضعاف ذلك مع `htdemucs_ft`. تسرّع بطاقة NVIDIA GPU العملية كثيرًا.
- يعمل أي إدخال يستطيع الخادم فك ترميزه. يُحوَّل أولًا إلى ستيريو 44.1 kHz، لذلك يعطي المصدر أحادي القناة قناتين متطابقتين لكل مسار.
- قد يحمل المسار آثارًا خافتة من آلات أخرى. هذه طبيعة عمل النموذج وليست خللًا في الملف.
- يعمل فصل المسارات دائمًا على وكيل AI المحلي ولا يُحال إلى عامل AI بعيد.
