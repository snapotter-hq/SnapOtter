---
description: "تحويل الصوت بين تنسيقات MP3 وWAV وOGG وFLAC وM4A، أو إلى حجم ملف مستهدف."
i18n_source_hash: 181f374ac8f1
i18n_provenance: human
i18n_output_hash: 05ecef936106
i18n_hash_version: 2
---

# تحويل الصوت {#convert-audio}

تحويل ملفات الصوت بين التنسيقات الشائعة بما فيها MP3 وWAV وOGG وFLAC وM4A، مع معدل بت ومعدل أخذ عينات قابلين للضبط، أو الضغط إلى حجم ملف مستهدف ليتناسب مع حد الرفع.

## نقطة نهاية API {#api-endpoint}

`POST /api/v1/tools/audio/convert-audio`

تقبل بيانات نموذج متعدد الأجزاء مع ملف صوتي وحقل JSON `settings`.

## المعاملات {#parameters}

| المعامل | النوع | مطلوب | الافتراضي | الوصف |
|-----------|------|----------|---------|-------------|
| format | string | لا | `"mp3"` | تنسيق الإخراج: `mp3`، `wav`، `ogg`، `flac`، `m4a` |
| mode | string | لا | `"bitrate"` | وضع التحويل: `bitrate` أو `targetSize` |
| bitrateKbps | integer | لا | `192` | معدل البت للإخراج بالكيلوبت في الثانية (32 إلى 320). يُستخدم عندما يكون الوضع `bitrate` |
| targetSizeKb | number | لا | - | حجم الملف المستهدف بالكيلوبايت (1 كيلوبايت = 1000 بايت). مطلوب عندما يكون الوضع `targetSize`. يمكن لصيغتي `mp3` و`m4a` فقط تلبيته |
| sampleRate | integer | لا | معدل المصدر | معدل أخذ العينات للإخراج بوحدة Hz: `8000`، `16000`، `22050`، `32000`، `44100`، `48000`، أو `96000`. 96000 متاح للتنسيقات بخلاف mp3، بينما يصل mp3 إلى 48000 كحد أقصى. أغفله للاحتفاظ بمعدل المصدر |

## مثال طلب {#example-request}

التحويل إلى MP3 بمعدل 192 kbps:

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/convert-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.mp3" \
  -F 'settings={"format": "mp3", "bitrateKbps": 192, "sampleRate": 44100}'
```

الضغط إلى حجم مستهدف 5 ميغابايت:

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/convert-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.wav" \
  -F 'settings={"format": "mp3", "mode": "targetSize", "targetSizeKb": 5000}'
```

## مثال استجابة {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/audio.mp3",
  "originalSize": 4500000,
  "processedSize": 2800000
}
```

## ملاحظات {#notes}

- تشمل تنسيقات الإدخال المدعومة MP3 وWAV وOGG وFLAC وAAC وM4A وWMA وAIFF وOPUS.
- ينطبق معدل البت فقط على التنسيقات ذات الفقد (MP3 وOGG وM4A). التنسيقات عديمة الفقد مثل WAV وFLAC تتجاهل هذا الإعداد.
- يدعم إخراج MP3 معدلات أخذ عينات تصل إلى 48000 Hz. ينطبق خيار 96000 Hz على WAV وOGG وFLAC وM4A فقط.
- يتقيّد معدل البت في MP3 بمعدل أخذ العينات: بحد أقصى 64 kbps عند 8000 Hz و160 kbps عند 16000 أو 22050 Hz. تُرفض الطلبات التي تتجاوز الحد بدلاً من خفضها بصمت.
- يبقي اسم ملف الإخراج الاسم الأصلي مع الامتداد الجديد.
- في وضع `targetSize` يحسب الأداة معدل بت ثابتًا من الحجم المستهدف ومدة الصوت المكتشفة، ليبقى الناتج عند الحجم المستهدف أو دونه. يضيف نتيجة المهمة `targetKb` و`targetMet: true` ومعدل البت المختار `bitrateKbps`.
- يتطلب وضع الهدف خرجًا بصيغة `mp3` أو `m4a`، وهي المشفرات ذات معدل البت الثابت التي يتبع حجمها معدل البت. تُرفض الصيغ `wav` و`flac` و`ogg` بالرمز `AUDIO_TARGET_FORMAT_UNSUPPORTED`.
- لا ينزل وضع الهدف أبدًا عن 32 kbps. الهدف الأصغر من أن يتسع للمقطع عند هذا الحد يُرفض بالرمز `AUDIO_TARGET_UNREACHABLE`، وتذكر الرسالة أصغر حجم يمكن للصوت بلوغه. وإذا تعذرت قراءة المدة يفشل الطلب بالرمز `AUDIO_DURATION_UNKNOWN`.
- في وضع هدف MP3 يُخفض معدل البت المشتق إلى سقف الصيغة عند معدلات أخذ العينات المنخفضة (64 kbps عند 8000 Hz و160 kbps عند 16000 أو 22050 Hz). عندها يصبح الملف أصغر فقط.
