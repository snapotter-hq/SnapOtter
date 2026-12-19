---
description: "ตั้งค่าหรือตรวจสอบความละเอียดการพิมพ์ (DPI) ของภาพ"
i18n_source_hash: 4c0dd13b499a
i18n_provenance: machine
i18n_output_hash: 4d1f6570b3b4
i18n_hash_version: 2
---

# ตั้งค่า DPI ของภาพ {#image-dpi}

ตั้งค่าความละเอียดการพิมพ์ที่เก็บอยู่ในภาพ หรือสุ่มตัวอย่างพิกเซลใหม่เพื่อให้ขนาดจริงคงเดิมเมื่อใช้ความละเอียดใหม่ คำตอบยังรายงานความหนาแน่นที่ไฟล์มีอยู่ก่อนการเปลี่ยนแปลงด้วย

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/image/image-dpi`

รับข้อมูลแบบ multipart form data พร้อมไฟล์ภาพและฟิลด์ JSON `settings`

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| dpi | integer | No | `300` | ความละเอียดการพิมพ์เป็นจุดต่อนิ้ว (1-2400) |
| mode | string | No | `"metadataOnly"` | `metadataOnly` เปลี่ยนเฉพาะแท็ก ส่วน `resample` ปรับสเกลพิกเซลเพื่อให้ขนาดการพิมพ์คงเดิม |

### Modes {#modes}

- `metadataOnly` เขียนแท็กความหนาแน่นใหม่โดยไม่แตะพิกเซลใด ๆ ขนาดการพิมพ์จะเปลี่ยน แต่จำนวนพิกเซลไม่เปลี่ยน
- `resample` ปรับสเกลพิกเซลเพื่อรักษาขนาดจริงที่ความละเอียดใหม่ หากอินพุตไม่มีความหนาแน่น ก็ไม่มีขนาดจริงให้รักษา เครื่องมือจึงเขียนแท็กโดยไม่สุ่มตัวอย่างใหม่

JPEG ขนาด 3000 x 2000 ที่ติดแท็ก 72 DPI พิมพ์ได้ขนาด 41.7 x 27.8 นิ้ว การสุ่มตัวอย่างใหม่เป็น 300 DPI ต้องใช้ 12,500 x 8,333 พิกเซล ซึ่งเกินเพดาน 67,108,864 พิกเซล ดังนั้นทิศทางที่ใช้ได้จริงคือลดลง การสุ่มตัวอย่างไฟล์นั้นใหม่เป็น 36 DPI ได้ 1,500 x 1,000 พิกเซล และคงขนาดการพิมพ์เดิม

PNG, JPEG และ TIFF เก็บความหนาแน่นไว้ ส่วน WebP, GIF, AVIF และ JXL ทิ้งค่านี้โดยไม่แจ้งเตือน เครื่องมือจึงปฏิเสธรูปแบบเหล่านี้ด้วย `DPI_UNSUPPORTED_FORMAT`

TIFF หลายหน้าเก็บทุกหน้าไว้ในโหมด `metadataOnly` ส่วน `resample` ถูกปฏิเสธสำหรับชุดหน้า เพราะแท็กความหนาแน่นเป็นค่าส่วนกลาง และคำขอจะล้มเหลวด้วย `INVALID_SETTINGS`

APNG แบบเคลื่อนไหวถูกปฏิเสธ เพราะการเปลี่ยนความหนาแน่นจะรวมภาพเคลื่อนไหวเหลือเฟรมเดียว ให้แปลงเป็น PNG ภาพนิ่งก่อน

## Example Request {#example-request}

ตั้งค่าแท็กเป็น 300 DPI โดยไม่แตะพิกเซล:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/image-dpi \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"dpi": 300, "mode": "metadataOnly"}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 2460000,
  "inputDpi": 72,
  "dpi": 300,
  "resampled": false,
  "width": 3000,
  "height": 2000,
  "sourceWidth": 3000,
  "sourceHeight": 2000
}
```

- `inputDpi` เป็น `null` เมื่ออินพุตไม่มีความหนาแน่น
- `resampled` เป็น `true` เฉพาะเมื่อ `mode` เป็น `resample` และมีการปรับสเกลพิกเซล

## Notes {#notes}

- `metadataOnly` เป็นค่าเริ่มต้นที่ปลอดภัย เพราะไม่เปลี่ยนพิกเซลและไม่บีบอัดภาพซ้ำ
- การสุ่มตัวอย่างใหม่ยังคงอยู่ในขีดจำกัด 16,383 พิกเซลต่อด้านและเพดานพิกเซลของเอาต์พุต และจะล้มเหลวด้วย `RESULT_TOO_LARGE` เมื่อภาพที่ปรับสเกลแล้วจะเกินขีดจำกัดข้อใดข้อหนึ่ง
- ความหนาแน่นสูงสุดคือ 2400 DPI
- เอาต์พุตคงรูปแบบเดียวกับอินพุต
