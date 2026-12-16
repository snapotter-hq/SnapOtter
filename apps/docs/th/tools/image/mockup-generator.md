---
description: "วางดีไซน์ลงบนเทมเพลตโทรศัพท์ แล็ปท็อป โปสเตอร์ แก้วมัค หรือเสื้อยืดด้วยการบิดมุมมอง หรือลงบนภาพเทมเพลตของคุณเอง"
i18n_source_hash: fd56c74fd8d0
i18n_provenance: machine
i18n_output_hash: 503b53b44c05
i18n_hash_version: 2
---

# Mockup Generator {#mockup-generator}

วางดีไซน์ลงบนเทมเพลตผลิตภัณฑ์ ดีไซน์จะถูกบิดให้พอดีกับหน้าจอหรือพื้นที่พิมพ์ของเทมเพลตด้วยการแปลงมุมมอง จากนั้นประกอบรวมกับเงาและพื้นหลังที่เลือกได้ เทมเพลตในตัวครอบคลุมโทรศัพท์ แท็บเล็ต แล็ปท็อป จอมอนิเตอร์ โปสเตอร์ แก้วมัค และเสื้อยืด โหมด custom รับภาพเทมเพลตของคุณเองและมุมทั้งสี่ของพื้นที่พิมพ์

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/image/mockup-generator`

รับ multipart form data ที่มีไฟล์ภาพหนึ่งไฟล์ (ดีไซน์) และฟิลด์ JSON `settings` ในโหมด custom ให้ส่งไฟล์ภาพสองไฟล์ โดยดีไซน์มาก่อน แล้วตามด้วยภาพเทมเพลต

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| template | string | No | `"iphone"` | id ของเทมเพลตในตัว หรือ `"custom"` |
| customCorners | array | No | สี่เหลี่ยมเว้นขอบ 10% | จุด `{x, y}` สี่จุด แต่ละค่า 0-1 เป็นสัดส่วนของภาพเทมเพลต ตามเข็มนาฬิกาจากมุมซ้ายบน ใช้ได้เฉพาะโหมด custom |
| fit | string | No | `"cover"` | วิธีที่ดีไซน์เติมพื้นที่พิมพ์: `cover`, `contain` หรือ `stretch` |
| backgroundType | string | No | `"transparent"` | `transparent`, `solid`, `linear-gradient` หรือ `radial-gradient` |
| backgroundColor | string | No | `"#f3f4f6"` | สีฐานสิบหกสำหรับพื้นหลังสีทึบ |
| gradientStops | array | No | ไล่ระดับสีม่วง | จุดหยุด `{color, position}` ตั้งแต่สองจุดขึ้นไป (ตำแหน่ง 0-100) |
| gradientAngle | number | No | `135` | มุมของการไล่ระดับสีแบบเส้นตรง (0-360) |
| padding | integer | No | `0` | ระยะห่างรอบม็อกอัปเป็นพิกเซล (0-256) |
| shadowPreset | string | No | `"none"` | `none`, `subtle`, `medium` หรือ `dramatic` |
| outputFormat | string | No | `"png"` | `png`, `jpeg` หรือ `webp` |

id ของเทมเพลตในตัว: `iphone`, `iphone-dark`, `ipad`, `ipad-dark`, `macbook`, `macbook-dark`, `phone-tilted`, `monitor`, `poster-frame`, `poster-angled`, `mug`, `tshirt`.

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/mockup-generator \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@design.png" \
  -F 'settings={"template": "phone-tilted", "backgroundType": "solid", "padding": 48, "shadowPreset": "medium"}'
```

เทมเพลตกำหนดเอง:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/mockup-generator \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@design.png" \
  -F "file=@my-template.jpg" \
  -F 'settings={"template": "custom", "customCorners": [{"x":0.2,"y":0.25},{"x":0.78,"y":0.22},{"x":0.8,"y":0.7},{"x":0.19,"y":0.72}]}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/design-mockup.png",
  "originalSize": 48000,
  "processedSize": 210000,
  "template": "phone-tilted",
  "width": 1600,
  "height": 1600,
  "designCorners": [
    { "x": 470, "y": 300 },
    { "x": 970, "y": 240 },
    { "x": 1030, "y": 1200 },
    { "x": 420, "y": 1270 }
  ]
}
```

## Notes {#notes}

- `designCorners` ให้ตำแหน่งพิกเซลเอาต์พุตของมุมทั้งสี่ของดีไซน์ (ซ้ายบน ขวาบน ขวาล่าง ซ้ายล่าง) หลังจากใช้ระยะห่างและเงาแล้ว
- มุมกำหนดเองทั้งสี่ต้องเรียงกันเป็นรูปนูนตามลำดับนี้ รูปทรงไขว้หรือเว้าจะถูกปฏิเสธด้วยรหัส 400
- เทมเพลตแก้วมัคและเสื้อยืดใช้พื้นที่พิมพ์แบบแบนพร้อมการให้เงาเล็กน้อย ดีไซน์จะไม่โค้งตามส่วนโค้งของแก้ว
- เมื่อใช้ `contain` ส่วนของหน้าจออุปกรณ์ที่ไม่ถูกปกคลุมจะเป็นสีดำ และส่วนของพื้นที่พิมพ์ที่ไม่ถูกปกคลุมจะแสดงตัวผลิตภัณฑ์
- ขนาดเอาต์พุตขึ้นกับเทมเพลต (หรือภาพเทมเพลตของคุณ) บวกระยะห่างและเงา และอยู่ภายใต้ขีดจำกัดเอาต์พุตเดียวกับ Resize
