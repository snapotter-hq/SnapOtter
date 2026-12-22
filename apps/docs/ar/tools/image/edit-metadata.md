---
description: "تحرير حقول بيانات EXIF وIPTC وGPS وXMP الوصفية في الصور دون إعادة ترميز البكسلات."
i18n_source_hash: 9271d3d8f278
i18n_provenance: human
i18n_output_hash: 476b3bfa39e7
---

# تعديل البيانات الوصفية للصورة {#edit-metadata}

حرّر حقول البيانات الوصفية للصورة بما في ذلك EXIF وIPTC وإحداثيات GPS والتواريخ والكلمات المفتاحية. يستخدم ExifTool خلف الكواليس، لذا تُكتَب البيانات الوصفية في مكانها دون إعادة ترميز البكسلات، مع الحفاظ على جودة الصورة الكاملة.

## نقاط نهاية الـ API {#api-endpoints}

### تعديل البيانات الوصفية {#edit-metadata-1}

`POST /api/v1/tools/image/edit-metadata`

يكتب حقول البيانات الوصفية إلى الصورة ويعيد الملف المعدّل.

### فحص البيانات الوصفية {#inspect-metadata}

`POST /api/v1/tools/image/edit-metadata/inspect`

يعيد البيانات الوصفية الكاملة من الصورة عبر ExifTool بصيغة JSON. لا يعدّل الصورة.

## المعاملات (التعديل) {#parameters-edit}

| المعامل | النوع | مطلوب | الافتراضي | الوصف |
|-----------|------|----------|---------|-------------|
| title | string | لا | - | عنوان الصورة (XMP/EXIF) |
| author | string | لا | - | اسم المؤلف |
| artist | string | لا | - | اسم الفنان (وسم EXIF Artist) |
| copyright | string | لا | - | إشعار حقوق النشر |
| imageDescription | string | لا | - | وصف الصورة (EXIF) |
| software | string | لا | - | وسم البرنامج |
| dateTime | string | لا | - | قيمة EXIF DateTime |
| dateTimeOriginal | string | لا | - | قيمة EXIF DateTimeOriginal |
| setAllDates | string | لا | - | تعيين جميع حقول التاريخ دفعة واحدة |
| dateShift | string | لا | - | إزاحة جميع التواريخ بمقدار محدد (الصيغة: `+HH:MM` أو `-HH:MM`) |
| clearGps | boolean | لا | `false` | إزالة جميع بيانات GPS |
| gpsLatitude | number | لا | - | تعيين خط عرض GPS (-90 إلى 90) |
| gpsLongitude | number | لا | - | تعيين خط طول GPS (-180 إلى 180) |
| gpsAltitude | number | لا | - | تعيين ارتفاع GPS بالأمتار |
| keywords | string[] | لا | - | الكلمات المفتاحية/الوسوم المراد إضافتها أو تعيينها |
| keywordsMode | string | لا | `"add"` | كيفية التعامل مع الكلمات المفتاحية: `add` (إلحاق) أو `set` (استبدال) |
| fieldsToRemove | string[] | لا | `[]` | قائمة بأسماء حقول بيانات وصفية محددة لإزالتها |
| iptcTitle | string | لا | - | IPTC Object Name |
| iptcHeadline | string | لا | - | IPTC Headline |
| iptcCity | string | لا | - | IPTC City |
| iptcState | string | لا | - | IPTC Province/State |
| iptcCountry | string | لا | - | IPTC Country |

## مثال على الطلب {#example-request}

تعيين المؤلف وحقوق النشر:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/edit-metadata \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"author": "Jane Smith", "copyright": "2024 Jane Smith"}'
```

تعيين إحداثيات GPS:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/edit-metadata \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"gpsLatitude": 48.8566, "gpsLongitude": 2.3522, "gpsAltitude": 35}'
```

إزالة GPS وإضافة كلمات مفتاحية:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/edit-metadata \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"clearGps": true, "keywords": ["landscape", "sunset"], "keywordsMode": "add"}'
```

فحص البيانات الوصفية:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/edit-metadata/inspect \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg"
```

## مثال على الاستجابة (التعديل) {#example-response-edit}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 2452000
}
```

## ملاحظات {#notes}

- تتطلب هذه الأداة تثبيت ExifTool على الخادم. وهو مضمّن في صورة Docker.
- تُكتَب البيانات الوصفية في مكانها، لذا لا يحدث أي إعادة ترميز للبكسلات. تغيّر حجم الملف ضئيل (فقط بايتات البيانات الوصفية).
- يُزيح المُعامِل `dateShift` جميع حقول التاريخ بالمقدار المحدد، وهو مفيد لتصحيح أخطاء المنطقة الزمنية (مثل `+02:00` أو `-05:30`).
- إذا لم تُطلَب أي تغييرات (جميع المُعامِلات محذوفة أو فارغة)، يُعاد الملف الأصلي دون تغيير.
- الصيغ المدعومة: JPEG وPNG وWebP وAVIF وTIFF وGIF وHEIC/HEIF.
- للصيغ غير القابلة للمعاينة في المتصفح (HEIF وTIFF)، تتضمن الاستجابة حقل `previewUrl` مع معاينة WebP.
