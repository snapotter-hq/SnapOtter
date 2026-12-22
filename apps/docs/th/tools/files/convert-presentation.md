---
description: "แปลงระหว่างรูปแบบงานนำเสนอ PowerPoint และ OpenDocument"
i18n_source_hash: 08ba415d39ac
i18n_provenance: human
i18n_output_hash: 9697b0499ef7
---

# แปลงงานนำเสนอ {#convert-presentation}

แปลงงานนำเสนอระหว่างรูปแบบ PowerPoint (PPTX) และ OpenDocument Presentation (ODP)

## เอนด์พอยต์ API {#api-endpoint}

`POST /api/v1/tools/files/convert-presentation`

รับข้อมูล multipart form ที่มีไฟล์ PowerPoint/ODP และฟิลด์ JSON `settings`

## พารามิเตอร์ {#parameters}

| พารามิเตอร์ | ชนิด | จำเป็น | ค่าเริ่มต้น | คำอธิบาย |
|-----------|------|----------|---------|-------------|
| format | string | ใช่ | - | รูปแบบผลลัพธ์: `pptx`, `odp` |

## ตัวอย่างคำขอ {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/convert-presentation \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@slides.pptx" \
  -F 'settings={"format": "odp"}'
```

## ตัวอย่างการตอบกลับ {#example-response}

ส่งคืน `202 Accepted` ติดตามความคืบหน้าผ่าน SSE ที่ `/api/v1/jobs/{jobId}/progress`

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

## หมายเหตุ {#notes}

- รูปแบบอินพุตที่รับได้: `.pptx`, `.ppt`, `.odp`
- การแปลงจัดการโดย LibreOffice ที่ทำงานแบบ headless บนเซิร์ฟเวอร์
- แอนิเมชันและเอฟเฟกต์การเปลี่ยนสไลด์อาจไม่คงอยู่ข้ามรูปแบบ
- รูปแบบผลลัพธ์ต้องแตกต่างจากรูปแบบอินพุต
