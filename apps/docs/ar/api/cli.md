---
description: "عميل سطر أوامر لخادم SnapOtter مستضاف ذاتيًا. التثبيت والإعداد والأوامر ووضع JSON ورموز الخروج."
i18n_source_hash: 1fd73e07cab0
i18n_provenance: machine
i18n_output_hash: 5eca3a6bf2c8
i18n_hash_version: 2
---

# SnapOtter CLI {#snapotter-cli}

عميل سطر أوامر لخادم SnapOtter مستضاف ذاتيًا. يرفع ملفًا إلى أداة، ويتابع المهمة (متزامنة `200` أو في قائمة الانتظار `202`)، ويحفظ النتيجة، فلا تحتاج السكربتات ومهام CI إلى تجميع طلبات multipart باستخدام curl.

الـ CLI عميل خفيف فوق الـ API العامة، ولا يتضمن محركات الصور أو الوسائط أو المستندات.

## التثبيت {#install}

الحزمة غير منشورة على npm. شغّلها من نسخة مستنسخة من المستودع، أو اربطها بعد البناء.

```bash
pnpm install

# Run from the checkout without building
pnpm cli --help

# Or build and link the binary
pnpm --filter @snapotter/cli build
cd packages/cli
pnpm link --global
snapotter --help
```

يتطلب Node 22.22 أو أحدث.

## الإعداد {#configure}

أنشئ مفتاح API في SnapOtter من Settings > API Keys. ويعمل أيضًا رمز جلسة مأخوذ من `POST /api/auth/login`.

```bash
snapotter config set --url http://localhost:1349 --api-key si_...
snapotter config show
```

يُكتب الملف إلى `~/.config/snapotter/config.json` بصلاحيات `0600`. وعلى Windows يتبع `XDG_CONFIG_HOME` أو `%USERPROFILE%\.config`. يمكنك تغيير الموقع باستخدام `--config` أو `SNAPOTTER_CONFIG`.

للخيارات أولوية على متغيرات البيئة، ولمتغيرات البيئة أولوية على الملف:

| الإعداد | الخيار | متغير البيئة |
|---|---|---|
| عنوان URL للخادم | `--url` | `SNAPOTTER_URL` |
| مفتاح API | `--api-key` | `SNAPOTTER_API_KEY` |

يمكن لتشغيلات CI الاستغناء عن ملف الإعداد تمامًا:

```bash
SNAPOTTER_URL=https://snapotter.example.com \
SNAPOTTER_API_KEY=si_... \
  snapotter resize photo.jpg -s '{"width":800}'
```

## الاستخدام {#use}

```bash
snapotter resize photo.jpg -s '{"width":800}'
snapotter run compress photo.jpg -s '{"quality":80}' -o small.jpg
snapotter run compress photo.jpg -s @settings.json
snapotter tools --section image
```

يمكن أن يكون معرّف الأداة هو الأمر نفسه، لذا فإن `snapotter resize photo.jpg` مطابق لـ `snapotter run resize photo.jpg`.

الإعدادات كائن JSON واحد، إما مضمّن أو على شكل `@file`. يعرض `snapotter tools` المعرّفات التي يعرفها هذا الإصدار. إذا كان الـ CLI أقدم من الخادم، فمرّر مسارًا خامًا باستخدام `--path image/new-tool`.

بدون `-o`، تُحفظ النتيجة في المجلد الحالي باسم الملف الذي اختاره الخادم. لا يُستبدل ملف موجود إلا إذا مُرِّر `--force`.

يُرسل التقدم إلى stderr. عند النجاح، لا يحتوي stdout إلا على المسار المطلق للملف المحفوظ، لذلك يعمل `out=$(snapotter resize photo.jpg -s '{"width":100}')`.

### خطوط المعالجة {#pipelines}

تقبل نقطة نهاية خطوط المعالجة في الـ API نفس الرفع، لذا يمكن لـ `run` تشغيلها:

```bash
snapotter run --pipeline @pipeline.json photo.jpg
```

```json
{ "steps": [ { "toolId": "resize", "settings": { "width": 1200 } } ] }
```

### المهام في قائمة الانتظار {#queued-jobs}

الأدوات الطويلة، وأي أداة تنتهي نافذتها المتزامنة، تُجيب بـ `202`. يستعلم الـ CLI من `GET /api/v1/jobs/:jobId` حتى تنتهي المهمة. استخدم `--timeout` لتحديد مدة الانتظار (الافتراضي 300 ثانية)، واستخدم `--request-timeout` لكل طلب HTTP (الافتراضي 120 ثانية).

عند انتهاء مهلة الانتظار، قد تظل المهمة قيد التشغيل. يتضمن الخطأ معرّف المهمة:

```bash
snapotter job 6f1c8a52-... --wait -o result.png
snapotter job 6f1c8a52-... --json
```

### وضع JSON {#json-mode}

يطبع `--json` كائنًا واحدًا على stdout ويُخفي التقدم. وتُعاد الأخطاء أيضًا بصيغة JSON مع رمز الخروج بداخلها.

```bash
snapotter run resize photo.jpg --json | jq -r .output
```

شكل النجاح:

```json
{
  "jobId": "6f1c8a52-...",
  "status": "completed",
  "output": "/abs/path/photo.png",
  "bytes": 48120,
  "downloadUrl": "/api/v1/download/6f1c8a52-.../photo.png",
  "warnings": null,
  "result": { "originalSize": 91234, "processedSize": 48120 }
}
```

شكل الخطأ:

```json
{ "error": { "message": "Authentication required", "exitCode": 4, "status": 401 } }
```

## رموز الخروج {#exit-codes}

| الرمز | المعنى |
|---|---|
| 0 | نجاح |
| 1 | خطأ غير متوقع |
| 2 | خطأ في الاستخدام (خيار غير صالح، ملف مفقود، أداة غير معروفة) |
| 3 | خطأ في الإعداد (لا يوجد عنوان URL أو مفتاح API) |
| 4 | فشل المصادقة |
| 5 | خطأ في الخادم أو الشبكة |
| 6 | فشلت المهمة أو أُلغيت |
| 7 | انتهت المهلة أثناء متابعة المهمة |

## القيود {#limits}

- ملف واحد لكل استدعاء ما لم تقبل الأداة أكثر؛ مرّر كل الملفات بعد معرّف الأداة وسيرسلها الـ CLI كأجزاء `file` منفصلة.
- عمليات الدُفعات (`/batch`) ومكتبة الملفات غير مدعومة بعد.
- يُقرأ الملف كاملًا في الذاكرة قبل الرفع، لذا يُفضَّل حاليًا إرسال مقاطع الفيديو الكبيرة جدًا باستخدام `curl`.
