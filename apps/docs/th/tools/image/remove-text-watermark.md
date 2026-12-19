---
description: "ลบลายน้ำข้อความออกจากภาพโดยอัตโนมัติ จากบริเวณคงที่ที่บันทึกเป็นพรีเซ็ตหรือด้วยการตรวจจับข้อความด้วย OCR แล้วเติมช่องว่างด้วย LaMa inpainting"
i18n_source_hash: 3d32ce063caa
i18n_provenance: human
i18n_output_hash: 1aa271b83161
i18n_hash_version: 2
---

# ลบลายน้ำข้อความ {#remove-text-watermark}

สร้างมาสก์สำหรับลบให้เอง แล้วเติมภาพด้วย LaMa inpainting ตัวเดียวกับที่ Object Eraser ใช้ ไม่ต้องระบายด้วยมือ จึงใช้กับไฟล์จำนวนมากพร้อมกันและเรียกผ่าน API ได้

ระบุตำแหน่งของลายน้ำได้สองวิธี และใช้ร่วมกันได้:

- **บริเวณคงที่** สี่เหลี่ยมที่กำหนดเป็นสัดส่วนของภาพ เช่น มุมขวาล่าง บริเวณเดียวกันปรับตามขนาดภาพทุกขนาด พรีเซ็ตที่บันทึกไว้อันเดียวจึงใช้กับซัพพลายเออร์ที่วางลายน้ำไว้ตำแหน่งเดิมเสมอได้
- **การตรวจจับ** OCR ค้นหาข้อความและลบเฉพาะข้อความนั้น เมื่อกำหนดบริเวณไว้ การตรวจจับจะอยู่ภายในบริเวณเหล่านั้น ซึ่งช่วยไม่ให้ไปแตะป้ายผลิตภัณฑ์ส่วนอื่นของภาพ

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/image/remove-text-watermark`

**การประมวลผล:** แบบอะซิงโครนัส (ส่งคืน 202, ดึงสถานะจาก `/api/v1/jobs/{jobId}/progress` ผ่าน SSE)

**ชุดโมเดล:** `object-eraser-colorize` (1-2 GB) จำเป็นต้องมี ตัวตรวจจับ `balanced` และ `best` ต้องมีชุด `ocr` ด้วย ส่วนตัวตรวจจับ `fast` ใช้ Tesseract ที่มาพร้อมกับอิมเมจ

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| file | file | Yes | - | ไฟล์ภาพ (multipart) |
| regions | array | No | `[]` | สี่เหลี่ยมได้สูงสุด 8 รูป `{x, y, width, height}` แต่ละค่าเป็นสัดส่วนตั้งแต่ 0 ถึง 1 ของภาพ วัดจากมุมซ้ายบน จำเป็นต้องระบุ เว้นแต่เปิด `detect` |
| detect | boolean | No | `false` | `false` ลบบริเวณตามที่วาดไว้ `true` ค้นหาข้อความด้วย OCR และลบเฉพาะข้อความนั้น โดยอยู่ภายในบริเวณที่กำหนด หากมีการกำหนดไว้ |
| sensitivity | integer | No | `50` | 0-100 ยิ่งสูงยิ่งลบข้อความที่ตัวตรวจจับไม่แน่ใจด้วย ใช้กับตัวตรวจจับ `fast` ซึ่งรายงานค่าความมั่นใจของแต่ละคำ |
| padding | integer | No | `20` | 0-100 เปอร์เซ็นต์ของความสูงกล่องข้อความที่เพิ่มออกไปทุกด้านก่อนลบ เพื่อให้ครอบคลุมขอบที่นุ่มและการลดรอยหยัก |
| detector | string | No | `"fast"` | `fast`, `balanced` หรือ `best` |
| language | string | No | `"en"` | `auto`, `en`, `de`, `fr`, `es`, `zh`, `ja`, `ko` หรือ `ar` ตัวตรวจจับ `fast` รองรับ `en`, `de`, `fr`, `es`, `zh` และ `ja` |
| outputFormat | string | No | `"png"` | `png`, `jpeg`, `webp` หรือ `avif` |
| quality | integer | No | `95` | คุณภาพเอาต์พุตสำหรับ `jpeg`, `webp` และ `avif` (1-100) PNG เป็นแบบไม่สูญเสียคุณภาพเสมอ |

## Example Request {#example-request}

ลายน้ำคงที่ที่มุมขวาล่างของทุกภาพ:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/remove-text-watermark \
  -F "file=@product.jpg" \
  -F 'settings={"regions":[{"x":0.6,"y":0.85,"width":0.4,"height":0.15}],"outputFormat":"jpeg"}'
```

การตรวจจับเฉพาะแถบด้านล่าง:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/remove-text-watermark \
  -F "file=@product.jpg" \
  -F 'settings={"detect":true,"sensitivity":70,"regions":[{"x":0,"y":0.8,"width":1,"height":0.2}]}'
```

## Response {#response}

### Initial Response (202 Accepted) {#initial-response-202-accepted}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

### Final Result (via SSE) {#final-result-via-sse}

```json
{
  "phase": "complete",
  "percent": 100,
  "result": {
    "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "downloadUrl": "/api/v1/download/{jobId}/product_erased.jpg",
    "originalSize": 1800000,
    "processedSize": 640000
  }
}
```

## พรีเซ็ตและการประมวลผลเป็นชุด {#presets-and-batches}

ในหน้าเครื่องมือ **Presets** จะบันทึกบริเวณและการตั้งค่าอื่นทั้งหมดไว้ภายใต้ชื่อหนึ่ง เนื่องจากบริเวณเป็นสัดส่วนของภาพ พรีเซ็ตที่สร้างจากภาพหนึ่งจึงใช้กับภาพขนาดอื่นได้ เพิ่มหลายไฟล์เพื่อประมวลผลเป็นชุด หรือเรียกปลายทางทีละไฟล์จากเวิร์กโฟลว์ เช่น n8n

## หมายเหตุ {#notes}

- ต้องมีชุดฟีเจอร์ **object-eraser-colorize** หากยังไม่ได้ติดตั้งจะส่งคืน `409` พร้อมรหัส `FEATURE_NOT_INSTALLED` ส่วน `balanced` และ `best` จะส่งคืน `503` เมื่อไม่มีชุด OCR
- เมื่อการตรวจจับไม่พบข้อความ ภาพจะส่งกลับมาโดยไม่เปลี่ยนแปลง พร้อม `warning` ในผลลัพธ์
- กล่องที่ตรวจพบจะนับว่าอยู่ในพื้นที่เมื่อมีพื้นที่อย่างน้อยครึ่งหนึ่งอยู่ภายใน คำที่คร่อมขอบของพื้นที่จะถูกนำมาพิจารณาหากส่วนใหญ่อยู่ด้านใน
- การตรวจจับจะอ่านทั้งภาพหนึ่งครั้ง แล้วกรองตามบริเวณภายหลัง ลายน้ำที่จางมากหรือตกแต่งอักษรอย่างหนักอาจถูก OCR มองข้าม จึงควรลดเกณฑ์ความไว (เพิ่ม `sensitivity`) หรือใช้บริเวณคงที่แทน
- ไฟล์ GIF, WebP และ APNG แบบเคลื่อนไหว รวมถึง TIFF หลายหน้า จะถูกปฏิเสธด้วย `400` และรหัส `MULTI_FRAME_UNSUPPORTED` ให้แยกไฟล์เป็นภาพเดี่ยวก่อน
- ใช้ LaMa inpainting แบบเร็ว โหมดดิฟฟิวชันคุณภาพสูงใน Object Eraser ไม่มีให้ใช้ที่นี่
