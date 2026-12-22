---
description: "अपने identity provider से SnapOtter में users और groups को sync करने के लिए SCIM 2.0 provisioning सेट करें। Okta, Azure AD / Entra ID, और custom integrations को कवर करता है।"
i18n_source_hash: 23d21f09c0e0
i18n_provenance: machine
i18n_output_hash: 8b7233cb788d
i18n_hash_version: 2
---

# SCIM प्रोविज़निंग {#scim-provisioning}

SnapOtter स्वचालित user और group provisioning के लिए SCIM 2.0 (System for Cross-domain Identity Management) लागू करता है। आपका identity provider user accounts को स्वचालित रूप से बना, अपडेट, निष्क्रिय, और पुनः सक्रिय कर सकता है और group memberships को sync कर सकता है।

::: tip Enterprise feature
SCIM provisioning के लिए `scim` feature वाली एक **enterprise** license आवश्यक है। यह team plan पर उपलब्ध नहीं है। इस feature के बिना, सभी SCIM endpoints (discovery को छोड़कर) 403 लौटाते हैं।
:::

## पूर्वापेक्षाएँ {#prerequisites}

- एक चालू SnapOtter instance जो एक public URL पर पहुँच योग्य हो
- `scim` feature वाली एक enterprise license key
- पूर्ण प्रभावी अनुमति सेट के साथ एक अंतर्निहित SnapOtter `admin` खाता। एक प्रत्यायोजित कस्टम भूमिका या एक व्यवस्थापक एपीआई कुंजी जिसमें कोई व्यवस्थापक अनुमति नहीं है, वैश्विक SCIM टोकन उत्पन्न या निरस्त नहीं कर सकता है।
- आपके identity provider की provisioning settings तक admin access

## झटपट शुरुआत {#quick-start}

1. एक SCIM bearer token जनरेट करें:

```bash
curl -X POST https://photos.example.com/api/v1/enterprise/scim/token \
  -H "Cookie: snapotter-session=YOUR_SESSION" \
  -H "Content-Type: application/json"
```

Response में token होता है। इसे तुरंत सहेजें; इसे फिर से प्राप्त नहीं किया जा सकता।

```json
{
  "token": "so_scim_v2_a1b2c3d4e5f6...",
  "message": "Save this token - it cannot be retrieved again"
}
```

2. अपने identity provider में, SCIM provisioning को इनके साथ configure करें:
   - **Base URL**: `https://photos.example.com/api/v1/scim/v2`
   - **Authentication**: Bearer token (step 1 का token पेस्ट करें)

## प्रमाणीकरण {#authentication}

SCIM endpoints एक समर्पित Bearer token का उपयोग करते हैं, जो user sessions और API keys से अलग है।

### टोकन बनाना {#generating-a-token}

`POST /api/v1/enterprise/scim/token` एक नया SCIM टोकन उत्पन्न करता है। क्योंकि टोकन पूरे इंस्टेंस में उपयोगकर्ताओं को प्रावधानित और परिवर्तित कर सकता है, इस एंडपॉइंट के लिए संपूर्ण प्रभावी व्यवस्थापक अनुमति सेट के साथ अंतर्निहित `admin` भूमिका की आवश्यकता होती है। `users:manage` को कस्टम भूमिका में रखना पर्याप्त नहीं है।

Token plaintext में ठीक एक बार लौटाया जाता है। SnapOtter केवल एक scrypt hash संग्रहीत करता है। यदि आप token खो देते हैं, तो उसे रद्द करें और एक नया जनरेट करें।

एक समय में केवल एक SCIM token सक्रिय रहता है। एक नया token जनरेट करने से पिछला token बदल जाता है।

::: warning अपग्रेड के बाद टोकन पुनः जारी करना
लीगेसी अपरिवर्तित SCIM टोकन अस्वीकार कर दिए गए हैं। `so_scim_v2_...` टोकन जारी करने वाली रिलीज़ में अपग्रेड करने के बाद, एक नया टोकन जेनरेट करें और प्रावधान फिर से शुरू करने से पहले अपने पहचान प्रदाता को अपडेट करें।
:::

### टोकन रद्द करना {#revoking-a-token}

`DELETE /api/v1/enterprise/scim/token` वर्तमान SCIM टोकन को रद्द कर देता है। इसमें टोकन जेनरेशन के समान पूर्ण अंतर्निहित व्यवस्थापक आवश्यकता है।

### दर सीमा {#rate-limiting}

