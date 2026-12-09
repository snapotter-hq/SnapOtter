---
description: "CSV, TSV या Excel डेटा को SQL CREATE TABLE और INSERT कथनों में बदलें।"
i18n_source_hash: 805ee81aab83
i18n_provenance: human
i18n_output_hash: 5d92920b659a
i18n_hash_version: 2
---

# CSV / Excel से SQL {#csv-to-sql}

CSV, TSV या Excel वर्कशीट को सीधे चलाए जा सकने वाले SQL में बदलें। आउटपुट में CREATE TABLE कथन (वैकल्पिक) और बैच में INSERT कथन होते हैं, जो PostgreSQL, MySQL या SQLite के लिए कोट किए जाते हैं।

## API एंडपॉइंट {#api-endpoint}

`POST /api/v1/tools/files/csv-to-sql`

एक स्प्रेडशीट और वैकल्पिक JSON settings स्ट्रिंग के साथ multipart फ़ॉर्म डेटा स्वीकार करता है।

## पैरामीटर {#parameters}

| पैरामीटर | प्रकार | डिफ़ॉल्ट | विवरण |
|-----------|------|---------|-------------|
| `tableName` | string | `"data"` | बनाई और भरी जाने वाली तालिका |
| `dialect` | string | `"postgres"` | postgres, mysql या sqlite |
| `createTable` | boolean | `true` | CREATE TABLE कथन जारी करें |
| `rowsPerInsert` | integer | `100` | प्रति INSERT पंक्तियाँ (1-1000) |
| `sheet` | integer | `1` | XLSX इनपुट के लिए वर्कशीट नंबर |

## उदाहरण अनुरोध {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/csv-to-sql \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@people.csv" \
  -F 'settings={"tableName":"people","dialect":"postgres"}'
```

## उदाहरण आउटपुट {#example-output}

```sql
CREATE TABLE "people" (
  "id" INTEGER,
  "name" TEXT
);

INSERT INTO "people" ("id", "name") VALUES
  (1, 'Ada'),
  (2, 'O''Brien');
```

## नोट्स {#notes}

- .csv, .tsv और .xlsx स्वीकार करता है। वर्कबुक के लिए sheet वर्कशीट चुनता है।
- PostgreSQL और SQLite में पहचानकर्ताओं को " से और MySQL में बैकटिक से कोट किया जाता है। नाम में मौजूद कोट दोगुना हो जाता है।
- मानों में सिंगल कोट दोगुने किए जाते हैं। MySQL बैकस्लैश को भी एस्केप करता है और NUL बाइट को \0 के रूप में लिखता है। PostgreSQL और SQLite टेक्स्ट में NUL संग्रहीत नहीं कर सकते, इसलिए ऐसी फ़ाइल अस्वीकार की जाती है।
- प्रकार का अनुमान रूढ़िवादी रहता है: INTEGER या BIGINT केवल तब जब हर मान पूर्णांक हो, दशमलव के लिए NUMERIC, ISO तिथियों के लिए DATE या TIMESTAMP, अन्यथा TEXT।
- खाली सेल NULL बनते हैं, Excel तिथियाँ अनुमान से पहले ISO 8601 टाइमस्टैम्प बनती हैं, और डुप्लिकेट कॉलम हेडर अस्वीकार किए जाते हैं।
