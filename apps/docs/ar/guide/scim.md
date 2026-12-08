---
description: "إعداد توفير SCIM 2.0 لمزامنة المستخدمين والمجموعات من موفّر الهوية لديك إلى SnapOtter. يغطي Okta وAzure AD / Entra ID والتكاملات المخصّصة."
i18n_source_hash: 23d21f09c0e0
i18n_provenance: machine
i18n_output_hash: 452d4ac2cdb1
i18n_hash_version: 2
---

# توفير SCIM {#scim-provisioning}

يطبّق SnapOtter معيار SCIM 2.0 (نظام إدارة الهوية عبر النطاقات) للتوفير الآلي للمستخدمين والمجموعات. يمكن لموفّر الهوية لديك إنشاء حسابات المستخدمين وتحديثها وتعطيلها وإعادة تنشيطها ومزامنة عضويات المجموعات تلقائياً.

::: tip ميزة للمؤسسات
يتطلّب توفير SCIM ترخيص **enterprise** مع ميزة `scim`. وهو غير متاح في خطة الفريق. وبدون هذه الميزة، تُعيد جميع نقاط نهاية SCIM (باستثناء الاكتشاف) رمز الحالة 403.
:::

## المتطلبات المسبقة {#prerequisites}

- مثيل SnapOtter قيد التشغيل يمكن الوصول إليه عبر عنوان URL عام
- مفتاح ترخيص enterprise مع ميزة `scim`
- حساب SnapOtter `admin` مدمج مع مجموعة الأذونات الفعالة الكاملة الخاصة به. لا يمكن لدور مخصص مفوض أو مفتاح API للمشرف الذي يفتقد أي إذن مسؤول إنشاء أو إبطال الرمز المميز SCIM العام.
- وصول المسؤول إلى إعدادات التوفير لدى موفّر الهوية

## بداية سريعة {#quick-start}

1. أنشئ رمز حامل SCIM:

```bash
curl -X POST https://photos.example.com/api/v1/enterprise/scim/token \
  -H "Cookie: snapotter-session=YOUR_SESSION" \
  -H "Content-Type: application/json"
```

تحتوي الاستجابة على الرمز. احفظه فوراً؛ لا يمكن استرجاعه مرة أخرى.

```json
{
  "token": "so_scim_v2_a1b2c3d4e5f6...",
  "message": "Save this token - it cannot be retrieved again"
}
```

2. في موفّر الهوية لديك، اضبط توفير SCIM باستخدام:
   - **عنوان URL الأساسي**: `https://photos.example.com/api/v1/scim/v2`
   - **المصادقة**: رمز حامل (الصق الرمز من الخطوة 1)

## المصادقة {#authentication}

تستخدم نقاط نهاية SCIM رمز حامل مخصّصاً، منفصلاً عن جلسات المستخدمين ومفاتيح API.

### إنشاء رمز {#generating-a-token}

يقوم `POST /api/v1/enterprise/scim/token` بإنشاء رمز SCIM جديد. نظرًا لأن الرمز المميز يمكنه توفير المستخدمين وتغييرهم عبر المثيل، فإن نقطة النهاية هذه تتطلب دور `admin` المدمج مع مجموعة أذونات المسؤول الفعالة الكاملة. إن الاحتفاظ بـ `users:manage` في دور مخصص ليس كافيًا.

يُعاد الرمز بنصّ صريح مرة واحدة فقط. يخزّن SnapOtter تجزئة scrypt فقط. إذا فقدت الرمز، فأبطِله وأنشئ رمزاً جديداً.

لا يكون سوى رمز SCIM واحد نشطاً في كل مرة. يؤدّي إنشاء رمز جديد إلى استبدال الرمز السابق.

::: warning إعادة إصدار الرمز المميز بعد الترقية
يتم رفض الرموز المميزة SCIM القديمة التي لم يتم إصدارها. بعد الترقية إلى إصدار يُصدر رموز `so_scim_v2_...`، قم بإنشاء رمز مميز جديد وقم بتحديث موفر الهوية الخاص بك قبل استئناف التزويد.
:::

