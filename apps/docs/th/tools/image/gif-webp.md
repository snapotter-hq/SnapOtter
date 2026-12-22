---
description: "แปลง GIF เคลื่อนไหวเป็น WebP และในทางกลับกัน โดยรักษาทุกเฟรมไว้"
i18n_source_hash: 20946e5001cb
i18n_provenance: human
i18n_output_hash: b7b263942cab
---

# ตัวแปลง GIF/WebP {#gif-webp-converter}

แปลงไฟล์ GIF เคลื่อนไหวเป็น WebP และในทางกลับกัน โดยรักษาทุกเฟรมและจังหวะเวลาของภาพเคลื่อนไหว ภาพเคลื่อนไหว WebP โดยทั่วไปมีขนาดเล็กกว่า GIF ที่เทียบเท่ากันประมาณ 25-35%

## เอนด์พอยต์ API {#api-endpoint}

`POST /api/v1/tools/image/gif-webp`

รับข้อมูลแบบ multipart form data ที่มีไฟล์ GIF หรือ WebP และฟิลด์ JSON `settings`

## พารามิเตอร์ {#parameters}

| พารามิเตอร์ | ชนิด | จำเป็น | ค่าเริ่มต้น | คำอธิบาย |
|-----------|------|----------|---------|-------------|
| quality | integer | ไม่ | `80` | คุณภาพผลลัพธ์สำหรับการเข้ารหัส WebP (1-100) |
| lossless | boolean | ไม่ | `false` | ใช้การบีบอัด WebP แบบ lossless |
| resizePercent | integer | ไม่ | `100` | ปรับสัดส่วนผลลัพธ์ตามเปอร์เซ็นต์ (10-100) |

## ตัวอย่างคำขอ {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/gif-webp \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@animation.gif" \
  -F 'settings={"quality": 85, "resizePercent": 50}'
```

## ตัวอย่างการตอบกลับ {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/animation.webp",
  "originalSize": 3500000,
  "processedSize": 2200000
}
```

## หมายเหตุ {#notes}

- รับเฉพาะไฟล์ `.gif` และ `.webp` เท่านั้น เครื่องมือนี้ไม่รองรับรูปแบบภาพอื่นๆ
- ทิศทางการแปลงเป็นแบบอัตโนมัติ: อินพุต GIF ผลิตเอาต์พุต WebP และอินพุต WebP ผลิตเอาต์พุต GIF
- ตัวเลือก `quality` และ `lossless` ใช้ได้เฉพาะเมื่อเข้ารหัสเป็น WebP เมื่อแปลงเป็น GIF ผลลัพธ์จะใช้จานสี GIF มาตรฐาน
- ใช้ `resizePercent` เพื่อลดขนาด (และขนาดไฟล์) ของภาพเคลื่อนไหวขนาดใหญ่