SCIM endpoints प्रति token प्रति मिनट 1000 requests तक rate-limited हैं। इस सीमा से अधिक होने पर HTTP 429 लौटाया जाता है।

## समर्थित संसाधन {#supported-resources}

| SCIM resource | SnapOtter concept | Create | Read | Update | Delete |
|---|---|---|---|---|---|
| User | User account | हाँ | हाँ | हाँ | Soft delete |
| Group | Team | हाँ | हाँ | हाँ | हाँ |

::: warning 
SCIM Groups SnapOtter **teams** से मैप होते हैं, roles से नहीं। SCIM किसी user की role सेट नहीं कर सकता। SCIM के माध्यम से बनाए गए सभी users को `user` role सौंपी जाती है। किसी user की role बदलने के लिए, SnapOtter admin UI का उपयोग करें।
:::

## उपयोगकर्ता संचालन {#user-operations}

### उपयोगकर्ता बनाएँ {#create-user}

`POST /api/v1/scim/v2/Users`

`authProvider` को `scim` पर सेट करके और `user` role के साथ एक नया user account बनाता है। User को Default team में सौंपा जाता है। यदि `active` `false` है, तो इसके बजाय role को `disabled` पर सेट किया जाता है।

आवश्यक attributes: `userName`। वैकल्पिक: `externalId`, `emails`, `active` (default `true`)।

### उपयोगकर्ताओं की सूची और फ़िल्टर {#list-and-filter-users}

`GET /api/v1/scim/v2/Users`

users की एक paginated सूची लौटाता है। `startIndex` और `count` query parameters का समर्थन करता है (अधिकतम 200 results प्रति page)।

Filtering केवल इन attributes पर `eq` (equals) का समर्थन करती है:

- `userName eq "jane"`
- `externalId eq "ext-12345"`

अन्य filter operators और attributes HTTP 400 लौटाते हैं।

### उपयोगकर्ता प्राप्त करें {#get-user}

`GET /api/v1/scim/v2/Users/:id`

किसी user को उसके SnapOtter user ID द्वारा एकल रूप में लौटाता है।

### उपयोगकर्ता बदलें {#replace-user}

`PUT /api/v1/scim/v2/Users/:id`

user के attributes को बदल देता है। `userName`, `externalId`, `emails`, और `active` का समर्थन करता है। `userName` और `externalId` दोनों को अन्य SCIM users के साथ conflicts के लिए जाँचा जाता है। किसी अन्य user द्वारा पहले से रखा गया username 409 के साथ `detail: "userName already taken"` लौटाता है; किसी अन्य user द्वारा पहले से रखा गया `externalId` 409 के साथ `detail: "externalId already assigned to another user"` लौटाता है। दोनों में `scimType: "uniqueness"` होता है।

### उपयोगकर्ता में आंशिक बदलाव करें {#patch-user}

`PATCH /api/v1/scim/v2/Users/:id`

SCIM PatchOp का उपयोग करके आंशिक अपडेट। समर्थित operations:

| Operation | Paths |
|---|---|
| `replace` | `active`, `userName`, `externalId`, `emails`, `emails[type eq "work"].value`, `name.formatted`, `displayName` |
| `add` | `replace` के समान |
| `remove` | `externalId`, `emails` |

`name.formatted` और `displayName` paths संगतता के लिए स्वीकार किए जाते हैं लेकिन उनका कोई स्थायी प्रभाव नहीं होता (SnapOtter एक अलग display name संग्रहीत नहीं करता)।

Valueless `replace` operations (जहाँ value एक object है जिसमें `path` नहीं है) भी समर्थित हैं, keys `userName`, `externalId`, `emails`, और `active` के साथ।

### उपयोगकर्ता निष्क्रिय करें (सॉफ़्ट डिलीट) {#deactivate-user-soft-delete}

`DELETE /api/v1/scim/v2/Users/:id`

SnapOtter SCIM के माध्यम से users को hard-delete नहीं करता। इसके बजाय, DELETE एक soft deactivation करता है:

1. user की role उसके वर्तमान मान (जैसे `editor`) से `disabled:editor` में बदल दी जाती है, मूल role को संरक्षित करते हुए।
2. user का password साफ़ कर दिया जाता है।
3. सभी सक्रिय sessions रद्द कर दिए जाते हैं।
4. सभी API keys रद्द कर दी जाती हैं।

user अब log in नहीं कर सकता या किसी API key का उपयोग नहीं कर सकता। उनका data (files, history) बरकरार रहता है।

### उपयोगकर्ता फिर से सक्रिय करें {#reactivate-user}

