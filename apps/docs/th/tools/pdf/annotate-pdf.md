---
description: "เพิ่มกล่องข้อความ สี่เหลี่ยม และเส้นที่ตำแหน่งใดก็ได้บน PDF"
i18n_source_hash: 0bce56abc159
i18n_provenance: machine
i18n_output_hash: e354d1133a9f
i18n_hash_version: 2
---

# Annotate PDF {#annotate-pdf}

เพิ่มข้อความ สี่เหลี่ยม และเส้นใหม่ลงในหน้าของ PDF ในแอปให้คลิก **เพิ่มข้อความและรูปร่าง** เลือกเครื่องมือ แล้วลากบนหน้า เลือกรายการเพื่อเปลี่ยนข้อความ แบบอักษร ขนาด สี การเติม หรือความกว้างของเส้น

เครื่องมือนี้เพิ่มเนื้อหาใหม่เท่านั้น ไม่รองรับการแก้ไขข้อความที่มีอยู่ใน PDF แล้ว หากต้องการลบข้อความที่มีอยู่ ให้ใช้ [Redact PDF](/th/tools/pdf/redact-pdf)

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/pdf/annotate-pdf`

รับข้อมูลแบบ multipart form data ที่มีไฟล์ PDF และฟิลด์ JSON `settings`

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| items | object[] | ใช่ | - | 1-200 รายการที่จะวาด แต่ละรายการมี `kind` เป็น `text`, `rect` หรือ `line` พร้อมฟิลด์ตำแหน่งวางด้านล่าง |

ทุกรายการมีตำแหน่งวาง โดยใช้สัดส่วนของหน้าแบบเดียวกับ [Sign PDF](/th/tools/pdf/sign-pdf):

| Field | Type | Description |
|-------|------|-------------|
| page | integer | ดัชนีหน้า PDF เริ่มจากศูนย์ |
| x, y | number | มุมซ้ายบนเป็นสัดส่วนของหน้าตามที่แสดงผล (คำนวณการหมุนหน้าและ crop box แล้ว) |
| w, h | number | ความกว้างและความสูงเป็นสัดส่วนของหน้า |

รายการข้อความ (`kind: "text"`):

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| text | string | - | สูงสุด 2000 ตัวอักษร ใช้ได้เฉพาะตัวอักษรละติน ตัวเลข และเครื่องหมายวรรคตอนทั่วไป |
| fontSize | number | `12` | ขนาดเป็นพอยต์ 4-144 ข้อความที่จะล้นกล่องจะถูกย่อลงจนพอดี |
| font | string | `"helv"` | `helv` (ไม่มีเชิง), `tiro` (มีเชิง) หรือ `cour` (monospace) |
| bold | boolean | `false` | ใช้ตัวหนา |
| color | string | `"#000000"` | สีแบบเลขฐานสิบหก |

รายการสี่เหลี่ยม (`kind: "rect"`): `color` (เส้นขอบ ค่าเริ่มต้น `#000000`), `fill` (สีเลขฐานสิบหกหรือ `null` ค่าเริ่มต้น `null`) และ `strokeWidth` (พอยต์ 0-24 ค่าเริ่มต้น `2`)

รายการเส้น (`kind: "line"`): `color`, `strokeWidth` (พอยต์ 0.25-24 ค่าเริ่มต้น `2`) และ `flip` เส้นจะลากจากมุมซ้ายบนของกล่องไปยังมุมขวาล่าง ส่วน `flip: true` จะลากจากมุมซ้ายล่างไปยังมุมขวาบน

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/annotate-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"items": [
    {"kind": "text", "page": 0, "x": 0.1, "y": 0.05, "w": 0.4, "h": 0.05, "text": "Approved", "fontSize": 14, "color": "#0a7f2e"},
    {"kind": "rect", "page": 0, "x": 0.08, "y": 0.04, "w": 0.44, "h": 0.07, "color": "#0a7f2e"},
    {"kind": "line", "page": 0, "x": 0.1, "y": 0.9, "w": 0.3, "h": 0, "strokeWidth": 1}
  ]}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract_annotated.pdf",
  "originalSize": 245000,
  "processedSize": 247000,
  "placed": 3
}
```

## Notes {#notes}

- รูปแบบอินพุตที่รองรับ: `.pdf`
- นี่เป็นเครื่องมือที่ทำงานเร็ว (แบบซิงโครนัส) ซึ่งส่งผลลัพธ์กลับมาโดยตรง
- รายการต่าง ๆ ถูกเขียนลงในเนื้อหาของหน้า จึงไม่สามารถแก้ไขภายหลังในโปรแกรมดู PDF ได้
- ข้อความใช้แบบอักษร PDF มาตรฐาน จึงไม่ขึ้นอยู่กับแบบอักษรที่ติดตั้งบนเซิร์ฟเวอร์ อักขระนอกช่วงละตินจะถูกปฏิเสธด้วยรหัส 400
- รองรับหน้าที่หมุนและหน้าที่ crop box เยื้อง: ตำแหน่งวางเป็นสัดส่วนของหน้าตามที่โปรแกรมดูแสดง