### إبطال رمز {#revoking-a-token}

يقوم `DELETE /api/v1/enterprise/scim/token` بإلغاء الرمز المميز SCIM الحالي. لديه نفس متطلبات المسؤول المضمنة الكاملة مثل إنشاء الرمز المميز.

### تحديد المعدّل {#rate-limiting}

تُقيّد نقاط نهاية SCIM بمعدّل 1000 طلب في الدقيقة لكل رمز. يؤدّي تجاوز هذا الحدّ إلى إعادة رمز الحالة HTTP 429.

## الموارد المدعومة {#supported-resources}

| مورد SCIM | مفهوم SnapOtter | إنشاء | قراءة | تحديث | حذف |
|---|---|---|---|---|---|
| المستخدم | حساب المستخدم | نعم | نعم | نعم | حذف مبدئي |
| المجموعة | الفريق | نعم | نعم | نعم | نعم |

::: warning 
تُطابَق مجموعات SCIM مع **فرق** SnapOtter، لا مع الأدوار. لا يستطيع SCIM ضبط دور المستخدم. يُخصَّص جميع المستخدمين المنشأين عبر SCIM للدور `user`. لتغيير دور المستخدم، استخدم واجهة مسؤول SnapOtter.
:::

## عمليات المستخدم {#user-operations}

### إنشاء مستخدم {#create-user}

`POST /api/v1/scim/v2/Users`

يُنشئ حساب مستخدم جديداً مع ضبط `authProvider` على `scim` والدور `user`. يُخصَّص المستخدم للفريق الافتراضي. إذا كان `active` يساوي `false`، فيُضبَط الدور على `disabled` بدلاً من ذلك.

السمات المطلوبة: `userName`. الاختيارية: `externalId` و`emails` و`active` (القيمة الافتراضية `true`).

### سرد المستخدمين وتصفيتهم {#list-and-filter-users}

`GET /api/v1/scim/v2/Users`

يُعيد قائمة مصفّحة بالمستخدمين. يدعم معاملَي الاستعلام `startIndex` و`count` (بحدّ أقصى 200 نتيجة لكل صفحة).

تدعم التصفية `eq` (يساوي) فقط، على هذه السمات:

- `userName eq "jane"`
- `externalId eq "ext-12345"`

تُعيد عوامل التصفية والسمات الأخرى رمز الحالة HTTP 400.

### جلب مستخدم {#get-user}

`GET /api/v1/scim/v2/Users/:id`

يُعيد مستخدماً واحداً بحسب معرّف مستخدم SnapOtter الخاص به.

### استبدال مستخدم {#replace-user}

`PUT /api/v1/scim/v2/Users/:id`

يستبدل سمات المستخدم. يدعم `userName` و`externalId` و`emails` و`active`. يُفحَص كل من `userName` و`externalId` بحثاً عن التعارضات مع مستخدمي SCIM الآخرين. اسم المستخدم الذي يملكه مستخدم آخر بالفعل يُرجع 409 مع `detail: "userName already taken"`؛ و`externalId` الذي يملكه مستخدم آخر بالفعل يُرجع 409 مع `detail: "externalId already assigned to another user"`. يحمل كلاهما `scimType: "uniqueness"`.

### تصحيح مستخدم {#patch-user}

`PATCH /api/v1/scim/v2/Users/:id`

تحديث جزئي باستخدام SCIM PatchOp. العمليات المدعومة:

| العملية | المسارات |
|---|---|
| `replace` | `active` و`userName` و`externalId` و`emails` و`emails[type eq "work"].value` و`name.formatted` و`displayName` |
| `add` | نفس `replace` |
| `remove` | `externalId` و`emails` |

يُقبَل المساران `name.formatted` و`displayName` لأغراض التوافق لكن ليس لهما أثر دائم (لا يخزّن SnapOtter اسم عرض منفصلاً).

تُدعَم أيضاً عمليات `replace` عديمة القيمة (حيث تكون القيمة كائناً بلا `path`)، بالمفاتيح `userName` و`externalId` و`emails` و`active`.

