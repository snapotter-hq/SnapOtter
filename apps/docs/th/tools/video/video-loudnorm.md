---
description: "ปรับระดับความดังเสียงของวิดีโอให้เป็นเป้าหมายสตรีมมิ่ง -16 LUFS"
i18n_source_hash: 29e0d52b3f79
i18n_provenance: human
i18n_output_hash: af033e66b812
---

# นอร์มอลไลซ์เสียงวิดีโอ {#normalize-audio}

ปรับระดับความดังเสียงของวิดีโอให้เป็น -16 LUFS ซึ่งเป็นเป้าหมายสำหรับสตรีมมิ่งและพอดแคสต์ โดยใช้การวัดความดัง EBU R128

## เอนด์พอยต์ API {#api-endpoint}

`POST /api/v1/tools/video/video-loudnorm`

รับข้อมูลแบบ multipart form พร้อมไฟล์วิดีโอ เครื่องมือนี้ไม่มีการตั้งค่าที่กำหนดค่าได้

## พารามิเตอร์ {#parameters}

เครื่องมือนี้ไม่มีพารามิเตอร์ โดยจะใช้การปรับระดับความดัง EBU R128 ที่ -16 LUFS กับแทร็กเสียง

## ตัวอย่างคำขอ {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/video-loudnorm \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4"
```

## ตัวอย่างการตอบกลับ {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip.mp4",
  "originalSize": 12500000,
  "processedSize": 12500000
}
```

## หมายเหตุ {#notes}

- ใช้ฟิลเตอร์ `loudnorm` ของ FFmpeg โดยกำหนดเป้าหมายความดังรวม -16 LUFS พร้อม true peak -1.5 dBTP และช่วงความดัง 11 LU โดย EBU R128 เป็นวิธีวัดความดัง และ -16 LUFS เป็นเป้าหมายสำหรับสตรีมมิ่งและพอดแคสต์
- อัตราการสุ่มตัวอย่างเสียงต้นฉบับจะถูกคงไว้ในเอาต์พุต
- หากวิดีโอไม่มีแทร็กเสียง คำขอจะคืนค่าข้อผิดพลาด 400
