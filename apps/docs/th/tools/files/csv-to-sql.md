---
description: "แปลงข้อมูล CSV, TSV หรือ Excel เป็นคำสั่ง SQL CREATE TABLE และ INSERT"
i18n_source_hash: 805ee81aab83
i18n_provenance: human
i18n_output_hash: b25fdc1bb5e2
i18n_hash_version: 2
---

# CSV / Excel เป็น SQL {#csv-to-sql}

แปลงเวิร์กชีต CSV, TSV หรือ Excel เป็น SQL ที่รันได้ทันที ผลลัพธ์มีคำสั่ง CREATE TABLE (ไม่บังคับ) และคำสั่ง INSERT ที่แบ่งชุด พร้อมใส่เครื่องหมายคำพูดสำหรับ PostgreSQL, MySQL หรือ SQLite

## ปลายทาง API {#api-endpoint}

`POST /api/v1/tools/files/csv-to-sql`

รับข้อมูลฟอร์ม multipart พร้อมสเปรดชีตหนึ่งไฟล์และสตริง JSON settings ที่ไม่บังคับ

## พารามิเตอร์ {#parameters}

| พารามิเตอร์ | ประเภท | ค่าเริ่มต้น | คำอธิบาย |
|-----------|------|---------|-------------|
| `tableName` | string | `"data"` | ตารางที่ต้องการสร้างและใส่ข้อมูล |
| `dialect` | string | `"postgres"` | postgres, mysql หรือ sqlite |
| `createTable` | boolean | `true` | สร้างคำสั่ง CREATE TABLE |
| `rowsPerInsert` | integer | `100` | จำนวนแถวต่อ INSERT (1-1000) |
| `sheet` | integer | `1` | หมายเลขเวิร์กชีตสำหรับอินพุต XLSX |

## ตัวอย่างคำขอ {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/csv-to-sql \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@people.csv" \
  -F 'settings={"tableName":"people","dialect":"postgres"}'
```

## ตัวอย่างผลลัพธ์ {#example-output}

```sql
CREATE TABLE "people" (
  "id" INTEGER,
  "name" TEXT
);

INSERT INTO "people" ("id", "name") VALUES
  (1, 'Ada'),
  (2, 'O''Brien');
```

## หมายเหตุ {#notes}

- รองรับ .csv, .tsv และ .xlsx สำหรับสมุดงาน sheet จะเลือกเวิร์กชีต
- ชื่อจะถูกใส่เครื่องหมายคำพูดด้วย " สำหรับ PostgreSQL และ SQLite หรือแบ็กทิกสำหรับ MySQL และเครื่องหมายคำพูดในชื่อจะถูกเขียนซ้ำ
- เครื่องหมายคำพูดเดี่ยวในค่าจะถูกเขียนซ้ำ MySQL ยัง escape แบ็กสแลชและเขียนไบต์ NUL เป็น \0 ส่วน PostgreSQL และ SQLite เก็บ NUL ในข้อความไม่ได้ ไฟล์ที่มี NUL จึงถูกปฏิเสธ
- การอนุมานประเภทเป็นแบบระมัดระวัง ใช้ INTEGER หรือ BIGINT เมื่อทุกค่าเป็นจำนวนเต็ม ใช้ NUMERIC สำหรับทศนิยม ใช้ DATE หรือ TIMESTAMP สำหรับวันที่ ISO และใช้ TEXT ในกรณีอื่น
- เซลล์ว่างกลายเป็น NULL วันที่ Excel กลายเป็นเวลาประทับ ISO 8601 ก่อนการอนุมาน และหัวคอลัมน์ซ้ำจะถูกปฏิเสธ
