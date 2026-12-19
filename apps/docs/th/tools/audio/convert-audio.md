---
description: "แปลงเสียงระหว่างรูปแบบ MP3, WAV, OGG, FLAC และ M4A หรือไปยังขนาดไฟล์เป้าหมาย"
i18n_source_hash: 181f374ac8f1
i18n_provenance: human
i18n_output_hash: 22b3d0b65886
i18n_hash_version: 2
---

# Convert Audio {#convert-audio}

แปลงไฟล์เสียงระหว่างรูปแบบทั่วไป เช่น MP3, WAV, OGG, FLAC และ M4A พร้อมบิตเรตและอัตราสุ่มตัวอย่างเอาต์พุตที่กำหนดได้ หรือบีบอัดให้ได้ตามขนาดไฟล์เป้าหมายเพื่อให้พอดีกับขีดจำกัดการอัปโหลด

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/audio/convert-audio`

รับข้อมูลฟอร์มแบบ multipart พร้อมไฟล์เสียงและฟิลด์ JSON `settings`

## พารามิเตอร์ {#parameters}

| พารามิเตอร์ | ชนิด | จำเป็น | ค่าเริ่มต้น | คำอธิบาย |
|-----------|------|----------|---------|-------------|
| format | string | ไม่ | `"mp3"` | รูปแบบเอาต์พุต: `mp3`, `wav`, `ogg`, `flac`, `m4a` |
| mode | string | ไม่ | `"bitrate"` | โหมดการแปลง: `bitrate` หรือ `targetSize` |
| bitrateKbps | integer | ไม่ | `192` | บิตเรตเอาต์พุตเป็น kbps (32 ถึง 320) ใช้เมื่อโหมดเป็น `bitrate` |
| targetSizeKb | number | ไม่ | - | ขนาดไฟล์เป้าหมายเป็น KB (1 KB = 1000 ไบต์) จำเป็นเมื่อโหมดเป็น `targetSize` เฉพาะ `mp3` และ `m4a` เท่านั้นที่ทำได้ |
| sampleRate | integer | ไม่ | อัตราเดิม | อัตราสุ่มตัวอย่างเอาต์พุตเป็น Hz: `8000`, `16000`, `22050`, `32000`, `44100`, `48000` หรือ `96000` 96000 ใช้ได้กับรูปแบบอื่นที่ไม่ใช่ mp3 ส่วน mp3 สูงสุดที่ 48000 ละไว้เพื่อคงอัตราเดิม |

## ตัวอย่างคำขอ {#example-request}

แปลงเป็น MP3 ที่ 192 kbps:

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/convert-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.mp3" \
  -F 'settings={"format": "mp3", "bitrateKbps": 192, "sampleRate": 44100}'
```

บีบอัดให้ได้เป้าหมาย 5 MB:

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/convert-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.wav" \
  -F 'settings={"format": "mp3", "mode": "targetSize", "targetSizeKb": 5000}'
```

## ตัวอย่างการตอบกลับ {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/audio.mp3",
  "originalSize": 4500000,
  "processedSize": 2800000
}
```

## หมายเหตุ {#notes}

- รูปแบบอินพุตที่รองรับรวมถึง MP3, WAV, OGG, FLAC, AAC, M4A, WMA, AIFF และ OPUS
- บิตเรตใช้ได้กับรูปแบบแบบสูญเสีย (MP3, OGG, M4A) เท่านั้น รูปแบบแบบไม่สูญเสียเช่น WAV และ FLAC จะเพิกเฉยการตั้งค่านี้
- เอาต์พุต MP3 รองรับอัตราสุ่มตัวอย่างสูงสุด 48000 Hz ตัวเลือก 96000 Hz ใช้ได้กับ WAV, OGG, FLAC และ M4A เท่านั้น
- บิตเรต MP3 ถูกจำกัดตามอัตราสุ่มตัวอย่าง: สูงสุด 64 kbps ที่ 8000 Hz และ 160 kbps ที่ 16000 หรือ 22050 Hz คำขอที่เกินขีดจำกัดจะถูกปฏิเสธแทนที่จะถูกปรับลดลงโดยไม่แจ้ง
- ชื่อไฟล์เอาต์พุตคงชื่อเดิมไว้พร้อมนามสกุลใหม่
- ในโหมด `targetSize` เครื่องมือจะคำนวณบิตเรตคงที่จากเป้าหมายและความยาวเสียงที่ตรวจพบ เพื่อให้ผลลัพธ์อยู่ที่หรือต่ำกว่าเป้าหมาย ผลลัพธ์ของงานจะเพิ่ม `targetKb`, `targetMet: true` และ `bitrateKbps` ที่เลือก
- โหมดเป้าหมายต้องใช้เอาต์พุต `mp3` หรือ `m4a` ซึ่งเป็นตัวเข้ารหัสบิตเรตคงที่ที่ขนาดเป็นไปตามบิตเรต รูปแบบ `wav`, `flac` และ `ogg` จะถูกปฏิเสธด้วย `AUDIO_TARGET_FORMAT_UNSUPPORTED`
- โหมดเป้าหมายจะไม่ต่ำกว่า 32 kbps เป้าหมายที่เล็กเกินไปสำหรับคลิปที่ขีดจำกัดนี้จะถูกปฏิเสธด้วย `AUDIO_TARGET_UNREACHABLE` และข้อความจะระบุขนาดเล็กที่สุดที่เสียงทำได้ หากตรวจความยาวไม่ได้ คำขอจะล้มเหลวด้วย `AUDIO_DURATION_UNKNOWN`
- ในโหมดเป้าหมาย MP3 บิตเรตที่คำนวณได้จะถูกลดลงถึงเพดานของรูปแบบเมื่ออัตราสุ่มตัวอย่างเอาต์พุตต่ำ (64 kbps ที่ 8000 Hz, 160 kbps ที่ 16000 หรือ 22050 Hz) ไฟล์จึงมีแต่จะเล็กลง