पहले से निष्क्रिय किए गए user को पुनः सक्रिय करने के लिए, एक `PUT` या `PATCH` request भेजें, जिसमें `active: true` हो। SnapOtter deactivation से पहले की मूल role को पुनर्स्थापित करता है (जैसे `disabled:editor` फिर से `editor` बन जाता है)। यदि मूल role निर्धारित नहीं की जा सकती, तो यह `user` पर वापस आ जाती है।

::: details उदाहरण: PATCH के माध्यम से deactivate और reactivate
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

## समूह संचालन {#group-operations}

SCIM Groups SnapOtter teams से मैप होते हैं। एक group बनाने से एक team बनती है। Group membership नियंत्रित करती है कि कोई user किस team से संबंधित है।

### समूह बनाएँ {#create-group}

`POST /api/v1/scim/v2/Groups`

आवश्यक: `displayName`। वैकल्पिक: `members` (`{ value: userId }` का array)।

### समूहों की सूची और फ़िल्टर {#list-and-filter-groups}

`GET /api/v1/scim/v2/Groups`

Filtering केवल `displayName eq "..."` का समर्थन करती है। `startIndex` और `count` के साथ paginated (अधिकतम 200 results प्रति page)।

### समूह प्राप्त करें {#get-group}

`GET /api/v1/scim/v2/Groups/:id`

### समूह बदलें {#replace-group}

`PUT /api/v1/scim/v2/Groups/:id`

group name और पूरी membership सूची को बदल देता है। नई सूची में न होने वाले मौजूदा members को Default team में स्थानांतरित कर दिया जाता है।

### समूह में आंशिक बदलाव करें {#patch-group}

`PATCH /api/v1/scim/v2/Groups/:id`

इन operations का समर्थन करता है:

| Operation | पथ | Effect |
|---|---|---|
| `add` | `members` | users को team में जोड़ता है |
| `remove` | `members[value eq "userId"]` | user को Default team में स्थानांतरित करता है |
| `replace` | `displayName` | team का नाम बदलता है |
| `replace` | `members` | सभी members को बदल देता है (हटाए गए members Default team में चले जाते हैं) |

### समूह हटाएँ {#delete-group}

`DELETE /api/v1/scim/v2/Groups/:id`

team को हटा देता है। हटाई गई team के सभी members को Default team में स्थानांतरित कर दिया जाता है। users को निष्क्रिय या हटाया नहीं जाता।

## IdP सेटअप {#idp-setup}

### Okta {#okta}

1. Okta admin console में, अपना SnapOtter application खोलें (या एक बनाएँ)।
2. **Provisioning** tab पर जाएँ और **Configure API Integration** क्लिक करें।
3. **Enable API Integration** चेक करें और दर्ज करें:
   - **Base URL**: `https://photos.example.com/api/v1/scim/v2`
   - **API Token**: ऊपर जनरेट किया गया SCIM bearer token
4. **Test API Credentials** क्लिक करें, फिर **Save** क्लिक करें।
5. **Provisioning > To App** के तहत, सक्षम करें:
   - **Create Users**
   - **Update User Attributes**
   - **Deactivate Users**
6. **Push Groups** के तहत, configure करें कि कौन से Okta groups को SnapOtter teams के रूप में sync करना है।

### Azure AD / Entra ID {#azure-ad-entra-id}

1. Azure portal में, अपने SnapOtter enterprise application पर जाएँ।
2. **Provisioning** पर जाएँ और **Provisioning Mode** को **Automatic** पर सेट करें।
3. **Admin Credentials** के तहत, दर्ज करें:
   - **Tenant URL**: `https://photos.example.com/api/v1/scim/v2`
   - **Secret Token**: ऊपर जनरेट किया गया SCIM bearer token
4. **Test Connection** क्लिक करें, फिर **Save** क्लिक करें।
5. **Mappings** के तहत, user और group attribute mappings को configure करें। Defaults आमतौर पर काम करते हैं, लेकिन सत्यापित करें कि `userName` इच्छानुसार `userPrincipalName` या `mail` पर मैप होता है।
6. **Provisioning Status** को **On** पर सेट करें और सहेजें।

Azure एक निश्चित sync cycle पर users और groups को provision करता है (आमतौर पर हर 40 मिनट में)।

## डिस्कवरी एंडपॉइंट {#discovery-endpoints}

ये तीन endpoints authentication के बिना उपलब्ध हैं और SCIM server की क्षमताओं का वर्णन करते हैं:

