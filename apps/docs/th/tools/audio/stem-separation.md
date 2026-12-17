---
description: "แยกเพลงออกเป็นเสียงร้อง กลอง เบส และสเต็มอื่น ๆ ด้วย Demucs เป็นไฟล์แยกกันใน ZIP"
i18n_source_hash: 8b70b6e6b39f
i18n_provenance: machine
i18n_output_hash: 78009778ea12
i18n_hash_version: 2
---

# แยกสเต็ม {#stem-separation}

แยกเพลงออกเป็นสเต็มที่คุณนำไปรีมิกซ์ ทำเป็นแซมเปิล หรือร้องทับได้ โหมดสองสเต็มให้เสียงร้องและส่วนที่เหลือทั้งหมด (อะคาเพลลาและดนตรีประกอบ) โหมดสี่สเต็มให้กลอง เบส อื่น ๆ และเสียงร้อง การแยกทำงานบนเซิร์ฟเวอร์ของคุณด้วย Demucs ดังนั้นแทร็กจะไม่ออกนอกเครือข่ายของคุณ

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/audio/stem-separation`

รับข้อมูล multipart form ที่มีไฟล์เสียงหนึ่งไฟล์และสตริง JSON `settings` ซึ่งไม่บังคับ

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| mode | string | No | `"two-stem"` | `two-stem` ส่งคืน `vocals` และ `accompaniment` ส่วน `four-stem` ส่งคืน `drums`, `bass`, `other` และ `vocals` |
| model | string | No | `"htdemucs"` | `htdemucs` เป็นโมเดลมาตรฐาน ส่วน `htdemucs_ft` รันโมเดลที่ปรับแต่งสี่ตัว ใช้เวลานานขึ้นประมาณสี่เท่า และแยกได้สะอาดขึ้นเล็กน้อย |
| outputFormat | string | No | `"mp3"` | รูปแบบของทุกสเต็ม: `mp3` (320 kbps), `wav` (16 บิต) หรือ `flac` (16 บิต) |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/stem-separation \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@song.mp3" \
  -F 'settings={"mode": "four-stem", "outputFormat": "wav"}'
```

## Example Response {#example-response}

นี่เป็นเครื่องมือแบบอะซิงโครนัส API ส่งคืน `202 Accepted` ทันที:

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

ติดตามความคืบหน้าผ่าน SSE ที่ `GET /api/v1/jobs/{jobId}/progress` เมื่องานเสร็จ สตรีม SSE จะส่งผลลัพธ์สุดท้ายพร้อม `downloadUrl` ไฟล์ที่ดาวน์โหลดเป็น ZIP ชื่อ `<file>_stems.zip` ซึ่งมีหนึ่งไฟล์ต่อสเต็ม เช่น `song_vocals.wav` และ `song_drums.wav` ผลลัพธ์ของงานแสดงรายชื่อสเต็มไว้ใน `resultPayload.stems`

## Notes {#notes}

- ต้องติดตั้งชุดฟีเจอร์ **stem-separation** หากไม่มีชุดนี้ จะส่งคืน `409` พร้อมรหัส `FEATURE_NOT_INSTALLED`, `feature` ที่ขาดหายไป, `featureName` และ `estimatedSize` ชุดนี้มีขนาดประมาณ 2-3 GB และรวมน้ำหนักของทั้งสองโมเดลไว้แล้ว จึงไม่มีการดาวน์โหลดอะไรตอนส่งคำขอ
- การแยกบน CPU ช้า: คาดว่าจะใช้เวลาหลายเท่าของความยาวเพลง และประมาณสี่เท่าของนั้นเมื่อใช้ `htdemucs_ft` NVIDIA GPU ช่วยให้เร็วขึ้นมาก
- ใช้ได้กับไฟล์นำเข้าทุกชนิดที่เซิร์ฟเวอร์ถอดรหัสได้ การแยกเสียงทำงานที่ 44.1 kHz สเตอริโอ ดังนั้นต้นฉบับโมโนจะได้สองช่องสัญญาณที่เหมือนกันในแต่ละสเต็ม จากนั้นแต่ละสเต็มจะถูกสุ่มตัวอย่างใหม่กลับเป็นอัตราสุ่มตัวอย่างของต้นฉบับ (สเต็ม MP3 สูงสุดที่ 48 kHz)
- แทร็กที่ยาวกว่า `STEM_MAX_DURATION_S` (ค่าเริ่มต้น 20 นาที) จะได้รับ `400` เพราะโมเดลเก็บแทร็กทั้งหมดไว้ในหน่วยความจำหลายเท่า ปรับค่านี้ให้สูงขึ้น หรือตั้งเป็น 0 เพื่อไม่จำกัด เฉพาะเมื่อคอนเทนเนอร์มีหน่วยความจำเพียงพอเท่านั้น
- สเต็มอาจมีร่องรอยจางของเครื่องดนตรีอื่นปนอยู่ นี่คือวิธีที่โมเดลทำงาน ไม่ใช่ข้อบกพร่องของไฟล์
- การแยกสเต็มทำงานบน AI sidecar ในเครื่องเสมอ และไม่ถูกส่งไปยัง AI worker ระยะไกล