### تعطيل مستخدم (حذف مبدئي) {#deactivate-user-soft-delete}

`DELETE /api/v1/scim/v2/Users/:id`

لا يحذف SnapOtter المستخدمين حذفاً نهائياً عبر SCIM. بدلاً من ذلك، تنفّذ عملية DELETE تعطيلاً مبدئياً:

1. يُغيَّر دور المستخدم من قيمته الحالية (مثل `editor`) إلى `disabled:editor`، مع الحفاظ على الدور الأصلي.
2. تُمحى كلمة مرور المستخدم.
3. تُلغى جميع الجلسات النشطة.
4. تُلغى جميع مفاتيح API.

لم يعُد بإمكان المستخدم تسجيل الدخول أو استخدام أي مفاتيح API. تُحفَظ بياناته (الملفات والسجل).

### إعادة تنشيط مستخدم {#reactivate-user}

لإعادة تنشيط مستخدم مُعطَّل سابقاً، أرسِل طلب `PUT` أو `PATCH` مع `active: true`. يستعيد SnapOtter الدور الأصلي من قبل التعطيل (مثلاً يعود `disabled:editor` إلى `editor` مرة أخرى). إذا تعذّر تحديد الدور الأصلي، فيُستخدَم `user` كبديل.

::: details مثال: التعطيل وإعادة التنشيط عبر PATCH
```json
// Deactivate
{
  "schemas": ["urn:ietf:params:scim:api:messages:2.0:PatchOp"],
  "Operations": [
    { "op": "replace", "path": "active", "value": false }
  ]
}

// Reactivate
{
  "schemas": ["urn:ietf:params:scim:api:messages:2.0:PatchOp"],
  "Operations": [
    { "op": "replace", "path": "active", "value": true }
  ]
}
```
:::

## عمليات المجموعة {#group-operations}

تُطابَق مجموعات SCIM مع فرق SnapOtter. يؤدّي إنشاء مجموعة إلى إنشاء فريق. تتحكّم عضوية المجموعة في الفريق الذي ينتمي إليه المستخدم.

### إنشاء مجموعة {#create-group}

`POST /api/v1/scim/v2/Groups`

مطلوب: `displayName`. اختياري: `members` (مصفوفة من `{ value: userId }`).

### سرد المجموعات وتصفيتها {#list-and-filter-groups}

`GET /api/v1/scim/v2/Groups`

تدعم التصفية `displayName eq "..."` فقط. مصفّحة بـ `startIndex` و`count` (بحدّ أقصى 200 نتيجة لكل صفحة).

### جلب مجموعة {#get-group}

`GET /api/v1/scim/v2/Groups/:id`

### استبدال مجموعة {#replace-group}

`PUT /api/v1/scim/v2/Groups/:id`

يستبدل اسم المجموعة وقائمة العضوية الكاملة. يُنقَل الأعضاء الحاليون غير الموجودين في القائمة الجديدة إلى الفريق الافتراضي.

### تصحيح مجموعة {#patch-group}

`PATCH /api/v1/scim/v2/Groups/:id`

يدعم هذه العمليات:

| العملية | المسار | الأثر |
|---|---|---|
| `add` | `members` | يضيف المستخدمين إلى الفريق |
| `remove` | `members[value eq "userId"]` | ينقل المستخدم إلى الفريق الافتراضي |
| `replace` | `displayName` | يعيد تسمية الفريق |
| `replace` | `members` | يستبدل جميع الأعضاء (يُنقَل الأعضاء المزالون إلى الفريق الافتراضي) |

### حذف مجموعة {#delete-group}

`DELETE /api/v1/scim/v2/Groups/:id`

يحذف الفريق. يُنقَل جميع أعضاء الفريق المحذوف إلى الفريق الافتراضي. لا يُعطَّل المستخدمون ولا يُحذفون.

## إعداد موفّر الهوية {#idp-setup}

### Okta {#okta}