| Endpoint | विवरण |
|---|---|
| `GET /api/v1/scim/v2/ServiceProviderConfig` | Server capabilities और supported features |
| `GET /api/v1/scim/v2/Schemas` | User और Group schema definitions |
| `GET /api/v1/scim/v2/ResourceTypes` | उपलब्ध resource types (User, Group) |

`ServiceProviderConfig` इन क्षमताओं का विज्ञापन करता है:

| Feature | Supported |
|---|---|
| Patch | हाँ |
| Bulk | नहीं |
| Filter | Yes (अधिकतम 200 results, केवल `eq` operator) |
| Change password | नहीं |
| Sort | नहीं |
| ETag | नहीं |

## सीमाएँ {#limitations}

- **Filtering**: केवल `eq` operator समर्थित है। Complex filters, `and`/`or` operators, `co` (contains), और `sw` (starts with) लागू नहीं किए गए हैं।
- **Bulk operations**: समर्थित नहीं।
- **Sort और ETag**: समर्थित नहीं।
- **Roles**: SCIM SnapOtter roles सौंप नहीं सकता। सभी provisioned users को `user` role मिलती है।
- **MAX_USERS**: SCIM user creation पर `MAX_USERS` environment variable सीमा लागू नहीं होती। यदि आपको user counts सीमित करने की आवश्यकता है, तो अपने IdP में assignments प्रबंधित करें।
- **One token**: एक समय में केवल एक SCIM token सक्रिय हो सकता है। यदि कई IdPs को SCIM access की आवश्यकता है, तो उन्हें token साझा करना होगा।
- **Groups are teams**: SCIM Groups teams के अनुरूप होते हैं, roles या permission groups के नहीं।

## समस्या निवारण {#troubleshooting}

### 403 "SCIM provisioning requires an enterprise license with the scim feature" {#_403-scim-provisioning-requires-an-enterprise-license-with-the-scim-feature}

