---
description: "เพิ่มระยะขอบให้ภาพเป็นสัดส่วนภาพเป้าหมายด้วยพื้นหลังสีทึบ โปร่งใส หรือเบลอ"
i18n_source_hash: ccb29920462f
i18n_provenance: human
i18n_output_hash: aa9a48de52dd
i18n_hash_version: 2
---

# เพิ่มขอบรูปภาพ {#image-pad}

เพิ่มระยะขอบให้ภาพเป็นสัดส่วนภาพเป้าหมายโดยเพิ่มพื้นหลังสีทึบ โปร่งใส หรือเบลอรอบภาพ มีประโยชน์สำหรับการปรับภาพให้พอดีกับสัดส่วนภาพคงที่สำหรับโซเชียลมีเดียหรืองานพิมพ์โดยไม่ต้องครอบตัด

## เอนด์พอยต์ API {#api-endpoint}

`POST /api/v1/tools/image/image-pad`

รับข้อมูลแบบ multipart form data ที่มีไฟล์ภาพและฟิลด์ JSON `settings`

## พารามิเตอร์ {#parameters}

| พารามิเตอร์ | ชนิด | จำเป็น | ค่าเริ่มต้น | คำอธิบาย |
|-----------|------|----------|---------|-------------|
| target | string | ไม่ | `"1:1"` | สัดส่วนภาพเป้าหมาย: `16:9`, `9:16`, `1:1`, `4:3`, `3:4`, หรือ `custom` |
| ratioW | integer | ไม่ | `1` | ความกว้างสัดส่วนแบบกำหนดเอง (1-100 ใช้เมื่อ target เป็น `custom`) |
| ratioH | integer | ไม่ | `1` | ความสูงสัดส่วนแบบกำหนดเอง (1-100 ใช้เมื่อ target เป็น `custom`) |
| background | string | ไม่ | `"color"` | โหมดพื้นหลัง: `color`, `transparent`, หรือ `blur` |
| color | string | ไม่ | `"#ffffff"` | สีพื้นหลังแบบ hex (เมื่อ background เป็น `color`) |
| padding | integer | ไม่ | `0` | ระยะขอบเพิ่มเติมเป็นเปอร์เซ็นต์ของ canvas (0-50) |

## ตัวอย่างคำขอ {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/image-pad \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"target": "16:9", "background": "blur", "padding": 5}'
```

## ตัวอย่างการตอบกลับ {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 3100000
}
```

## หมายเหตุ {#notes}

- โหมดพื้นหลัง `blur` สร้างสำเนาที่เบลอของภาพต้นฉบับเป็นการเติมระยะขอบ ทำให้ได้ผลลัพธ์ที่กลมกลืนทางสายตา
- เมื่อใช้พื้นหลัง `transparent` ภาพนิ่งจะถูกแปลงเป็น PNG และอินพุตแบบเคลื่อนไหว (เช่น GIF หรือ WebP แบบเคลื่อนไหว) จะถูกแปลงเป็น WebP แบบเคลื่อนไหวเพื่อรักษาทั้งอัลฟา 8 บิตและเฟรมภาพเคลื่อนไหว (APNG และ TIFF หลายหน้าจะคงรูปแบบเดิมไว้)
- รูปแบบผลลัพธ์ตรงกับรูปแบบนำเข้า เว้นแต่จะเกี่ยวข้องกับความโปร่งใส อินพุต HEIC, RAW, PSD และ SVG จะถูกถอดรหัสโดยอัตโนมัติก่อนการประมวลผล
- ตั้งค่า `target` เป็น `custom` และระบุ `ratioW` และ `ratioH` สำหรับสัดส่วนภาพใดๆ ก็ได้ (เช่น `ratioW: 3, ratioH: 2` สำหรับ 3:2)
