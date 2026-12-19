---
description: "حوّل بيانات CSV أو TSV أو Excel إلى عبارات SQL من نوع CREATE TABLE وINSERT."
i18n_source_hash: 805ee81aab83
i18n_provenance: human
i18n_output_hash: 780ddeed7f95
i18n_hash_version: 2
---

# CSV / Excel إلى SQL {#csv-to-sql}

حوّل ورقة CSV أو TSV أو Excel إلى SQL يمكنك تنفيذه مباشرة. يحتوي الناتج على عبارة CREATE TABLE (اختيارية) وعبارات INSERT مجمّعة، مقتبسة لـ PostgreSQL أو MySQL أو SQLite.

## نقطة نهاية API {#api-endpoint}

`POST /api/v1/tools/files/csv-to-sql`

يقبل بيانات نموذج multipart مع جدول بيانات واحد وسلسلة JSON اختيارية باسم settings.

## المعاملات {#parameters}

| المعامل | النوع | الافتراضي | الوصف |
|-----------|------|---------|-------------|
| `tableName` | string | `"data"` | الجدول المراد إنشاؤه والإدراج فيه |
| `dialect` | string | `"postgres"` | postgres أو mysql أو sqlite |
| `createTable` | boolean | `true` | إصدار عبارة CREATE TABLE |
| `rowsPerInsert` | integer | `100` | عدد الصفوف في كل INSERT (1-1000) |
| `sheet` | integer | `1` | رقم ورقة العمل لمدخلات XLSX |

## مثال على الطلب {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/csv-to-sql \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@people.csv" \
  -F 'settings={"tableName":"people","dialect":"postgres"}'
```

## مثال على الناتج {#example-output}

```sql
CREATE TABLE "people" (
  "id" INTEGER,
  "name" TEXT
);

INSERT INTO "people" ("id", "name") VALUES
  (1, 'Ada'),
  (2, 'O''Brien');
```

## ملاحظات {#notes}

- يقبل .csv و.tsv و.xlsx. بالنسبة لملف عمل، يحدد sheet ورقة العمل.
- تُقتبس الأسماء بعلامة " لـ PostgreSQL وSQLite، أو بعلامة backtick لـ MySQL. وتُضاعف علامة الاقتباس إذا وردت داخل الاسم.
- تُضاعف علامات الاقتباس المفردة في القيم. كما يهرب MySQL الشرطة العكسية ويكتب بايت NUL على هيئة \0. لا يمكن لـ PostgreSQL وSQLite تخزين NUL في النص، لذا يُرفض الملف الذي يحتوي عليه.
- يبقى استنتاج الأنواع متحفظاً: INTEGER أو BIGINT فقط عندما تكون كل قيمة عدداً صحيحاً، وNUMERIC للأعداد العشرية، وDATE أو TIMESTAMP للتواريخ بصيغة ISO، وTEXT فيما عدا ذلك.
- تصبح الخلايا الفارغة NULL، وتتحول تواريخ Excel إلى طوابع زمنية ISO 8601 قبل الاستنتاج، وتُرفض رؤوس الأعمدة المكررة.
