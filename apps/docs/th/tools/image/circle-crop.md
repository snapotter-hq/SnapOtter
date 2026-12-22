---
description: "ครอบตัดรูปภาพเป็นวงกลมที่อยู่กึ่งกลางพร้อมมุมโปร่งใส"
i18n_source_hash: 790a646f9af2
i18n_provenance: human
i18n_output_hash: b568dc042374
i18n_hash_version: 2
---

# ครอปวงกลม {#circle-crop}

ครอบตัดรูปภาพเป็นวงกลมที่อยู่กึ่งกลางพร้อมมุมโปร่งใส รองรับการปรับซูม, ระยะเยื้อง, ขอบ และขนาดเอาต์พุต

## เอนด์พอยต์ API {#api-endpoint}

`POST /api/v1/tools/image/circle-crop`

รับข้อมูลแบบ multipart form data พร้อมไฟล์รูปภาพและฟิลด์ JSON `settings`

## พารามิเตอร์ {#parameters}

| พารามิเตอร์ | ชนิด | จำเป็น | ค่าเริ่มต้น | คำอธิบาย |
|-----------|------|----------|---------|-------------|
| zoom | number | ไม่ | `1` | ปัจจัยการซูม (1-5); ค่าที่สูงกว่าจะครอบตัดแน่นขึ้น |
| offsetX | number | ไม่ | `0.5` | ตำแหน่งกึ่งกลางแนวนอน (0-1) |
| offsetY | number | ไม่ | `0.5` | ตำแหน่งกึ่งกลางแนวตั้ง (0-1) |
| borderWidth | integer | ไม่ | `0` | ความกว้างของขอบเป็นพิกเซล (0-200) |
| borderColor | string | ไม่ | `"#ffffff"` | สีขอบเป็น hex |
| background | string | ไม่ | `"transparent"` | การเติมมุม: `"transparent"` หรือสี hex |
| outputSize | integer | ไม่ | - | มิติสี่เหลี่ยมจัตุรัสสุดท้ายเป็นพิกเซล (16-16383) เอาต์พุตยังถูกจำกัดด้วยขีดจำกัดพิกเซลของเอาต์พุต |

## ตัวอย่างคำขอ {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/circle-crop \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"zoom": 1.2, "borderWidth": 4, "borderColor": "#333333"}'
```

## ตัวอย่างการตอบกลับ {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo_circle.png",
  "originalSize": 2450000,
  "processedSize": 185000
}
```

## หมายเหตุ {#notes}

- เอาต์พุตจะเป็น PNG (`_circle.png`) สำหรับภาพนิ่ง และ WebP แบบเคลื่อนไหว (`_circle.webp`) สำหรับอินพุตที่มีหลายเฟรม ทั้งสองรูปแบบรักษาอัลฟา 8 บิตสำหรับมุมโปร่งใส ขณะที่ WebP ยังคงทุกเฟรมของภาพเคลื่อนไหวไว้ด้วย (นามสกุลไฟล์จะเปลี่ยนตามจำนวนเฟรมของอินพุต)
- วงกลมถูกจารึกภายในมิติที่สั้นกว่าของรูปภาพ ใช้ `zoom` เพื่อครอบตัดแน่นขึ้น และ `offsetX`/`offsetY` เพื่อเลื่อนพื้นที่ที่มองเห็น
- เมื่อระบุ `outputSize` ผลลัพธ์จะถูกปรับขนาดเป็นมิติสี่เหลี่ยมจัตุรัสนั้นหลังการครอบตัด
- อินพุต HEIC, RAW, PSD และ SVG จะถูกถอดรหัสอัตโนมัติก่อนประมวลผล
