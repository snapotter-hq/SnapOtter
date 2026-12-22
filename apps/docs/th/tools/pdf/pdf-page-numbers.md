---
description: "เพิ่มหมายเลขหน้าลงในทุกหน้าของ PDF"
i18n_source_hash: 58342d6ac8d2
i18n_provenance: human
i18n_output_hash: 11f7faf6e35d
---

# เลขหน้า PDF {#pdf-page-numbers}

เพิ่มหมายเลขหน้าแบบ "Page N of M" ลงในทุกหน้าของ PDF

## เอนด์พอยต์ API {#api-endpoint}

`POST /api/v1/tools/pdf/pdf-page-numbers`

รับข้อมูลแบบ multipart form data พร้อมไฟล์ PDF และฟิลด์ JSON `settings`

## พารามิเตอร์ {#parameters}

| พารามิเตอร์ | ชนิด | จำเป็น | ค่าเริ่มต้น | คำอธิบาย |
|-----------|------|----------|---------|-------------|
| position | string | ไม่ | `"bc"` | ตำแหน่งวางหมายเลขหน้า: `bl`, `bc`, `br`, `tl`, `tc`, `tr` |
| fontSize | integer | ไม่ | `10` | ขนาดฟอนต์เป็นพอยต์ (6-24) |

### ค่าตำแหน่ง {#position-values}

- `tl` บนซ้าย, `tc` บนกลาง, `tr` บนขวา
- `bl` ล่างซ้าย, `bc` ล่างกลาง, `br` ล่างขวา

## ตัวอย่างคำขอ {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/pdf-page-numbers \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@document.pdf" \
  -F 'settings={"position": "bc", "fontSize": 12}'
```

## ตัวอย่างการตอบกลับ {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/document.pdf",
  "originalSize": 2450000,
  "processedSize": 2470000
}
```

## หมายเหตุ {#notes}

- หมายเลขหน้าจะแสดงผลในรูปแบบ "Page 1 of 10"
- หมายเลขจะถูกเพิ่มลงในทุกหน้า รวมถึงหน้าชื่อเรื่องหรือหน้าปกที่มีอยู่
- ตำแหน่งเริ่มต้น `"bc"` วางหมายเลขไว้ที่กึ่งกลางด้านล่างของแต่ละหน้า
