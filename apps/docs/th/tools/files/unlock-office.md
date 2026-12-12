---
description: "ลบการป้องกันชีตและสมุดงานออกจากไฟล์ Office หรือถอดรหัสไฟล์ด้วยรหัสผ่านที่ทราบ"
i18n_source_hash: bcf4e9fd1c0a
i18n_provenance: machine
i18n_output_hash: edd8601a033e
i18n_hash_version: 2
---

# ปลดล็อกไฟล์ Office {#unlock-office}

ลบการป้องกันชีตและสมุดงานออกจากไฟล์ Excel หรือถอดรหัสไฟล์ .xlsx, .docx หรือ .pptx เมื่อทราบรหัสผ่าน

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/files/unlock-office`

รับข้อมูลแบบฟอร์ม multipart พร้อมไฟล์ Office และฟิลด์ JSON `settings`

## Parameters {#parameters}

| พารามิเตอร์ | ชนิด | จำเป็น | ค่าเริ่มต้น | คำอธิบาย |
|-----------|------|----------|---------|-------------|
| password | string | No | - | รหัสผ่านสำหรับถอดรหัสไฟล์ที่เข้ารหัส (1-256 ตัวอักษร) |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/unlock-office \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@budget.xlsx" \
  -F 'settings={}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/budget_unlocked.xlsx",
  "originalSize": 18200,
  "processedSize": 18140
}
```

## Notes {#notes}

- การป้องกันชีตและสมุดงานไม่ใช่การเข้ารหัส เว้นรหัสผ่านว่างไว้เพื่อลบการป้องกันโดยไม่ต้องใช้รหัสผ่าน
- สำหรับไฟล์ที่เข้ารหัสด้วยรหัสผ่านสำหรับเปิด ให้ใส่รหัสผ่านนั้นในฟิลด์การตั้งค่า
- ระบบจะลบเฉพาะองค์ประกอบการป้องกันเท่านั้น ค่าเซลล์ สูตร สไตล์ และความสัมพันธ์ยังคงเดิม
- รหัสผ่านผิดจะส่งคืนข้อผิดพลาด 400 และไม่สร้างไฟล์ผลลัพธ์
- ไฟล์ .xls, .doc และ .ppt แบบเก่าใช้รูปแบบไบนารีอื่นและยังไม่รองรับ
