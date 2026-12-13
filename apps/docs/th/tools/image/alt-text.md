---
description: "สร้างข้อความแทนรูปหนึ่งประโยคด้วยโมเดล BLIP ภายในเครื่อง"
i18n_source_hash: 6f7fa36535d1
i18n_provenance: machine
i18n_output_hash: 262bfe3ea577
i18n_hash_version: 2
---

# ข้อความแทนรูปด้วย AI {#ai-alt-text}

อธิบายรูปภาพหนึ่งประโยคที่วางในแอตทริบิวต์ `alt` ได้ คำอธิบายทำงานบนเซิร์ฟเวอร์ของคุณด้วยโมเดล Salesforce BLIP ภายในเครื่อง รูปภาพจึงไม่ออกจากเครือข่าย

## ปลายทาง API {#api-endpoint}

`POST /api/v1/tools/image/alt-text`

รับข้อมูลฟอร์ม multipart พร้อมรูปภาพหนึ่งไฟล์และสตริง JSON `settings` ที่ไม่บังคับ

## พารามิเตอร์ {#parameters}

| การตั้งค่า | ค่า | ค่าเริ่มต้น | ผล |
|------------|-----|-------------|-----|
| `length` | `short`, `medium`, `detailed` | `short` | จำกัดคำอธิบายไว้ประมาณ 80, 140 หรือ 220 ตัวอักษร |
| `style` | `neutral`, `descriptive` | `neutral` | แบบเป็นกลางให้คำอธิบายเรียบง่าย แบบบรรยายขอฉากที่ครบถ้วนกว่า |

## ตัวอย่างคำขอ {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/alt-text \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"length":"short","style":"neutral"}'
```

## สิ่งที่คุณได้รับ {#what-you-get-back}

ผลลัพธ์เป็นไฟล์ `.txt` ข้อความธรรมดาที่มีคำอธิบาย ผลของงานยังมีฟิลด์ `caption`, `length`, `style` และ `truncated`

## หมายเหตุ {#notes}

- คำอธิบายสร้างโดยโมเดล ตรวจทานและแก้ไขข้อความก่อนเผยแพร่
- ต้องใช้ชุดฟีเจอร์ `blip-image-captioning` หากไม่มี เส้นทางจะตอบ `409 FEATURE_NOT_INSTALLED`
- คำขอแรกจะโหลดโมเดลและอาจใช้เวลานานกว่า
- รูปภาพเคลื่อนไหวจะอธิบายจากเฟรมแรก
