---
description: "เพิ่มข้อความซ้อนทับที่จัดสไตล์แล้วพร้อมเงาตกกระทบและกล่องพื้นหลัง"
i18n_source_hash: b4ee89d77bca
i18n_provenance: human
i18n_output_hash: ae302d590ad8
i18n_hash_version: 2
---

# Text Overlay {#text-overlay}

เพิ่มข้อความที่จัดสไตล์แล้วลงบนภาพพร้อมเงาตกกระทบและกล่องพื้นหลังกึ่งโปร่งใสตามต้องการ เหมาะสำหรับหัวเรื่อง คำบรรยาย หรือคำอธิบายบนภาพถ่าย

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/image/text-overlay`

รับ multipart form data พร้อมไฟล์ภาพและฟิลด์ JSON `settings`

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| text | string | Yes | - | ข้อความที่จะซ้อนทับ ไม่มีการจำกัดความยาวแบบตายตัว ขนาดเพย์โหลดการตั้งค่าเป็นขีดจำกัด |
| fontSize | number | No | `48` | ขนาดฟอนต์เป็นพิกเซล (8 ถึง 200) |
| color | string | No | `"#FFFFFF"` | สีข้อความในรูปแบบ hex (`#RRGGBB`) |
| position | string | No | `"bottom"` | ตำแหน่ง: `top`, `center`, `bottom` หรือ `custom` เพื่อวางข้อความที่ `x` และ `y` |
| x | number | No | `50` | จุดกึ่งกลางแนวนอนของบล็อกข้อความเป็นเปอร์เซ็นต์ของความกว้างภาพ (0 ถึง 100) ใช้เฉพาะเมื่อ `position` เป็น `custom` |
| y | number | No | `50` | จุดกึ่งกลางแนวตั้งของบล็อกข้อความเป็นเปอร์เซ็นต์ของความสูงภาพ (0 ถึง 100) ใช้เฉพาะเมื่อ `position` เป็น `custom` |
| wrap | boolean | No | `true` | ตัดข้อความยาวขึ้นบรรทัดใหม่ |
| maxWidth | number | No | `90` | ความกว้างสูงสุดของบรรทัดที่ตัดขึ้นบรรทัดใหม่ เป็นเปอร์เซ็นต์ของความกว้างภาพ (10 ถึง 100) |
| backgroundBox | boolean | No | `false` | แสดงสี่เหลี่ยมพื้นหลังกึ่งโปร่งใสด้านหลังข้อความ |
| backgroundColor | string | No | `"#000000"` | สีกล่องพื้นหลังในรูปแบบ hex (`#RRGGBB`) |
| shadow | boolean | No | `true` | ใส่เงาตกกระทบด้านหลังข้อความ |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "Hello World", "fontSize": 64, "color": "#FFFFFF", "position": "bottom", "shadow": true}'
```

วางที่ตำแหน่งกำหนดเอง และตัดบรรทัดที่ครึ่งหนึ่งของความกว้างภาพ:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "A longer caption that wraps", "fontSize": 40, "position": "custom", "x": 30, "y": 20, "maxWidth": 50}'
```

พร้อมกล่องพื้นหลัง:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "Caption", "fontSize": 36, "position": "bottom", "backgroundBox": true, "backgroundColor": "#000000"}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 2470000
}
```

## Notes {#notes}

- เมื่อใช้ `top`, `center` หรือ `bottom` ข้อความจะจัดกึ่งกลางในแนวนอน ส่วน `top` และ `bottom` จะเว้นระยะจากขอบเท่ากับขนาดฟอนต์
- เมื่อใช้ `custom` บล็อกจะจัดกึ่งกลางที่ `x` และ `y` และอยู่ภายในภาพเมื่อพอดี
- บรรทัดที่ตัดขึ้นบรรทัดใหม่จะจัดกึ่งกลาง คำเดี่ยวที่กว้างกว่า `maxWidth` จะถูกตัดระหว่างอักขระ
- เงาตกกระทบใช้ระยะเยื้อง 2px พร้อมเบลอ 3px ที่ความทึบสีดำ 70%
- กล่องพื้นหลังครอบคลุมความกว้างเต็มภาพที่ความทึบ 70% และครอบบล็อกข้อความพร้อมระยะเว้น 0.4 เท่าของขนาดฟอนต์ทั้งด้านบนและด้านล่าง
- ข้อความถูกเรนเดอร์ด้วยฟอนต์ sans-serif เริ่มต้นของเซิร์ฟเวอร์
- อินพุต GIF และ WebP แบบเคลื่อนไหวจะได้ข้อความบนทุกเฟรม
- ข้อความที่จะเรนเดอร์ใหญ่เกิน 32767 พิกเซลในด้านใดด้านหนึ่งจะถูกปฏิเสธด้วย 400 ให้ใช้ขนาดฟอนต์เล็กลงหรือข้อความที่สั้นลง
- รูปแบบผลลัพธ์จะตรงกับรูปแบบไฟล์ต้นฉบับ ไฟล์ HEIC, RAW, PSD และ SVG จะถูกถอดรหัสอัตโนมัติก่อนประมวลผล
