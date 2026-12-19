---
description: "ขยายวิดีโอ 2 เท่าหรือ 4 เท่าด้วย Real-ESRGAN ทีละเฟรม พร้อมคงเสียงต้นฉบับไว้"
i18n_source_hash: 0ffb265e39f3
i18n_provenance: machine
i18n_output_hash: ddc99ef85c37
i18n_hash_version: 2
---

# ขยายวิดีโอ {#upscale-video}

ขยายวิดีโอเป็น 2 เท่าหรือ 4 เท่าของขนาดเดิม ทุกเฟรมผ่านโมเดล Real-ESRGAN ตัวเดียวกับเครื่องมือภาพ[ขยายภาพ](/th/tools/image/upscale) แล้วประกอบวิดีโอขึ้นใหม่ด้วยอัตราเฟรมเดิม พร้อมคัดลอกเสียงต้นฉบับมาด้วย ต้องใช้ GPU

## Requirements {#requirements}

- ฟีเจอร์ AI Upscale & Enhance ติดตั้งจาก Settings > AI Features
- GPU NVIDIA ที่ AI sidecar ใช้งานได้ บนเซิร์ฟเวอร์ที่มีแค่ CPU เครื่องมือจะไม่ยอมเริ่มทำงาน (HTTP 400) แทนที่จะเริ่มงานที่ใช้เวลาหลายชั่วโมงต่อคลิป หน้าเว็บจะแจ้งเรื่องนี้ก่อนอัปโหลด เครื่องมือขยายภาพยังทำงานบน CPU ได้
- การขยายวิดีโอทำงานบน sidecar ของเซิร์ฟเวอร์เองเสมอ ไม่เคยทำบน[AI worker ระยะไกล](/th/guide/configuration)

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/video/upscale-video`

รับข้อมูล multipart พร้อมไฟล์วิดีโอและฟิลด์ JSON `settings`

## Parameters {#parameters}

| พารามิเตอร์ | ชนิด | จำเป็น | ค่าเริ่มต้น | คำอธิบาย |
|-----------|------|----------|---------|-------------|
| scale | number | No | `2` | อัตราการขยาย เป็น `2` หรือ `4` |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/upscale-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"scale": 2}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip_upscaled.mp4",
  "originalSize": 12500000,
  "processedSize": 48200000
}
```

## Limits {#limits}

ทุกขีดจำกัดเป็นตัวแปรสภาพแวดล้อม และ `0` จะปิดขีดจำกัดนั้น

| ตัวแปร | ค่าเริ่มต้น | จำกัดอะไร |
|----------|---------|--------|
| `VIDEO_UPSCALE_MAX_DURATION_S` | `30` | ความยาวคลิปเป็นวินาที |
| `VIDEO_UPSCALE_MAX_FRAMES` | `900` | จำนวนเฟรมทั้งหมดหลังถอดรหัส |
| `VIDEO_UPSCALE_MAX_OUTPUT_PIXELS` | `8847360` | ความกว้างคูณความสูงของแต่ละเฟรมผลลัพธ์ (ประมาณ 4K) |

คลิปที่เกินขีดจำกัดจะได้คำตอบ 400 ก่อนเริ่มงานใดๆ ระหว่างที่งานทำงาน เฟรมจะอยู่บนดิสก์เป็นไฟล์ PNG ดังนั้นเมื่อปรับค่าเหล่านี้ขึ้นให้คำนึงถึงพื้นที่ดิสก์ว่างของไดเรกทอรี scratch ด้วย `MAX_VIDEO_DURATION_S` และกำหนดเวลาของงานยังมีผลซ้อนอยู่

## Notes {#notes}

- ผลลัพธ์คงคอนเทนเนอร์และอัตราเฟรมของต้นฉบับ สตรีมเสียงทุกสตรีมถูกคัดลอกโดยไม่เข้ารหัสใหม่ การซิงก์จึงไม่เลื่อน สตรีมคำบรรยายและข้อมูลจะไม่ถูกนำมาด้วย
- ผลลัพธ์เป็น H.264 8 บิต (หรือโคเดกเดิมของคอนเทนเนอร์) ต้นฉบับ HDR และ 10 บิตจะออกมาเป็น SDR 8 บิต
- ความคืบหน้ารายงานเป็นรายเฟรม โมเดลโหลดครั้งเดียวต่อคลิป และ sidecar ที่วอร์มอยู่จะคงโมเดลไว้ให้คลิปถัดไป
- ต้นฉบับที่อ่านอัตราเฟรมไม่ได้จะตอบ 400