1. في وحدة تحكّم مسؤول Okta، افتح تطبيق SnapOtter لديك (أو أنشئ واحداً).
2. انتقل إلى علامة التبويب **Provisioning** وانقر على **Configure API Integration**.
3. حدّد **Enable API Integration** وأدخِل:
   - **عنوان URL الأساسي**: `https://photos.example.com/api/v1/scim/v2`
   - **رمز API**: رمز حامل SCIM المُنشأ أعلاه
4. انقر على **Test API Credentials** ثم **Save**.
5. تحت **Provisioning > To App**، فعّل:
   - **Create Users**
   - **Update User Attributes**
   - **Deactivate Users**
6. تحت **Push Groups**، اضبط أي مجموعات Okta ستُزامَن كفرق SnapOtter.

### Azure AD / Entra ID {#azure-ad-entra-id}

1. في بوابة Azure، انتقل إلى تطبيق SnapOtter للمؤسسات لديك.
2. انتقل إلى **Provisioning** واضبط **Provisioning Mode** على **Automatic**.
3. تحت **Admin Credentials**، أدخِل:
   - **Tenant URL**: `https://photos.example.com/api/v1/scim/v2`
   - **Secret Token**: رمز حامل SCIM المُنشأ أعلاه
4. انقر على **Test Connection** ثم **Save**.
5. تحت **Mappings**، اضبط تعيينات سمات المستخدم والمجموعة. عادةً ما تعمل الإعدادات الافتراضية، لكن تأكّد من أن `userName` يُطابَق مع `userPrincipalName` أو `mail` حسب رغبتك.
6. اضبط **Provisioning Status** على **On** واحفظ.

يوفّر Azure المستخدمين والمجموعات على دورة مزامنة ثابتة (عادةً كل 40 دقيقة).

## نقاط نهاية الاكتشاف {#discovery-endpoints}

تتوفّر نقاط النهاية الثلاث هذه دون مصادقة وتصف قدرات خادم SCIM:

| نقطة النهاية | الوصف |
|---|---|
| `GET /api/v1/scim/v2/ServiceProviderConfig` | قدرات الخادم والميزات المدعومة |
| `GET /api/v1/scim/v2/Schemas` | تعريفات مخطّط المستخدم والمجموعة |
| `GET /api/v1/scim/v2/ResourceTypes` | أنواع الموارد المتاحة (User وGroup) |

يُعلن `ServiceProviderConfig` عن هذه القدرات:

| الميزة | مدعومة |
|---|---|
| Patch | نعم |
| Bulk | لا |
| Filter | نعم (بحدّ أقصى 200 نتيجة، والعامل `eq` فقط) |
| تغيير كلمة المرور | لا |
| Sort | لا |
| ETag | لا |

## القيود {#limitations}

- **التصفية**: يُدعَم العامل `eq` فقط. أما عوامل التصفية المركّبة وعاملا `and`/`or` و`co` (يحتوي) و`sw` (يبدأ بـ) فهي غير مطبَّقة.
- **العمليات المجمّعة**: غير مدعومة.
- **Sort وETag**: غير مدعومين.
- **الأدوار**: لا يستطيع SCIM تعيين أدوار SnapOtter. يحصل جميع المستخدمين المُوفَّرين على الدور `user`.
- **MAX_USERS**: لا يُفرَض حدّ متغيّر البيئة `MAX_USERS` على إنشاء مستخدم SCIM. إذا احتجت إلى تحديد سقف لأعداد المستخدمين، فأدِر التعيينات في موفّر الهوية لديك.
- **رمز واحد**: لا يمكن أن يكون سوى رمز SCIM واحد نشطاً في كل مرة. إذا احتاج عدة موفّري هوية إلى وصول SCIM، فعليهم مشاركة الرمز.
- **المجموعات هي فرق**: تقابل مجموعات SCIM الفرق، لا الأدوار أو مجموعات الأذونات.

## استكشاف الأخطاء وإصلاحها {#troubleshooting}

### 403 "SCIM provisioning requires an enterprise license with the scim feature" {#_403-scim-provisioning-requires-an-enterprise-license-with-the-scim-feature}

