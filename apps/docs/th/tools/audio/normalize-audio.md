---
description: "ปรับความดังให้เท่ากันที่ -16 LUFS สำหรับสตรีมมิ่งและพอดแคสต์ (การวัดความดัง EBU R128)"
i18n_source_hash: a0f66bd9bdbe
i18n_provenance: human
i18n_output_hash: da98f60427c4
---

# นอร์มอลไลซ์เสียง {#normalize-audio}

ปรับความดังของเสียงให้เท่ากันที่ -16 LUFS โดยใช้การนอร์มัลไลซ์ EBU R128 ซึ่งเป็นเป้าหมายสำหรับสตรีมมิ่งและพอดแคสต์

## เอนด์พอยต์ API {#api-endpoint}

`POST /api/v1/tools/audio/normalize-audio`

รับข้อมูลฟอร์มแบบ multipart พร้อมไฟล์เสียงและฟิลด์ JSON `settings`

## พารามิเตอร์ {#parameters}

เครื่องมือนี้ไม่มีพารามิเตอร์ที่กำหนดค่าได้ มันใช้การนอร์มัลไลซ์ความดัง EBU R128 ที่ -16 LUFS โดยอัตโนมัติ

## ตัวอย่างคำขอ {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/normalize-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.mp3"
```

## ตัวอย่างการตอบกลับ {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/audio.mp3",
  "originalSize": 4500000,
  "processedSize": 4500000
}
```

## หมายเหตุ {#notes}

- ใช้การวัดความดัง EBU R128 โดยตั้งเป้าที่ -16 LUFS สำหรับสตรีมมิ่งและพอดแคสต์
- เหมาะสำหรับพอดแคสต์ หนังสือเสียง และเนื้อหาสตรีมมิ่งอื่นๆ ที่ความดังคงที่เป็นสิ่งสำคัญ
- อัตราตัวอย่างต้นทางถูกรักษาไว้ในเอาต์พุต
- เอาต์พุตมักคงคอนเทนเนอร์อินพุตไว้ อินพุต AAC จะเขียนเป็น M4A และอินพุตแบบถอดรหัสอย่างเดียวที่ไม่รองรับจะถอยกลับเป็น MP3