आपकी license में `scim` feature शामिल नहीं है, या कोई license configure नहीं है। SCIM के लिए एक enterprise plan license आवश्यक है। सत्यापित करें कि [`SNAPOTTER_LICENSE_KEY`](/hi/guide/configuration#env-snapotter-license-key) सेट है और license में `scim` feature शामिल है।

### 401 "Bearer token required" {#_401-bearer-token-required}

SCIM request में एक `Authorization: Bearer <token>` header शामिल नहीं था। अपने IdP की provisioning configuration जाँचें।

### 401 "Invalid token" {#_401-invalid-token}

टोकन विकृत है, सेवानिवृत्त अपरिवर्तित प्रारूप का उपयोग करता है, या संग्रहीत हैश से मेल नहीं खाता है। एक मौजूदा `so_scim_v2_...` टोकन जेनरेट करें और अपने IdP की प्रोविजनिंग सेटिंग्स में टोकन को अपडेट करें।

### 401 "SCIM not configured" {#_401-scim-not-configured}

अभी तक कोई SCIM token जनरेट नहीं किया गया है। एक बनाने के लिए `POST /api/v1/enterprise/scim/token` endpoint का उपयोग करें।

### 409 "User already exists" / "userName already taken" / "externalId already assigned to another user" {#_409-user-already-exists-username-already-taken}

create (`POST`) 409 के साथ `detail: "User already exists"` लौटाता है जब username या `externalId` पहले से provisioned हो। इसका मतलब आमतौर पर यह है कि IdP उस create को फिर से आज़मा रहा है जो पहले ही सफल हो चुका है, इसलिए दोबारा भेजने से पहले मौजूदा user को खोजें।

update (`PUT` या `PATCH`) उस field का नाम बताता है जिसमें conflict हुआ। किसी अन्य user द्वारा पहले से रखा गया username 409 के साथ `detail: "userName already taken"` लौटाता है; किसी अन्य user द्वारा पहले से रखा गया `externalId` 409 के साथ `detail: "externalId already assigned to another user"` लौटाता है। दोनों में `scimType: "uniqueness"` होता है। अपने IdP में डुप्लिकेट मान वाले user को खोजें और पुनः प्रयास करने से पहले उसे बदलें या हटाएँ।

### 429 "SCIM rate limit exceeded" {#_429-scim-rate-limit-exceeded}

IdP प्रति मिनट 1000 से अधिक requests भेज रहा है। यह आमतौर पर एक बड़े प्रारंभिक sync के दौरान होता है। अधिकांश IdPs rate limit window रीसेट होने के बाद स्वचालित रूप से पुनः प्रयास करते हैं। यदि समस्या बनी रहती है, तो अपने IdP का provisioning sync interval जाँचें।

### डीप्रोविज़न किए गए उपयोगकर्ता UI से नहीं हटे {#users-deprovisioned-but-not-removed-from-the-ui}

SCIM DELETE एक soft deactivation है। निष्क्रिय किए गए users अभी भी admin user सूची में disabled status के साथ दिखाई देते हैं। यह डिज़ाइन के अनुसार है ताकि उनका data संरक्षित रहे। उनकी role `disabled:<original-role>` के रूप में दिखाई देती है।

### OIDC या SAML से साइन इन करने वाले उपयोगकर्ता के लिए `externalId` फ़िल्टर चूक जाता है {#recover-scim-ids-in-oidc-or-saml-users}

इससे पहले कि SCIM के `externalId` का अपना कॉलम (`users.scim_external_id`) होता, किसी ऐसे उपयोगकर्ता पर SCIM `PUT` या `PATCH`, जिसे OIDC या SAML साइन-इन पहले ही लिंक कर चुका था, SCIM id को उस उपयोगकर्ता की साइन-इन पहचान में लिख देता था। अपग्रेड माइग्रेशन उस मान को असली OIDC subject या SAML NameID से अलग नहीं पहचान सकता, इसलिए वह उन उपयोगकर्ताओं को छोड़ देता है। उनके लिए `filter=externalId eq "..."` तब तक कुछ नहीं लौटाता जब तक IdP `externalId` लेकर कोई और अपडेट न भेजे।

यदि आप IdP की प्रतीक्षा नहीं करना चाहते, तो ऑडिट लॉग इस id की पुष्टि कर सकता है। SCIM एक `SCIM_USER_PROVISIONED` पंक्ति लिखता है जिसमें वह `externalId` होता है जिसके साथ उसने हर उपयोगकर्ता बनाया। एक बार जब आप ऐसी रिलीज़ पर हों जिसमें `scim_external_id` कॉलम है, तो SnapOtter डेटाबेस के विरुद्ध `psql` खोलें ([खाता पुनर्प्राप्ति गाइड](./account-recovery.md#older-images-and-fallbacks) दोनों सेटअप के लिए दिखाती है) और उन उपयोगकर्ताओं का पूर्वावलोकन करें जिनकी साइन-इन पहचान अब भी उस id के बराबर है:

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

यदि सूची सही लगती है, तो id को SCIM कॉलम में कॉपी करें। इसे `BEGIN;` के भीतर चलाएँ और `COMMIT;` करने से पहले लौटाई गई पंक्तियाँ जाँचें:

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

दूसरा रन कुछ भी मेल नहीं करता। अपडेट `external_id` को जैसा है वैसा छोड़ देता है, क्योंकि कुछ IdP (उनमें Okta भी) वही id OIDC `sub` और SCIM `externalId` दोनों के रूप में भेजते हैं, और उनके लिए इसे साफ़ करना OIDC साइन-इन तोड़ देगा। जिस उपयोगकर्ता का `external_id` वास्तव में भटका हुआ SCIM id है, वह subject मिलान में पहले ही विफल हो चुका है। `OIDC_AUTO_LINK_USERS` (या `SAML_AUTO_LINK_USERS`) चालू होने पर, सत्यापित ईमेल के साथ उनका अगला साइन-इन उन्हें किसी भी तरह फिर से जोड़ देता है।

कुछ उपयोगकर्ता पहुँच से बाहर रह जाते हैं और IdP के अगले अपडेट से id फिर से ले लेते हैं:

- ऐसे उपयोगकर्ता जिनके साइन-इन लिंक ने SCIM id की जगह ले ली है और जिनके बाद कोई SCIM लेखन नहीं हुआ, क्योंकि उनका `external_id` अब ऑडिट पंक्ति से मेल नहीं खाता
- ऐसे उपयोगकर्ता जिनकी provisioning पंक्ति ऑडिट प्रतिधारण द्वारा पहले ही हटा दी गई है
- ऐसे उपयोगकर्ता जिनका `externalId` बनाने के बाद IdP ने बदल दिया (अपडेट पंक्तियाँ दर्ज करती हैं कि कौन से फ़ील्ड बदले, उनके मान नहीं)
- दो उपयोगकर्ता जिनके पास एक ही id है, जिन्हें क्वेरी छोड़ देती है ताकि unique index उसे न रोके; अंतिम क्लॉज़ के बिना पूर्वावलोकन उन्हें सूचीबद्ध करता है, और id किसका है यह आपका निर्णय है
