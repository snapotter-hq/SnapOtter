---
description: "แปลงเอกสาร Word เป็น Markdown โดยเก็บรูปภาพไว้ในโฟลเดอร์ media"
i18n_source_hash: 5914acfdd8cd
i18n_provenance: human
i18n_output_hash: e5bcbf282224
i18n_hash_version: 2
---

# Word เป็น Markdown {#word-to-markdown}

แปลงเอกสาร Word (DOCX) เป็น Markdown ที่เก็บไว้ในวิกิ เว็บไซต์เอกสาร หรือรีโป Git ได้

## เอนด์พอยต์ API {#api-endpoint}

`POST /api/v1/tools/files/docx-to-markdown`

รับข้อมูลฟอร์มแบบ multipart พร้อมไฟล์ `.docx`

## พารามิเตอร์ {#parameters}

เครื่องมือนี้ไม่มีพารามิเตอร์ให้ตั้งค่า อัปโหลดเอกสาร Word แล้วรับ Markdown กลับไป

## ตัวอย่างคำขอ {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/docx-to-markdown \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@report.docx"
```

## ตัวอย่างการตอบกลับ {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/report.zip",
  "originalSize": 240000,
  "processedSize": 118000
}
```

## สิ่งที่คุณจะได้รับ {#what-you-get-back}

เอกสารที่ไม่มีรูปภาพจะกลับมาเป็นไฟล์ `.md` ไฟล์เดียว เอกสารที่มีรูปภาพจะกลับมาเป็น `.zip` ที่มี `<name>.md` และโฟลเดอร์ `media/` ลิงก์รูปภาพใน Markdown เป็นแบบสัมพัทธ์ จึงควรเก็บโฟลเดอร์ไว้ข้างไฟล์

หัวข้อ รายการ ตัวหนา ตัวเอียง ลิงก์ บล็อกโค้ด และตารางจะออกมาเป็น Markdown การแปลงทำงานบนเซิร์ฟเวอร์ด้วย Pandoc

## หมายเหตุ {#notes}

- รูปแบบไฟล์นำเข้าที่รองรับ: `.docx`
- ไฟล์ DOCX ที่เสียหายหรืออ่านไม่ได้จะถูกปฏิเสธด้วย `400` และรหัส `DOCUMENT_UNREADABLE` แทนการคืนไฟล์ว่าง
- สำหรับทางกลับ [Markdown เป็น Word](./markdown-to-docx) อ่านไฟล์ `.md`
- [PDF เป็น Markdown](../pdf/pdf-to-markdown) ทำงานแบบเดียวกันกับ PDF
