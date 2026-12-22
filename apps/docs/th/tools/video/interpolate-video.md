---
description: "เพิ่มอัตราเฟรมของวิดีโอด้วยการสร้างเฟรมคั่นกลางใหม่"
i18n_source_hash: 2c574cf3a950
i18n_provenance: machine
i18n_output_hash: d5e957a3b82f
i18n_hash_version: 2
---

# แทรกเฟรมวิดีโอ {#interpolate-video}

เพิ่มอัตราเฟรมของวิดีโอด้วยการสร้างเฟรมคั่นกลางพร้อมประมาณการเคลื่อนไหว คลิป 30 fps กลายเป็น 60 fps จริงแทนการทำซ้ำทุกเฟรม ใช้ CPU หนักและช้ากว่าการ[เปลี่ยน FPS](/th/tools/video/change-fps) มาก

## เอนด์พอยต์ API {#api-endpoint}

`POST /api/v1/tools/video/interpolate-video`

รับข้อมูล multipart พร้อมไฟล์วิดีโอและฟิลด์ JSON `settings`

## พารามิเตอร์ {#parameters}

| พารามิเตอร์ | ชนิด | จำเป็น | ค่าเริ่มต้น | คำอธิบาย |
|-----------|------|----------|---------|-------------|
| mode | string | ไม่ | `fps` | `fps` กำหนดอัตราเป้าหมายแบบสัมบูรณ์ `multiplier` คูณอัตราต้นฉบับ |
| fps | number | ไม่ | `60` | อัตราเฟรมเป้าหมาย (1-240) ใช้เมื่อ `mode` เป็น `fps` |
| multiplier | number | ไม่ | `2` | ตัวคูณอัตราเฟรมต้นฉบับ `2` หรือ `4` ใช้เมื่อ `mode` เป็น `multiplier` |
| quality | string | ไม่ | `standard` | `standard` หรือ `high` `high` ขยายการค้นหาการเคลื่อนไหวและใช้ CPU มากขึ้นชัดเจน |

## ตัวอย่างคำขอ {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/interpolate-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"mode": "multiplier", "multiplier": 2}'
```

## ตัวอย่างการตอบกลับ {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip_interpolated.mp4",
  "originalSize": 12500000,
  "processedSize": 18400000
}
```

## หมายเหตุ {#notes}

- ผลลัพธ์คงคอนเทนเนอร์และเสียงของต้นฉบับ แทร็กเสียงถูกคัดลอก ความยาวและการซิงก์จึงไม่เปลี่ยน
- การประมาณการเคลื่อนไหวมีปัญหาเมื่อมีสิ่งบังหรือตัดฉากเร็ว ซึ่งอาจทำให้ขอบเบลอ คุณภาพ `high` ค้นกว้างขึ้นแต่ไม่ได้กำจัดปัญหานี้
- ตัวคูณต้องอ่านอัตราเฟรมต้นฉบับได้ ไฟล์ที่ไม่มีอัตราหรือมีอัตรา `0/0` จะตอบ 400 และขออัตราเป้าหมายแทน
- เครื่องมือนี้ทำงานเป็นงานยาว คลิป 1080p ยาวสิบนาทีที่เป้าหมาย 2x อาจใช้เวลาหลายนาที