ترخيصك لا يتضمّن ميزة `scim`، أو لا يوجد ترخيص مضبوط. يتطلّب SCIM ترخيص خطة enterprise. تأكّد من ضبط [`SNAPOTTER_LICENSE_KEY`](/ar/guide/configuration#env-snapotter-license-key) ومن أن الترخيص يتضمّن ميزة `scim`.

### 401 "Bearer token required" {#_401-bearer-token-required}

لم يتضمّن طلب SCIM ترويسة `Authorization: Bearer <token>`. تحقّق من إعداد التوفير لدى موفّر الهوية.

### 401 "Invalid token" {#_401-invalid-token}

الرمز مميز بشكل غير صحيح، أو يستخدم التنسيق الذي لم يتم إصداره، أو لا يتطابق مع التجزئة المخزنة. أنشئ رمز `so_scim_v2_...` الحالي وقم بتحديث الرمز المميز في إعدادات توفير IdP.

### 401 "SCIM not configured" {#_401-scim-not-configured}

لم يُنشأ أي رمز SCIM بعد. استخدم نقطة النهاية `POST /api/v1/enterprise/scim/token` لإنشاء واحد.

### 409 "User already exists" / "userName already taken" / "externalId already assigned to another user" {#_409-user-already-exists-username-already-taken}

يُرجع إنشاء (`POST`) رمز 409 مع `detail: "User already exists"` عندما يكون اسم المستخدم أو `externalId` مُزوّداً بالفعل. يعني هذا عادةً أن موفّر الهوية يعيد محاولة إنشاء نجح بالفعل، لذا ابحث عن المستخدم الموجود قبل إرساله مرة أخرى.

تسمّي عملية التحديث (`PUT` أو `PATCH`) الحقل الذي تعارض. اسم المستخدم الذي يملكه مستخدم آخر بالفعل يُرجع 409 مع `detail: "userName already taken"`؛ و`externalId` الذي يملكه مستخدم آخر بالفعل يُرجع 409 مع `detail: "externalId already assigned to another user"`. يحمل كلاهما `scimType: "uniqueness"`. ابحث في موفّر الهوية لديك عن المستخدم الذي يحمل القيمة المكرّرة وغيّرها أو امسحها قبل إعادة المحاولة.

### 429 "SCIM rate limit exceeded" {#_429-scim-rate-limit-exceeded}

يرسل موفّر الهوية أكثر من 1000 طلب في الدقيقة. يحدث هذا عادةً أثناء المزامنة الأولية الكبيرة. يعيد معظم موفّري الهوية المحاولة تلقائياً بعد إعادة ضبط نافذة تحديد المعدّل. إذا استمرّت المشكلة، فتحقّق من فاصل مزامنة التوفير لدى موفّر الهوية.

### أُلغي توفير المستخدمين لكن لم يُزالوا من الواجهة {#users-deprovisioned-but-not-removed-from-the-ui}

عملية SCIM DELETE هي تعطيل مبدئي. يظلّ المستخدمون المُعطَّلون يظهرون في قائمة مستخدمي المسؤول بحالة معطّلة. هذا مقصود بالتصميم للحفاظ على بياناتهم. يظهر دورهم بوصفه `disabled:<original-role>`.

### مرشّح `externalId` يفوّت مستخدمًا يسجّل الدخول عبر OIDC أو SAML {#recover-scim-ids-in-oidc-or-saml-users}

قبل أن يحصل `externalId` في SCIM على عموده الخاص (`users.scim_external_id`)، كان `PUT` أو `PATCH` من SCIM على مستخدم ربطه تسجيل دخول OIDC أو SAML مسبقًا يكتب معرّف SCIM في هوية تسجيل دخول ذلك المستخدم. لا تستطيع ترحيلات الترقية التمييز بين تلك القيمة وموضوع OIDC أو NameID من SAML حقيقي، لذا تترك هؤلاء المستخدمين كما هم. بالنسبة إليهم، لا يعيد `filter=externalId eq "..."` شيئًا حتى يرسل موفّر الهوية تحديثًا آخر يحمل `externalId`.

إن كنت تفضّل ألا تنتظر موفّر الهوية، فيمكن لسجل التدقيق أن يشهد على المعرّف. يكتب SCIM صف `SCIM_USER_PROVISIONED` مع `externalId` الذي أنشأ به كل مستخدم. بعد أن تصبح على إصدار يحتوي عمود `scim_external_id`، افتح `psql` على قاعدة بيانات SnapOtter (يوضح [دليل استعادة الحساب](./account-recovery.md#older-images-and-fallbacks) كيفية ذلك للإعدادين) وعاين المستخدمين الذين ما زالت هوية تسجيل دخولهم تساوي ذلك المعرّف:

```sql
SELECT u.id, u.username, u.auth_provider, u.external_id AS scim_id
FROM users u
WHERE u.auth_provider IN ('oidc', 'saml')
  AND u.scim_external_id IS NULL
  AND btrim(u.external_id) <> ''
  AND EXISTS (
    SELECT 1 FROM audit_log a
    WHERE a.action = 'SCIM_USER_PROVISIONED'
      AND a.details->>'userId' = u.id
      AND a.details->>'externalId' = u.external_id
  )
  AND NOT EXISTS (
    SELECT 1 FROM users o
    WHERE o.id <> u.id
      AND (o.scim_external_id = u.external_id
        OR (o.auth_provider IN ('oidc', 'saml') AND o.external_id = u.external_id))
  );
```

إذا بدت القائمة صحيحة، فانسخ المعرّف إلى عمود SCIM. شغّله داخل `BEGIN;` وتحقق من الصفوف المعادة قبل `COMMIT;`:

```sql
UPDATE users u
SET scim_external_id = u.external_id, updated_at = now()
WHERE u.auth_provider IN ('oidc', 'saml')
  AND u.scim_external_id IS NULL
  AND btrim(u.external_id) <> ''
  AND EXISTS (
    SELECT 1 FROM audit_log a
    WHERE a.action = 'SCIM_USER_PROVISIONED'
      AND a.details->>'userId' = u.id
      AND a.details->>'externalId' = u.external_id
  )
  AND NOT EXISTS (
    SELECT 1 FROM users o
    WHERE o.id <> u.id
      AND (o.scim_external_id = u.external_id
        OR (o.auth_provider IN ('oidc', 'saml') AND o.external_id = u.external_id))
  )
RETURNING u.id, u.username, u.scim_external_id;
```

التشغيل الثاني لا يطابق شيئًا. تترك الترقية `external_id` كما هو، لأن بعض موفّري الهوية (Okta منهم) يرسلون المعرّف نفسه كموضوع OIDC `sub` و`externalId` في SCIM معًا، ومسحه عندهم سيكسر تسجيل الدخول عبر OIDC. أما المستخدم الذي يكون `external_id` عنده بالفعل هو معرّف SCIM الشارد فيفشل أصلًا في مطابقة الموضوع. ومع تفعيل `OIDC_AUTO_LINK_USERS` (أو `SAML_AUTO_LINK_USERS`)، يعيد تسجيل دخوله التالي ببريد إلكتروني موثَّق ربطه على أي حال.

يبقى بعض المستخدمين خارج المتناول ويلتقطون المعرّف من تحديث موفّر الهوية التالي:

- المستخدمون الذين استبدلت هوية تسجيل دخولهم معرّف SCIM ولم يلحقهم أي كتابة من SCIM بعدها، لأن `external_id` لديهم لم يعد يطابق صف التدقيق
- المستخدمون الذين كانت مدة الاحتفاظ بسجل تدقيق توفيرهم قد حذفته بالفعل
- المستخدمون الذين غيّر لهم موفّر الهوية `externalId` بعد إنشائهم (تسجّل صفوف التحديث الحقول التي تغيّرت، لا قيمها)
- مستخدمان يحملان المعرّف نفسه، وهو ما يتخطاه الاستعلام حتى لا يفشل الفهرس الفريد؛ المعاينة بدون شرطها الأخير تسردهما، وتحديد من يملك المعرّف قرارك أنت
