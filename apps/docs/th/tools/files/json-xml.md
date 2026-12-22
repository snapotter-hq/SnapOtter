---
description: "แปลงระหว่าง JSON และ XML ทั้งสองทิศทาง"
i18n_source_hash: b3a6ded0c64a
i18n_provenance: human
i18n_output_hash: 94ec70ff1201
---

# JSON เป็น XML {#json-to-xml}

แปลงระหว่างรูปแบบ JSON และ XML ทั้งสองทิศทาง อัปโหลดไฟล์ JSON เพื่อรับ XML หรืออัปโหลดไฟล์ XML เพื่อรับ JSON

## เอนด์พอยต์ API {#api-endpoint}

`POST /api/v1/tools/files/json-xml`

รับข้อมูล multipart form ที่มีไฟล์ JSON หรือ XML และฟิลด์ JSON `settings`

## พารามิเตอร์ {#parameters}

| พารามิเตอร์ | ชนิด | จำเป็น | ค่าเริ่มต้น | คำอธิบาย |
|-----------|------|----------|---------|-------------|
| pretty | boolean | ไม่ | `true` | จัดรูปแบบผลลัพธ์ให้อ่านง่ายพร้อมการเยื้อง |

## ตัวอย่างคำขอ {#example-request}

JSON to XML:

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/json-xml \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@config.json" \
  -F 'settings={"pretty": true}'
```

XML to JSON:

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/json-xml \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@config.xml" \
  -F 'settings={"pretty": true}'
```

## ตัวอย่างการตอบกลับ {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/config.xml",
  "originalSize": 850,
  "processedSize": 1200
}
```

## หมายเหตุ {#notes}

- ทิศทางการแปลงถูกตรวจจับโดยอัตโนมัติจากนามสกุลไฟล์อินพุต: `.json` ให้ผลเป็น `.xml` และ `.xml` ให้ผลเป็น `.json`
- พารามิเตอร์ `pretty` ใช้กับทั้งสองทิศทาง เมื่อ `false` ผลลัพธ์จะกะทัดรัดโดยไม่มีการเยื้อง
- แอตทริบิวต์ XML และโครงสร้างที่ซ้อนกันจะถูกคงไว้ระหว่างการแปลงไปกลับเมื่อทำได้
