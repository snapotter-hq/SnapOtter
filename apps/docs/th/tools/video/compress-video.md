---
description: "ลดขนาดไฟล์วิดีโอพร้อมควบคุมคุณภาพ หรือไปยังขนาดไฟล์เป้าหมาย"
i18n_source_hash: 6716a522c29c
i18n_provenance: human
i18n_output_hash: 80a88094a3e3
i18n_hash_version: 2
---

# บีบอัดวิดีโอ {#compress-video}

ลดขนาดไฟล์วิดีโอด้วยระดับการบีบอัดที่กำหนดได้และการลดความละเอียดตามต้องการ หรือบีบอัดให้ได้ตามขนาดไฟล์เป้าหมายเพื่อให้พอดีกับขีดจำกัดการอัปโหลด

## เอนด์พอยต์ API {#api-endpoint}

`POST /api/v1/tools/video/compress-video`

รับข้อมูลแบบ multipart form พร้อมไฟล์วิดีโอและฟิลด์ JSON `settings` นี่คือ endpoint แบบ async โดยจะคืนค่า `202 Accepted` ทันที และความคืบหน้าจะถูกสตรีมผ่าน SSE ที่ `GET /api/v1/jobs/{jobId}/progress`

## พารามิเตอร์ {#parameters}

| พารามิเตอร์ | ชนิด | จำเป็น | ค่าเริ่มต้น | คำอธิบาย |
|-----------|------|----------|---------|-------------|
| mode | string | ไม่ | `"quality"` | โหมดการบีบอัด: `quality` หรือ `targetSize` |
| quality | string | ไม่ | `"balanced"` | ระดับการบีบอัด: `light`, `balanced`, `strong` ใช้เมื่อโหมดเป็น `quality` |
| resolution | string | ไม่ | `"original"` | ความละเอียดเอาต์พุต: `original`, `1080p`, `720p`, `480p` |
| targetSizeKb | number | ไม่ | - | ขนาดไฟล์เป้าหมายเป็น KB (1 KB = 1000 ไบต์) จำเป็นเมื่อโหมดเป็น `targetSize` |

## ตัวอย่างคำขอ {#example-request}

บีบอัดด้วยระดับคุณภาพและความละเอียด:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/compress-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"quality": "strong", "resolution": "720p"}'
```

บีบอัดให้ได้เป้าหมาย 10 MB:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/compress-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"mode": "targetSize", "targetSizeKb": 10000}'
```

## ตัวอย่างการตอบกลับ {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

## หมายเหตุ {#notes}

- พรีเซ็ต `light` คงคุณภาพให้ใกล้เคียงต้นฉบับ ส่วนพรีเซ็ต `strong` ลดขนาดไฟล์อย่างมากโดยแลกกับความคมชัดของภาพ
- การลดความละเอียด (เช่น จาก 4K เป็น 720p) จะเสริมกับการบีบอัดเพื่อลดขนาดได้อย่างมีนัยสำคัญ
- การอัปเดตความคืบหน้าดูได้ผ่าน SSE ที่ `GET /api/v1/jobs/{jobId}/progress` จนกว่างานจะเสร็จสมบูรณ์
- ในโหมด `targetSize` เครื่องมือจะคำนวณบิตเรตวิดีโอจากเป้าหมายและความยาววิดีโอที่ตรวจพบ หักส่วนของแทร็กเสียง แล้วเข้ารหัสเป็น MP4 แบบ H.264 จากนั้นวัดผลลัพธ์และลองอีกครั้งด้วยบิตเรตที่ต่ำกว่าหนึ่งครั้งหากไฟล์ยังเกินเป้าหมาย ผลลัพธ์ของงานจะเพิ่ม `targetKb` และ `targetMet: true`
- โหมดเป้าหมายจะเขียน MP4 แบบ H.264 เสมอ โดยไม่สนใจ `quality` และ `resolution` ยังคงมีผล
- อินเทอร์เฟซเว็บมีพรีเซ็ต Discord (10 MB), WhatsApp (16 MB) และอีเมล (25 MB) ซึ่งส่ง `targetSizeKb` เป็น 10000, 16000 และ 25000
- เป้าหมายที่เล็กเกินกว่าจะรองรับภาพที่ดูได้จะถูกปฏิเสธด้วย `TARGET_SIZE_EXCEEDED` แทนการคืนสไลด์โชว์ วิดีโอที่ตรวจความยาวไม่ได้จะล้มเหลวด้วย `MEDIA_UNDECODABLE`
