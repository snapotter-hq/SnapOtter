---
description: "แทนที่พื้นหลังรูปภาพด้วยสีทึบหรือไล่ระดับสีโดยใช้ AI"
i18n_source_hash: 9c7b9075583a
i18n_provenance: human
i18n_output_hash: 648e4be25a5a
i18n_hash_version: 2
---

# เปลี่ยนพื้นหลัง {#background-replace}

แทนที่พื้นหลังของรูปภาพด้วยสีทึบหรือไล่ระดับสี โมเดล AI จะตรวจจับวัตถุ, ลบพื้นหลังเดิม และวางวัตถุลงบนพื้นหลังที่คุณเลือก

## เอนด์พอยต์ API {#api-endpoint}

`POST /api/v1/tools/image/background-replace`

รับข้อมูลแบบ multipart form data พร้อมไฟล์รูปภาพและฟิลด์ JSON `settings`

## พารามิเตอร์ {#parameters}

| พารามิเตอร์ | ชนิด | จำเป็น | ค่าเริ่มต้น | คำอธิบาย |
|-----------|------|----------|---------|-------------|
| backgroundType | string | ไม่ | `"color"` | โหมดพื้นหลัง: `color` หรือ `gradient` |
| color | string | ไม่ | `"#ffffff"` | สีพื้นหลังแบบ hex (เมื่อ backgroundType เป็น `color`) |
| gradientColor1 | string | ไม่ | - | สีไล่ระดับแบบ hex สีแรก |
| gradientColor2 | string | ไม่ | - | สีไล่ระดับแบบ hex สีที่สอง |
| gradientAngle | integer | ไม่ | `180` | มุมไล่ระดับสีเป็นองศา (0-360) |
| feather | integer | ไม่ | `0` | รัศมีการเบลอขอบ (0-20) |
| format | string | ไม่ | `"png"` | รูปแบบเอาต์พุต: `png` หรือ `webp` |

## ตัวอย่างคำขอ {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/background-replace \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"backgroundType": "color", "color": "#2563eb", "feather": 2}'
```

## ตัวอย่างการตอบกลับ {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

ติดตามความคืบหน้าผ่าน SSE ที่ `GET /api/v1/jobs/{jobId}/progress` เมื่องานเสร็จสมบูรณ์ สตรีม SSE จะปล่อยเหตุการณ์ `completed` พร้อม URL สำหรับดาวน์โหลด

## หมายเหตุ {#notes}

- นี่เป็นเครื่องมือที่ขับเคลื่อนด้วย AI ซึ่งส่งคืน `202 Accepted` และประมวลผลแบบอะซิงโครนัส เชื่อมต่อกับเอนด์พอยต์ SSE เพื่อรับการอัปเดตความคืบหน้าและผลลัพธ์สุดท้าย
- ต้องติดตั้งชุดฟีเจอร์ **background-removal** ส่งคืน `409` หากไม่มีชุดนี้
- อินพุต HEIC, RAW, PSD และ SVG จะถูกถอดรหัสอัตโนมัติก่อนประมวลผล
- เอาต์พุตเริ่มต้นเป็น PNG เพื่อรักษาความโปร่งใสรอบ ๆ วัตถุ
