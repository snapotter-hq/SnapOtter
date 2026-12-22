---
description: "ครอปลายเซ็นให้เหลือเฉพาะหมึก กำหนดกรอบพิกเซลที่แน่นอน และคุมขนาดไฟล์ไม่ให้เกินเพดาน KB"
i18n_source_hash: 5fefbe282325
i18n_provenance: machine
i18n_output_hash: acd6489dff63
i18n_hash_version: 2
---

# ลายเซ็นสำหรับแบบฟอร์ม {#signature-for-forms}

แปลงภาพถ่ายหรือภาพสแกนลายเซ็นให้เป็นภาพที่สะอาดและมีขนาดถูกต้องสำหรับแบบฟอร์มออนไลน์ เครื่องมือจะใช้ค่าเกณฑ์แยกภาพสแกนเป็นหมึกกับกระดาษ ตัดขอบว่างออก จัดหมึกให้พอดีในกรอบที่คุณเลือก และบีบอัดผลลัพธ์ให้ต่ำกว่าเพดานขนาดไฟล์

## เอนด์พอยต์ API {#api-endpoint}

`POST /api/v1/tools/image/signature-for-forms`

รับข้อมูลแบบ multipart form data พร้อมไฟล์ภาพและฟิลด์ JSON `settings`

## พารามิเตอร์ {#parameters}

| พารามิเตอร์ | ชนิด | จำเป็น | ค่าเริ่มต้น | คำอธิบาย |
|-----------|------|----------|---------|-------------|
| width | integer | ไม่ | `140` | ความกว้างของกรอบลายเซ็นเป็นพิกเซล |
| height | integer | ไม่ | `60` | ความสูงของกรอบลายเซ็นเป็นพิกเซล |
| background | string | ไม่ | `"white"` | `white` คงพื้นหลังสีขาวทึบ ส่วน `transparent` คงเฉพาะหมึกและบังคับให้เอาต์พุตเป็น PNG |
| format | string | ไม่ | `"png"` | `png` หรือ `jpeg` พื้นหลังโปร่งใสจะคืน PNG เสมอ |
| maxSizeKb | number | ไม่ | `10` | ขนาดไฟล์สูงสุดที่เครื่องมือคืนได้ เป็น KB (1 KB = 1000 ไบต์) สูงสุด 10240 |
| threshold | integer | ไม่ | `180` | จุดตัดตั้งแต่ 1 ถึง 254 พิกเซลที่เข้มกว่าค่านี้นับเป็นหมึก |

### เครื่องมือนี้ทำอะไร {#what-the-tool-does}

- ทำให้ความโปร่งใสเป็นสีขาว แปลงภาพเป็นโทนสีเทา และใช้ค่าเกณฑ์ที่ `threshold`
- ค้นหากรอบหมึกและตัดกระดาษโดยรอบออก
- จัดหมึกที่ตัดแล้วให้พอดีในกรอบ `width` x `height` โดยไม่ยืดภาพ จึงรักษาสัดส่วนภาพไว้ พื้นที่ที่เหลือของกรอบเป็นสีขาวหรือโปร่งใส
- บีบอัดผลลัพธ์ให้ต่ำกว่า `maxSizeKb` โดยไม่ย่อกรอบ

## ตัวอย่างคำขอ {#example-request}

PNG โปร่งใสในกรอบ 140 x 60 ขนาดไม่เกิน 10 KB:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/signature-for-forms \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@signature-scan.jpg" \
  -F 'settings={"width": 140, "height": 60, "background": "transparent", "maxSizeKb": 10}'
```

## ตัวอย่างการตอบกลับ {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/signature-scan_signature.png",
  "originalSize": 1840000,
  "processedSize": 6800,
  "width": 140,
  "height": 60,
  "background": "transparent",
  "format": "png",
  "formatChanged": false,
  "maxSizeKb": 10,
  "byteSize": 6800,
  "trimmedTo": { "width": 812, "height": 304 }
}
```

- `trimmedTo` รายงานกรอบหมึกก่อนที่จะถูกจัดให้พอดีในเอาต์พุต
- `formatChanged` เป็น `true` เมื่อคำขอ JPEG ถูกเปลี่ยนเป็น PNG เพราะพื้นหลังโปร่งใส

## หมายเหตุ {#notes}

- หากไม่มีพิกเซลใดเข้มพอที่ `threshold` คำขอจะล้มเหลวด้วย `NO_SIGNATURE_INK` ให้เพิ่มค่าเกณฑ์หรืออัปโหลดภาพสแกนที่เข้มกว่า
- หากกรอบไม่สามารถต่ำกว่า `maxSizeKb` ได้โดยไม่ย่อ คำขอจะล้มเหลวด้วย `TARGET_SIZE_UNREACHABLE` ให้เพิ่ม `maxSizeKb` หรือใช้กรอบที่เล็กลง
- คำขอ `jpeg` ที่มี `background: "transparent"` จะคืน PNG และตั้ง `formatChanged` เป็น `true`
