---
description: "เปลี่ยนชื่อรูปภาพหลายรูปโดยใช้เทมเพลตรูปแบบ และดาวน์โหลดเป็น ZIP"
i18n_source_hash: 160ace6b0d70
i18n_provenance: human
i18n_output_hash: bebb1083900d
---

# เปลี่ยนชื่อเป็นชุด {#bulk-rename}

เปลี่ยนชื่อรูปภาพหลายรูปโดยใช้เทมเพลตรูปแบบพร้อมตัวยึดตำแหน่งสำหรับดัชนี, ดัชนีที่เติมเลขศูนย์ และชื่อไฟล์ต้นฉบับ ส่งคืนไฟล์เก็บถาวร ZIP ที่มีรูปภาพที่เปลี่ยนชื่อทั้งหมด

## เอนด์พอยต์ API {#api-endpoint}

`POST /api/v1/tools/image/bulk-rename`

รับข้อมูลแบบ multipart form data พร้อมไฟล์รูปภาพหลายไฟล์และฟิลด์ JSON `settings`

การอัปโหลดทุกไฟล์ต้องเป็นรูปภาพ ระบบจะตรวจสอบส่วนหัวของแต่ละไฟล์ก่อนเริ่มสร้าง ZIP จากนั้นจะบีบอัดไบต์ลงใน ZIP โดยไม่เปลี่ยนแปลง (ไม่เข้ารหัสใหม่) หากมีไฟล์ใดไม่ใช่รูปภาพที่รู้จัก หรือเกิน `MAX_MEGAPIXELS` คำขอทั้งหมดจะล้มเหลวด้วย `400` พร้อมข้อผิดพลาดที่ระบุชื่อไฟล์นั้น เช่น `Invalid file "notes.txt": Unrecognized image format`

## พารามิเตอร์ {#parameters}

| พารามิเตอร์ | ชนิด | จำเป็น | ค่าเริ่มต้น | คำอธิบาย |
|-----------|------|----------|---------|-------------|
| pattern | string | ไม่ | `"image-{{index}}"` | รูปแบบการตั้งชื่อพร้อมตัวยึดตำแหน่ง (สูงสุด 1000 ตัวอักษร) |
| startIndex | number | ไม่ | `1` | หมายเลขดัชนีเริ่มต้น |

### ตัวยึดตำแหน่งในรูปแบบ {#pattern-placeholders}

| Placeholder | คำอธิบาย | Example |
|-------------|-------------|---------|
| `{{index}}` | หมายเลขลำดับที่เริ่มจาก `startIndex` | `1`, `2`, `3` |
| `{{padded}}` | หมายเลขลำดับที่เติมเลขศูนย์ | `01`, `02`, `03` |
| `{{original}}` | ชื่อไฟล์ต้นฉบับโดยไม่มีนามสกุล | `photo`, `IMG_001` |

นามสกุลไฟล์ต้นฉบับจะถูกรักษาไว้เสมอ

## ตัวอย่างคำขอ {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/bulk-rename \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo1.jpg" \
  -F "file=@photo2.jpg" \
  -F "file=@photo3.jpg" \
  -F 'settings={"pattern": "vacation-{{padded}}", "startIndex": 1}'
```

นี่จะผลิต: `vacation-1.jpg`, `vacation-2.jpg`, `vacation-3.jpg`

ใช้ชื่อไฟล์ต้นฉบับ:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/bulk-rename \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@IMG_001.jpg" \
  -F "file=@IMG_002.jpg" \
  -F 'settings={"pattern": "2024-trip-{{original}}-{{index}}"}'
```

นี่จะผลิต: `2024-trip-IMG_001-1.jpg`, `2024-trip-IMG_002-2.jpg`

## ตัวอย่างการตอบกลับ {#example-response}

การตอบสนองเป็นไฟล์ ZIP ที่สตรีมโดยตรง (ไม่ใช่การตอบสนอง JSON) ส่วนหัวของการตอบสนองคือ:

```
Content-Type: application/zip
Content-Disposition: attachment; filename="renamed-a1b2c3d4.zip"
```

## หมายเหตุ {#notes}

- เครื่องมือนี้ไม่ประมวลผลรูปภาพ เพียงเปลี่ยนชื่อไฟล์และแพ็กลงในไฟล์เก็บถาวร ZIP เท่านั้น
- ความกว้างของการเติมเลขศูนย์สำหรับ `{{padded}}` กำหนดโดยอัตโนมัติตามจำนวนไฟล์ทั้งหมด (เช่น 100 ไฟล์จะใช้การเติม 3 หลัก: `001`, `002` เป็นต้น)
- นามสกุลไฟล์ถูกรักษาไว้จากชื่อไฟล์ต้นฉบับ
- ชื่อไฟล์ถูกทำให้ปลอดภัยโดยลบอักขระที่ไม่ปลอดภัย
- ต้องมีไฟล์อย่างน้อยหนึ่งไฟล์
