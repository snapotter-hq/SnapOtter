---
description: "แทนที่สีเฉพาะในรูปภาพด้วยสีอื่นหรือทำให้โปร่งใส"
i18n_source_hash: 9a3ca99787ef
i18n_provenance: human
i18n_output_hash: 0a02f463da60
i18n_hash_version: 2
---

# แทนที่และกลับสี {#replace-invert-color}

แทนที่พิกเซลที่ตรงกับสีต้นทางด้วยสีปลายทาง หรือทำให้โปร่งใส ใช้ระยะทางแบบยูคลิดในปริภูมิ RGB พร้อมค่าความคลาดเคลื่อนที่ปรับได้เพื่อการเกลี่ยที่นุ่มนวลตรงขอบเขตของสี

## เอนด์พอยต์ API {#api-endpoint}

`POST /api/v1/tools/image/replace-color`

รับ multipart form data พร้อมไฟล์รูปภาพและฟิลด์ JSON `settings`

## พารามิเตอร์ {#parameters}

| พารามิเตอร์ | ชนิด | จำเป็น | ค่าเริ่มต้น | คำอธิบาย |
|-----------|------|----------|---------|-------------|
| sourceColor | string | ไม่ | `"#FF0000"` | สี hex ที่จะค้นหา (รูปแบบ: `#RRGGBB`) |
| targetColor | string | ไม่ | `"#00FF00"` | สี hex ที่จะใช้แทนที่ (รูปแบบ: `#RRGGBB`) |
| makeTransparent | boolean | ไม่ | `false` | ทำให้พิกเซลที่ตรงกันโปร่งใสแทนการแทนที่ด้วยสีปลายทาง |
| tolerance | number | ไม่ | `30` | ค่าความคลาดเคลื่อนในการจับคู่สี (0 ถึง 255) ค่ายิ่งสูงยิ่งจับคู่สีที่คล้ายกันในช่วงกว้างขึ้น |

## ตัวอย่างคำขอ {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/replace-color \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"sourceColor": "#FF0000", "targetColor": "#0000FF", "tolerance": 40}'
```

ทำให้พื้นหลังสีเขียวโปร่งใส:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/replace-color \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@greenscreen.png" \
  -F 'settings={"sourceColor": "#00FF00", "makeTransparent": true, "tolerance": 50}'
```

## ตัวอย่างการตอบกลับ {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.png",
  "originalSize": 2450000,
  "processedSize": 2100000
}
```

## หมายเหตุ {#notes}

- การจับคู่สีใช้ระยะทางแบบยูคลิดในปริภูมิ RGB ปรับสเกลด้วย `tolerance * sqrt(3)`
- การเกลี่ยการแทนที่เป็นสัดส่วนกับระยะทางของสี: พิกเซลที่ใกล้สีต้นทางมากขึ้นจะได้รับสีปลายทางมากขึ้น สร้างการเปลี่ยนผ่านที่นุ่มนวล
- เมื่อ `makeTransparent` เป็น `true` และรูปแบบอินพุตไม่รองรับอัลฟาเต็มรูปแบบ (เช่น JPEG หรือ GIF) ภาพนิ่งจะถูกแปลงเป็น PNG และอินพุตแบบเคลื่อนไหวจะถูกแปลงเป็น WebP แบบเคลื่อนไหวเพื่อรักษาทั้งอัลฟา 8 บิตและเฟรมภาพเคลื่อนไหว ส่วนรูปแบบที่รองรับอัลฟาอยู่แล้ว (PNG, WebP, AVIF และ TIFF หลายหน้า) จะยังคงรูปแบบเดิมไว้
- ค่าความคลาดเคลื่อน 0 จะจับคู่เฉพาะสีต้นทางที่ตรงกันพอดี ค่าที่สูงกว่า (50+) จะจับคู่โทนสีที่คล้ายกันในช่วงกว้างขึ้น
- รูปแบบเอาต์พุตจะตรงกับรูปแบบอินพุต เว้นแต่จำเป็นต้องมีความโปร่งใสและรูปแบบอินพุตไม่รองรับ alpha
