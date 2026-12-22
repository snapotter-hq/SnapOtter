---
description: "ตรวจจับและเบลอใบหน้าในรูปภาพโดยอัตโนมัติด้วยการตรวจจับใบหน้าด้วย AI เพื่อความเป็นส่วนตัวและการทำให้ไม่ระบุตัวตนที่สอดคล้องกับ GDPR"
i18n_source_hash: b20c3adb62e6
i18n_provenance: machine
i18n_output_hash: 1a4a8d15a314
i18n_hash_version: 2
---

# เบลอใบหน้าและข้อมูลส่วนตัว {#face-pii-blur}

ตรวจจับและเบลอใบหน้าในรูปภาพโดยอัตโนมัติโดยใช้การตรวจจับใบหน้าที่ขับเคลื่อนด้วย AI (MediaPipe)

## เอนด์พอยต์ API {#api-endpoint}

`POST /api/v1/tools/image/blur-faces`

**การประมวลผล:** แบบอะซิงโครนัส (ส่งคืน 202, สำรวจ `/api/v1/jobs/{jobId}/progress` เพื่อดูสถานะผ่าน SSE)

**ชุดโมเดล:** `face-detection` (30-60 MB)

## พารามิเตอร์ {#parameters}

| พารามิเตอร์ | ชนิด | จำเป็น | ค่าเริ่มต้น | คำอธิบาย |
|-----------|------|----------|---------|-------------|
| file | file | ใช่ | - | ไฟล์รูปภาพ (multipart) |
| blurRadius | number | ไม่ | `30` | รัศมีการเบลอที่ใช้กับใบหน้าที่ตรวจพบ (1-100) |
| sensitivity | number | ไม่ | `0.5` | ความไวในการตรวจจับใบหน้า (0-1) ค่าที่ต่ำกว่าจะตรวจจับใบหน้าน้อยลงด้วยความมั่นใจที่สูงกว่า |

## ตัวอย่างคำขอ {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/blur-faces \
  -F "file=@group-photo.jpg" \
  -F 'settings={"blurRadius":40,"sensitivity":0.3}'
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
data: {"phase":"processing","stage":"Detecting faces...","percent":40}
```

### ผลลัพธ์สุดท้าย (ผ่าน SSE) {#final-result-via-sse}

```json
{
  "phase": "complete",
  "percent": 100,
  "result": {
    "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "downloadUrl": "/api/v1/download/{jobId}/group-photo_blurred.jpg",
    "originalSize": 450000,
    "processedSize": 420000,
    "facesDetected": 3,
    "faces": [
      {"x": 100, "y": 50, "w": 80, "h": 80},
      {"x": 300, "y": 60, "w": 75, "h": 75},
      {"x": 500, "y": 55, "w": 85, "h": 85}
    ]
  }
}
```

### ไม่พบใบหน้า {#no-faces-detected}

หากไม่พบใบหน้า ผลลัพธ์จะมีคำเตือน:

```json
{
  "phase": "complete",
  "percent": 100,
  "result": {
    "facesDetected": 0,
    "warning": "No faces detected in this image. Try increasing detection sensitivity."
  }
}
```

## หมายเหตุ {#notes}

- ต้องติดตั้งชุดโมเดล `face-detection` (30-60 MB)
- รูปแบบเอาต์พุตตรงกับรูปแบบอินพุตโดยอัตโนมัติ
- อาร์เรย์ `faces` มีพิกัดกล่องขอบเขต (x, y, width, height) สำหรับใบหน้าที่ตรวจพบแต่ละใบหน้า
- เพิ่ม `sensitivity` (เข้าใกล้ 1.0) เพื่อตรวจจับใบหน้ามากขึ้น รวมถึงใบหน้าที่ถูกบดบังบางส่วน
- รองรับรูปแบบอินพุต HEIC/HEIF, RAW, TGA, PSD, EXR และ HDR ผ่านการถอดรหัสอัตโนมัติ
