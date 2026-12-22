---
description: "การตรวจจับและแก้ไขตาแดงจากแฟลชกล้องด้วย AI"
i18n_source_hash: d193f30901d9
i18n_provenance: machine
i18n_output_hash: bbf139888eda
i18n_hash_version: 2
---

# ลบตาแดง {#red-eye-removal}

การตรวจจับและแก้ไขตาแดงจากแฟลชกล้องด้วย AI

## เอนด์พอยต์ API {#api-endpoint}

`POST /api/v1/tools/image/red-eye-removal`

**Processing:** แบบอะซิงโครนัส (คืนค่า 202, poll `/api/v1/jobs/{jobId}/progress` เพื่อดูสถานะผ่าน SSE)

**Model bundle:** `face-detection` (30-60 MB)

## พารามิเตอร์ {#parameters}

| พารามิเตอร์ | ชนิด | จำเป็น | ค่าเริ่มต้น | คำอธิบาย |
|-----------|------|----------|---------|-------------|
| file | file | ใช่ | - | ไฟล์รูปภาพ (multipart) |
| sensitivity | number | ไม่ | `50` | ความไวในการตรวจจับตาแดง (0-100) ค่ายิ่งสูงยิ่งตรวจจับตาแดงที่จางกว่าได้ |
| strength | number | ไม่ | `70` | ความเข้มในการแก้ไข (0-100) จะลบสีแดงออกอย่างเข้มข้นเพียงใด |
| format | string | ไม่ | - | รูปแบบเอาต์พุต (การแทนที่แบบเสริม) |
| quality | number | ไม่ | `90` | คุณภาพเอาต์พุต (1-100) |

## ตัวอย่างคำขอ {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/red-eye-removal \
  -F "file=@flash-photo.jpg" \
  -F 'settings={"sensitivity":60,"strength":80}'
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
data: {"phase":"processing","stage":"Detecting red eyes...","percent":40}
```

### ผลลัพธ์สุดท้าย (ผ่าน SSE) {#final-result-via-sse}

```json
{
  "phase": "complete",
  "percent": 100,
  "result": {
    "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "downloadUrl": "/api/v1/download/{jobId}/flash-photo_redeye_fixed.png",
    "originalSize": 280000,
    "processedSize": 290000,
    "facesDetected": 2,
    "eyesCorrected": 4
  }
}
```

## หมายเหตุ {#notes}

- ต้องติดตั้ง model bundle `face-detection` (30-60 MB)
- ระบบจะตรวจจับใบหน้าก่อน แล้วหาบริเวณดวงตาในแต่ละใบหน้า และสุดท้ายระบุและแก้ไขพิกเซลตาแดง
- จำนวน `facesDetected` บ่งบอกว่าพบใบหน้ากี่ใบหน้า ส่วน `eyesCorrected` คือจำนวนดวงตาทั้งหมดที่ได้รับการแก้ไขตาแดง
- เอาต์พุตเป็น PNG เสมอเพื่อรักษาคุณภาพให้ได้สูงสุด
- รองรับรูปแบบอินพุต HEIC/HEIF, RAW, TGA, PSD, EXR และ HDR ผ่านการถอดรหัสอัตโนมัติ
