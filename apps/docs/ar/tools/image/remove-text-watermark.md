---
description: "إزالة العلامات المائية النصية من الصور تلقائيًا، من مناطق محددة تُحفظ كإعداد مسبق أو باكتشاف النص عبر OCR، ثم ملء الفراغ بالطلاء التصحيحي LaMa."
i18n_source_hash: 3d32ce063caa
i18n_provenance: human
i18n_output_hash: 326d4a92af99
i18n_hash_version: 2
---

# إزالة العلامة المائية النصية {#remove-text-watermark}

تبني القناع نيابةً عنك وتملأه بالطلاء التصحيحي LaMa نفسه الذي تستخدمه أداة محو الكائنات. لا حاجة إلى الرسم يدويًا، لذا تعمل على دفعة كاملة وعبر API.

هناك طريقتان لتحديد موضع العلامة المائية، ويمكن الجمع بينهما:

- **مناطق ثابتة.** مستطيل يُعطى ككسور من الصورة، مثل الركن الأيمن السفلي. تتكيف المنطقة نفسها مع كل أحجام الصور، فيكفي إعداد مسبق واحد لمورّد تظهر علامته المائية دائمًا في المكان نفسه.
- **الاكتشاف.** يعثر OCR على النص ويُمحى ذلك النص وحده. عند تحديد مناطق يبقى الاكتشاف داخلها، فلا يمس ملصقات المنتج في أماكن أخرى من الإطار.

## نقطة نهاية API {#api-endpoint}

`POST /api/v1/tools/image/remove-text-watermark`

**المعالجة:** غير متزامنة (تُعيد 202، استعلِم من `/api/v1/jobs/{jobId}/progress` عن الحالة عبر SSE)

**حزمة النموذج:** `object-eraser-colorize` (1-2 غيغابايت)، مطلوبة. يحتاج كاشفا `balanced` و`best` أيضًا إلى حزمة `ocr`. أما كاشف `fast` فيستخدم Tesseract المضمّن في الصورة.

## المعاملات {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| file | file | Yes | - | ملف الصورة (multipart) |
| regions | array | No | `[]` | حتى 8 مستطيلات `{x, y, width, height}`، كل قيمة كسر من 0 إلى 1 من الصورة، يُقاس من أعلى اليسار. مطلوبة ما لم يكن `detect` مفعّلًا |
| detect | boolean | No | `false` | `false` يمحو المناطق كما رُسمت. `true` يعثر على النص عبر OCR ويمحوه وحده، داخل المناطق إن وُجدت |
| sensitivity | integer | No | `50` | 0-100. كلما ارتفعت مُحي أيضًا النص الذي يقل يقين الكاشف منه. تنطبق على كاشف `fast` الذي يبلغ عن درجة ثقة لكل كلمة |
| padding | integer | No | `20` | 0-100. نسبة مئوية من ارتفاع كل مربع نص تُضاف على كل جانب قبل المحو، لتغطية الحواف الناعمة والتنعيم |
| detector | string | No | `"fast"` | `fast` أو `balanced` أو `best` |
| language | string | No | `"en"` | `auto`، `en`، `de`، `fr`، `es`، `zh`، `ja`، `ko` أو `ar`. يدعم `fast` اللغات `en`، `de`، `fr`، `es`، `zh` و`ja` |
| outputFormat | string | No | `"png"` | `png` أو `jpeg` أو `webp` أو `avif` |
| quality | integer | No | `95` | جودة الإخراج لصيغ `jpeg` و`webp` و`avif` (1-100). صيغة PNG دائمًا بلا فقدان |

## مثال على الطلب {#example-request}

علامة مائية ثابتة في الركن الأيمن السفلي من كل صورة:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/remove-text-watermark \
  -F "file=@product.jpg" \
  -F 'settings={"regions":[{"x":0.6,"y":0.85,"width":0.4,"height":0.15}],"outputFormat":"jpeg"}'
```

الاكتشاف مقصورًا على الشريط السفلي:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/remove-text-watermark \
  -F "file=@product.jpg" \
  -F 'settings={"detect":true,"sensitivity":70,"regions":[{"x":0,"y":0.8,"width":1,"height":0.2}]}'
```

## الاستجابة {#response}

### الاستجابة الأولية (202 Accepted) {#initial-response-202-accepted}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

### النتيجة النهائية (عبر SSE) {#final-result-via-sse}

```json
{
  "phase": "complete",
  "percent": 100,
  "result": {
    "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "downloadUrl": "/api/v1/download/{jobId}/product_erased.jpg",
    "originalSize": 1800000,
    "processedSize": 640000
  }
}
```

## الإعدادات المسبقة والدفعات {#presets-and-batches}

في صفحة الأداة، يحفظ **الإعدادات المسبقة** المناطق وكل إعداد آخر تحت اسم. ولأن المناطق كسور من الصورة، يناسب الإعداد المسبق المُنشأ على صورة واحدة أي حجم آخر. أضف عدة ملفات لتشغيلها كدفعة، أو استدعِ نقطة النهاية مرة لكل ملف من سير عمل مثل n8n.

## ملاحظات {#notes}

- تتطلب حزمة الميزات **object-eraser-colorize**. تُعيد `409` بالرمز `FEATURE_NOT_INSTALLED` إذا لم تكن مثبتة. يُعيد `balanced` و`best` الرمز `503` عند غياب حزمة OCR.
- عندما لا يعثر الاكتشاف على نص، تعود الصورة دون تغيير مع `warning` في النتيجة.
- يُعدّ المربع المكتشف داخل المنطقة عندما يقع نصف مساحته على الأقل فيها. والكلمة التي تتجاوز حافة المنطقة تُحتسب إذا وقع معظمها داخلها.
- يقرأ الاكتشاف الصورة كلها مرة واحدة ثم يرشّح حسب المنطقة. قد يفوت OCR العلامات المائية الباهتة جدًا أو شديدة الزخرفة، لذا اخفض عتبة الحساسية (ارفع `sensitivity`) أو استخدم مناطق ثابتة لها.
- ملفات GIF وWebP وAPNG المتحركة وملفات TIFF متعددة الصفحات تُرفض مع `400` والرمز `MULTI_FRAME_UNSUPPORTED`. قسّم الملف إلى صور منفصلة أولًا.
- تستخدم الطلاء التصحيحي السريع LaMa. لا يتوفر هنا وضع الانتشار عالي الجودة الموجود في محو الكائنات.
