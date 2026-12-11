---
description: "สร้างแผนภูมิแท่ง เส้น หรือวงกลมจากข้อมูล CSV หรือ JSON"
i18n_source_hash: 91941b1e86f7
i18n_provenance: machine
i18n_output_hash: 4f0142b60122
i18n_hash_version: 2
---

# Chart Maker {#chart-maker}

สร้างแผนภูมิแท่ง เส้น หรือวงกลมจากข้อมูล CSV หรือ JSON ส่งคืนภาพ PNG ของแผนภูมิที่เรนเดอร์แล้ว

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/files/chart-maker`

รับข้อมูล multipart form ที่มีไฟล์ CSV หรือ JSON และฟิลด์ JSON `settings`

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| kind | string | No | `"bar"` | ประเภทแผนภูมิ: `bar`, `line`, `pie` |
| title | string | No | - | ชื่อแผนภูมิ (สูงสุด 120 อักขระ) |
| width | integer | No | `960` | ความกว้างแผนภูมิเป็นพิกเซล (320-2048) |
| height | integer | No | `540` | ความสูงแผนภูมิเป็นพิกเซล (240-1536) |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/chart-maker \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@sales.csv" \
  -F 'settings={"kind": "line", "title": "Monthly Sales", "width": 960, "height": 540}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/sales_chart.png",
  "originalSize": 1024,
  "processedSize": 48500
}
```

## Notes {#notes}

- อัปโหลดไฟล์ `.csv` หรือ `.json` รูปแบบข้อมูลอ่านจากเนื้อหาของไฟล์ ดังนั้นไฟล์ CSV ที่ตั้งชื่อว่า `.json` จึงยังถูกประมวลผล
- คอลัมน์ค่าคือคอลัมน์ขวาสุดที่มีตัวเลขในมากกว่าครึ่งหนึ่งของแถว คอลัมน์ขวาสุดที่มีค่าติดลบจะถูกข้าม เนื่องจากค่าของแผนภูมิต้องไม่เป็นค่าติดลบ
- คอลัมน์ป้ายกำกับคือคอลัมน์ซ้ายสุดที่ไม่มีตัวเลขในมากกว่าครึ่งหนึ่งของแถว
- เมื่อทุกคอลัมน์เป็นตัวเลข คอลัมน์แรกใช้สำหรับป้ายกำกับและคอลัมน์สุดท้ายใช้สำหรับค่า
- คอลัมน์เดียวที่มีตัวเลขจะถูกสร้างเป็นแผนภูมิโดยมีหมายเลขแถว 1, 2, 3
- แถวแรกจะถือเป็นแถวส่วนหัวเมื่อไม่มีเซลล์ใดในแถวนั้นเป็นตัวเลข
- อินพุต JSON อาจเป็นอาร์เรย์ของออบเจกต์ (ใช้ `label` และ `value` หากมี มิฉะนั้นจะตรวจหาคอลัมน์เหมือน CSV) ออบเจกต์ที่จับคู่ชื่อกับตัวเลข หรืออาร์เรย์ที่ห่อไว้ในพร็อพเพอร์ตี้เดียว เช่น `{"data": [...]}`
- ตัวเลขที่เขียนเพื่อการแสดงผล เช่น `"1,200"` และ `$40` จะถูกอ่านเป็นตัวเลข
- ค่าเริ่มต้นสูงสุด 100 จุดข้อมูล เพิ่มได้ด้วย `MAX_CHART_DATA_POINTS` (0 ยกเลิกขีดจำกัด) ค่าทั้งหมดต้องเป็นศูนย์หรือมากกว่า
- ผลลัพธ์จะเป็นภาพ PNG เสมอ ไม่ว่ารูปแบบอินพุตจะเป็นอะไร
