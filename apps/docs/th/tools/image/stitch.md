---
description: "ต่อภาพเข้าด้วยกันแบบเรียงข้าง เรียงซ้อน หรือแบบตาราง พร้อมควบคุมการจัดตำแหน่ง ช่องว่าง เส้นขอบ และโหมดการปรับขนาด"
i18n_source_hash: 670c5cc944b1
i18n_provenance: human
i18n_output_hash: c557fce78939
---

# ต่อและรวมภาพ {#stitch-combine}

ต่อภาพหลายภาพเข้าด้วยกันแบบเรียงข้าง เรียงซ้อนแนวตั้ง หรือจัดวางแบบตาราง รองรับการจัดตำแหน่ง ช่องว่าง เส้นขอบ รัศมีมุม และโหมดการปรับขนาดหลายรูปแบบ

## เอนด์พอยต์ API {#api-endpoint}

`POST /api/v1/tools/image/stitch`

## พารามิเตอร์ {#parameters}

| พารามิเตอร์ | ชนิด | จำเป็น | ค่าเริ่มต้น | คำอธิบาย |
|-----------|------|----------|---------|-------------|
| direction | string | ไม่ | `"horizontal"` | ทิศทางการจัดวาง: `horizontal`, `vertical`, `grid` |
| gridColumns | integer | ไม่ | 2 | จำนวนคอลัมน์เมื่อ direction เป็น `grid` (2 ถึง 100) |
| resizeMode | string | ไม่ | `"fit"` | วิธีปรับขนาดภาพ: `fit`, `original`, `stretch`, `crop` |
| alignment | string | ไม่ | `"center"` | การจัดตำแหน่งตามแกนขวาง: `start`, `center`, `end` |
| gap | number | ไม่ | 0 | ช่องว่างระหว่างภาพเป็นพิกเซล (0 ถึง 1000) |
| border | number | ไม่ | 0 | ความกว้างของเส้นขอบด้านนอกเป็นพิกเซล (0 ถึง 500) |
| cornerRadius | number | ไม่ | 0 | รัศมีมุมที่ใช้กับผลลัพธ์สุดท้าย (0 ถึง 500) |
| backgroundColor | string | ไม่ | `"#FFFFFF"` | สีพื้นหลัง/เส้นขอบแบบ hex (เช่น `#FF0000`) |
| format | string | ไม่ | `"png"` | รูปแบบผลลัพธ์: `png`, `jpeg`, `webp`, `avif`, `jxl` |
| quality | number | ไม่ | 90 | คุณภาพผลลัพธ์ (1 ถึง 100) |

## ตัวอย่างคำขอ {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/stitch \
  -F "file=@image1.png" \
  -F "file=@image2.png" \
  -F "file=@image3.png" \
  -F 'settings={"direction":"horizontal","resizeMode":"fit","gap":10,"backgroundColor":"#FFFFFF","format":"png"}'
```

## ตัวอย่างการตอบกลับ {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/stitch.png",
  "originalSize": 1234567,
  "processedSize": 987654
}
```

## หมายเหตุ {#notes}

- ต้องมีภาพอย่างน้อย 2 ภาพ อัปโหลดไฟล์ภาพหลายไฟล์ในคำขอ multipart
- รองรับรูปแบบไฟล์นำเข้า HEIC, RAW, PSD และ SVG (ถอดรหัสอัตโนมัติ)
- โหมดการปรับขนาด:
  - `fit` - ปรับขนาดภาพให้ตรงกับมิติที่เล็กที่สุดตามแกนที่ต่อกัน
  - `original` - คงขนาดเดิมไว้ (อาจทำให้ขอบไม่เท่ากัน)
  - `stretch` - บังคับให้ภาพตรงกับมิติที่เล็กที่สุดโดยไม่รักษาสัดส่วนภาพ
  - `crop` - ครอปแบบครอบคลุมให้ภาพตรงกับมิติที่เล็กที่สุด
- ในโหมด `grid` เซลล์จะถูกกำหนดขนาดตามมิติค่ามัธยฐานของภาพทั้งหมด
- `cornerRadius` จะถูกนำไปใช้กับผลลัพธ์สุดท้ายทั้งหมด ไม่ใช่กับแต่ละภาพ
- ขนาดแคนวาสถูกจำกัดโดยการกำหนดค่าเซิร์ฟเวอร์ `MAX_CANVAS_PIXELS` เพื่อป้องกันการใช้หน่วยความจำจนหมด
