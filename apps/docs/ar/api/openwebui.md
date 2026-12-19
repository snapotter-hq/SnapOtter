---
description: "اربط OpenWebUI أو أي خادم أدوات OpenAPI آخر بـ SnapOtter واعرف نقاط النهاية التي تعمل من عميل الدردشة."
i18n_source_hash: 95143044fc8d
i18n_provenance: machine
i18n_output_hash: 80e6b9f4782e
i18n_hash_version: 2
---

# OpenWebUI وخوادم أدوات OpenAPI {#openwebui-and-openapi-tool-servers}

ينشر SnapOtter مستند OpenAPI 3.1 الكامل على عنوانين عامين:

| التنسيق | URL |
|--------|-----|
| JSON | `/api/v1/openapi.json` |
| YAML | `/api/v1/openapi.yaml` |

يصف كلاهما واجهة API نفسها. يجلب OpenWebUI ومعظم خوادم أدوات OpenAPI صيغة JSON.

## ربط OpenWebUI {#connect-openwebui}

1. في SnapOtter، افتح الإعدادات وأنشئ مفتاح API ضمن مفاتيح API. يبدأ المفتاح بـ `si_` ويُعرض مرة واحدة فقط.
2. في OpenWebUI، افتح الإعدادات > التكاملات (قسم المسؤول) ثم الأدوات. اضغط على علامة الجمع بجانب Connectors (أو External Tool Servers) وأضف موصل OpenAPI.
3. عيّن عنوان URL الأساسي إلى `http://<snapotter-host>:1349`. في قسم متقدم، عيّن عنوان URL أو مسار openapi.json إلى /api/v1/openapi.json.
4. اضبط المصادقة على Bearer والصق المفتاح `si_...`.
5. احفظ، تحقق من الاتصال، فعّل الأدوات وابدأ محادثة.

إذا كان SnapOtter يعمل تحت `BASE_PATH` مثل `/snapotter`، فضع البادئة في عنوان URL الأساسي (`http://host/snapotter`) واترك مسار openapi.json على /api/v1/openapi.json. يتبع إدخال `servers` في المواصفة `BASE_PATH`، لذا تبقى طلبات خادم الأدوات تحت البادئة.

عندما يعمل OpenWebUI وSnapOtter في حاويتين منفصلتين، يشير `localhost` إلى حاوية OpenWebUI. استخدم اسم مضيف تحله الحاويتان، مثل اسم خدمة Compose (`http://snapotter:1349`) أو عنوان شبكتك المحلية. إذا كانت واجهة API متاحة من متصفح المضيف وليست من OpenWebUI، فهذا هو السبب عادة.

## ما يعمل من عميل الدردشة {#what-works-from-a-chat-client}

تعمل المسارات للقراءة فقط والمسارات ذات إدخال JSON عبر OpenAPI، وكذلك نقاط نهاية الإدارة والبيانات الوصفية التي يُسمح لمفتاح API باستدعائها. من الأمثلة `GET /api/v1/config/auth`، `GET /api/v1/features`، `GET /api/v1/tools/popular` و`GET /api/v1/meme-templates/list`. يحدد مستخدم المفتاح ودوره أيها ينجح.

## ما لا يعمل عبر OpenAPI الخام {#what-does-not-work-over-raw-openapi}

تتلقى كل مسارات الأدوات تقريبًا `multipart/form-data` مع جزء `file` ثنائي. ينشئ مشغلو أدوات OpenAPI العامون وسيطات JSON من رد النموذج ولا يمكنهم إنشاء رفع ملف ثنائي، لذا لا يجد طلب مثل "resize this image" ما يرسله. تواجه خطوات الدفعات وخطوط الأنابيب التي تحتاج ملفًا الحد نفسه، وتعيد الأدوات الطويلة `202 Accepted` مع مهمة تنتهي لاحقًا. راجع [Progress Tracking](/ar/api/rest#progress-tracking) لعقد غير المتزامن.

رفع ملف إلى المكتبة أولًا لا يزيل الحد بذاته. يختار حقل النموذج `fileId` عنصرًا موجودًا في المكتبة لاستدعاء أداة، لكن مسار الأداة لا يزال يتطلب طلب multipart مع جزء ملف.

لمهام الملفات، استخدم أحد هذه المسارات بدلًا من ذلك:

- **خادم MCP خاص بك.** يقبل المسارات المحلية أو `fileId` من المكتبة أو عناوين URL، ويتولى الرفع والانتظار غير المتزامن والتنزيل في الخلفية. طُلب في [#2710](https://github.com/snapotter-hq/SnapOtter/issues/2710).
- **أداة أو برنامج نصي خاص بك.** أرسل طلب multipart بمفتاح API، ثم اجلب `downloadUrl` عند انتهاء المهمة. يعرض [REST API Reference](/ar/api/rest#using-tools) شكل الطلب.

## استكشاف الأخطاء وإصلاحها {#troubleshooting}

- ظهور `401` في كل استدعاء يعني أن المفتاح مفقود أو منتهي أو لا يملك إذنًا لهذا المسار.
- ظهور `404` في عنوان URL للمواصفة يعني عادة مضيفًا أو منفذًا خاطئًا، أو بادئة `BASE_PATH` مفقودة.
- قائمة الأدوات الفارغة بعد جلب ناجح تعني عادة أن خادم الأدوات لم يصل إلى مضيف API، وليس أن المواصفة ناقصة. تسرد المواصفة كل مسار.

تستخدم المرجعية التفاعلية على `/api/docs` المستند المصدر نفسه، لذا ما يغيب هناك يغيب أيضًا في المواصفة المقدمة.
