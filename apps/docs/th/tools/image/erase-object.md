---
description: "ลบวัตถุที่ไม่ต้องการออกจากภาพด้วยการเติมภาพด้วย AI (LaMa) โดยใช้มาสก์ของบริเวณที่จะลบเป็นตัวชี้นำ"
i18n_source_hash: b286a8a48659
i18n_provenance: human
i18n_output_hash: 040d70e4e5a3
i18n_hash_version: 2
---

# ลบวัตถุ {#object-eraser}

ลบวัตถุที่ไม่ต้องการออกจากภาพด้วยการเติมภาพด้วย AI (โมเดล LaMa) รับภาพและมาสก์ที่ระบุบริเวณที่จะลบ

## เอนด์พอยต์ API {#api-endpoint}

`POST /api/v1/tools/image/erase-object`

**การประมวลผล:** แบบอะซิงโครนัส (ส่งคืน 202, ดึงสถานะจาก `/api/v1/jobs/{jobId}/progress` ผ่าน SSE)

**ชุดโมเดล:** `object-eraser-colorize` (1-2 GB)

## พารามิเตอร์ {#parameters}

| พารามิเตอร์ | ชนิด | จำเป็น | ค่าเริ่มต้น | คำอธิบาย |
|-----------|------|----------|---------|-------------|
| file | file | ใช่ | - | ไฟล์ภาพต้นฉบับ (multipart) |
| mask | file | ใช่ | - | ภาพมาสก์ (ขาว = บริเวณที่จะลบ, ดำ = คงไว้) ต้องอัปโหลดด้วยชื่อฟิลด์ `mask` |
| format | string | ไม่ | `"auto"` | รูปแบบเอาต์พุต: `auto`, `png`, `jpg`, `jpeg`, `webp`, `tiff`, `gif`, `avif`, `heic`, `heif`, `jxl` |
| quality | integer | ไม่ | `95` | คุณภาพเอาต์พุต (1-100) |
| qualityMode | string | ไม่ | `"fast"` | `fast` ใช้ LaMa ส่วน `hq` ใช้ Stable Diffusion 1.5 inpainting และต้องมีชุดโมเดล `inpaint-hq` (5-7 GB) |

## ตัวอย่างคำขอ {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/erase-object \
  -F "file=@photo.jpg" \
  -F "mask=@mask.png" \
  -F "format=png" \
  -F "quality=95"
```

## การตอบกลับ {#response}

### การตอบกลับเริ่มต้น (202 Accepted) {#initial-response-202-accepted}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

### ความคืบหน้า (SSE ที่ `/api/v1/jobs/{jobId}/progress`) {#progress-sse-at-api-v1-jobs-jobid-progress}

```
event: progress
data: {"phase":"processing","stage":"Inpainting...","percent":70}
```

### ผลลัพธ์สุดท้าย (ผ่าน SSE) {#final-result-via-sse}

```json
{
  "phase": "complete",
  "percent": 100,
  "result": {
    "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "downloadUrl": "/api/v1/download/{jobId}/photo_erased.png",
    "previewUrl": "/api/v1/download/{jobId}/preview.webp",
    "originalSize": 245000,
    "processedSize": 230000
  }
}
```

## หมายเหตุ {#notes}

- ต้องติดตั้งชุดโมเดล `object-eraser-colorize` ก่อน (1-2 GB)
- มาสก์ต้องมีขนาดเท่ากับภาพต้นฉบับ พิกเซลสีขาวบ่งบอกบริเวณที่จะลบ AI จะเติมด้วยเนื้อหาที่ดูสมเหตุสมผล
- ใช้ LaMa (Large Mask Inpainting) เป็นค่าเริ่มต้น
- `qualityMode=hq` จะเติมบริเวณที่มาสก์จากสิ่งรอบข้างก่อน แล้วปรับแต่งด้วย Stable Diffusion 1.5 inpainting หากไม่มีชุดโมเดล `inpaint-hq` จะตอบ `409` พร้อม `code: "FEATURE_NOT_INSTALLED"` บนโฮสต์ที่ใช้เพียง CPU ซึ่งขีดจำกัดหน่วยความจำรองรับโมเดลไม่ได้ จะตอบ `422` ก่อนเริ่มทำงาน การตั้งค่าโมเดลคือตัวแปร [`SD15_INPAINT_*`](/th/guide/configuration#env-sd15-inpaint-dir)
- สำหรับรูปแบบเอาต์พุตที่ไม่สามารถแสดงตัวอย่างในเบราว์เซอร์ได้ ระบบจะสร้างตัวอย่าง WebP ควบคู่ไปกับเอาต์พุตหลัก
- รองรับรูปแบบอินพุต HEIC/HEIF, RAW, TGA, PSD, EXR และ HDR ผ่านการถอดรหัสอัตโนมัติ
