---
description: "ลดขนาดไฟล์ภาพตามระดับคุณภาพหรือให้ได้ขนาดไฟล์เป้าหมาย"
i18n_source_hash: 83bbc6cba054
i18n_provenance: human
i18n_output_hash: ca88c6bbba3a
i18n_hash_version: 2
---

# บีบอัดภาพ {#compress}

ลดขนาดไฟล์ภาพโดยการระบุระดับคุณภาพหรือขนาดไฟล์เป้าหมายเป็นกิโลไบต์ เครื่องมือใช้การค้นหาแบบไบนารีซ้ำ ๆ เพื่อให้ได้ขนาดเป้าหมายอย่างแม่นยำ

ขนาดเป้าหมายนับ 1 KB เป็น 1000 ไบต์ ตามแบบที่ฟอร์มอัปโหลดทำ ดังนั้นเป้าหมาย 20 KB จะไม่คืนไฟล์เกิน 20,000 ไบต์ เครื่องมือจะลดคุณภาพก่อน หากยังไม่พอจะย่อภาพลงทีละขั้น และคำตอบจะมี `resizedTo` พร้อมความกว้างและความสูงสุดท้าย หากขั้นที่เล็กที่สุดยังไปไม่ถึงเป้าหมาย คำขอจะล้มเหลวพร้อมข้อความแจ้ง

โหมดขนาดขั้นต่ำทำงานในทางกลับกัน แบบฟอร์มอัปโหลดบางแห่งปฏิเสธไฟล์ที่เล็กเกินไป ตั้งค่า `mode` เป็น `minSize` และตั้ง `minSizeKb` เป็นขั้นต่ำ เครื่องมือจะคงไฟล์ที่ผ่านขั้นต่ำอยู่แล้ว จากนั้นเพิ่มคุณภาพ แล้วขยายภาพภายในขีดจำกัดของมิติ และสุดท้ายเติม JPEG ด้วยเซกเมนต์คอมเมนต์ คำตอบจะรายงาน `minSizeAlreadyAbove` เมื่ออินพุตมีขนาดใหญ่พออยู่แล้ว รายงาน `minSizeUpscaledTo` เมื่อมีการขยายภาพ และรายงาน `minSizePadded` เมื่อมีการเติมข้อมูล

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/image/compress`

รับข้อมูลฟอร์ม multipart พร้อมไฟล์ภาพและฟิลด์ JSON `settings`

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| mode | string | No | `"quality"` | โหมดการบีบอัด: `quality`, `targetSize` หรือ `minSize` |
| quality | number | No | `80` | ระดับคุณภาพ (1-100) ใช้เมื่อ mode เป็น `quality` |
| targetSizeKb | number | No | - | ขนาดไฟล์เป้าหมายเป็นกิโลไบต์ ใช้เมื่อ mode เป็น `targetSize` |
| minSizeKb | number | No | - | ขนาดไฟล์ขั้นต่ำเป็นกิโลไบต์ (1 KB = 1000 ไบต์) จำเป็นเมื่อ mode เป็น `minSize` |

## Example Request {#example-request}

บีบอัดที่คุณภาพ 60:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/compress \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"mode": "quality", "quality": 60}'
```

บีบอัดให้ได้ขนาดเป้าหมาย 200 KB:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/compress \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"mode": "targetSize", "targetSizeKb": 200}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 204800
}
```

## Notes {#notes}

- ในโหมด `quality` ค่าที่ต่ำกว่าจะให้ไฟล์ขนาดเล็กกว่าพร้อมสิ่งแปลกปลอมจากการบีบอัดมากขึ้น ค่า 80 เป็นค่าเริ่มต้นที่ดีสำหรับการใช้งานบนเว็บ
- ในโหมด `targetSize` เอนจินจะทำการบีบอัดซ้ำ ๆ เพื่อให้ได้ใกล้เคียงกับเป้าหมายมากที่สุดโดยไม่เกิน
- ในโหมด `minSize` เครื่องมือจะเพิ่มขนาดไฟล์ให้ไม่ต่ำกว่า `minSizeKb` ไฟล์ที่ถึงหรือเกินขั้นต่ำอยู่แล้วจะถูกคืนโดยไม่เปลี่ยนแปลง หากไม่มีการตั้งค่าใดที่ไปถึงขั้นต่ำได้ คำขอจะล้มเหลวด้วย `MIN_SIZE_UNREACHABLE`
- รูปแบบเอาต์พุตตรงกับรูปแบบอินพุต การบีบอัดจะใช้กับการเข้ารหัสดั้งเดิมของรูปแบบนั้น (เช่น คุณภาพ JPEG สำหรับไฟล์ JPEG, คุณภาพ WebP สำหรับไฟล์ WebP)
- หากยอมรับคุณภาพเริ่มต้น (80) ได้ คุณสามารถละเว้นพารามิเตอร์ `quality` ไปได้ทั้งหมด
