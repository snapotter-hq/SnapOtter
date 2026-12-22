---
description: "ตัวสร้างรูปถ่ายพาสปอร์ตและบัตรประชาชนด้วย AI พร้อมการตรวจจับใบหน้า การลบพื้นหลัง และการเรียงต่อสำหรับพิมพ์"
i18n_source_hash: 95ef3e208b62
i18n_provenance: machine
i18n_output_hash: bec686a805a7
i18n_hash_version: 2
---

# ภาพหนังสือเดินทาง {#passport-photo}

ตัวสร้างรูปถ่ายพาสปอร์ตและบัตรประชาชนด้วย AI ขั้นตอนการทำงานแบบสองเฟส: วิเคราะห์ (ตรวจจับใบหน้า + ลบพื้นหลัง) แล้วสร้าง (ครอป ปรับขนาด และเรียงต่อสำหรับพิมพ์)

## เอนด์พอยต์ API {#api-endpoints}

เครื่องมือนี้ใช้ flow แบบสองเฟส โดยมี endpoint แยกกันสำหรับการวิเคราะห์และการสร้าง

**Model bundles:** `background-removal` และ `face-detection`

---

### เฟส 1: วิเคราะห์ {#phase-1-analyze}

`POST /api/v1/tools/image/passport-photo/analyze`

ตรวจจับจุดสังเกตใบหน้า (face landmarks) และลบพื้นหลัง คืนค่าข้อมูลจุดสังเกตและพรีวิวเพื่อให้ฟรอนต์เอนด์แสดงตัวอย่างการครอป

#### พารามิเตอร์ {#parameters}

| พารามิเตอร์ | ชนิด | จำเป็น | ค่าเริ่มต้น | คำอธิบาย |
|-----------|------|----------|---------|-------------|
| file | file | ใช่ | - | ไฟล์รูปภาพ (multipart) |
| clientJobId | string | ไม่ | - | ID งานเสริมสำหรับติดตามความคืบหน้าผ่าน SSE |

#### ตัวอย่างคำขอ {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/passport-photo/analyze \
  -F "file=@headshot.jpg"
```

#### การตอบกลับ (200 OK) {#response-200-ok}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "filename": "headshot.jpg",
  "preview": "<base64-encoded PNG>",
  "previewWidth": 800,
  "previewHeight": 1067,
  "landmarks": {
    "leftEye": { "x": 0.42, "y": 0.35 },
    "rightEye": { "x": 0.58, "y": 0.35 },
    "eyeCenter": { "x": 0.50, "y": 0.35 },
    "chin": { "x": 0.50, "y": 0.65 },
    "forehead": { "x": 0.50, "y": 0.22 },
    "crown": { "x": 0.50, "y": 0.18 },
    "nose": { "x": 0.50, "y": 0.48 },
    "faceCenterX": 0.50
  },
  "imageWidth": 2400,
  "imageHeight": 3200
}
```

#### ความคืบหน้า (SSE, ไม่บังคับ) {#progress-sse-optional}

หากระบุ `clientJobId` ความคืบหน้าจะถูกสตรีม (0-30% สำหรับการตรวจจับใบหน้า, 30-95% สำหรับการลบพื้นหลัง)

#### ข้อผิดพลาด: ไม่พบใบหน้า (422) {#error-no-face-detected-422}

```json
{
  "error": "No face detected",
  "details": "Could not detect a face in the uploaded image. Please upload a clear, front-facing photo with good lighting."
}
```

---

### เฟส 2: สร้าง {#phase-2-generate}

`POST /api/v1/tools/image/passport-photo/generate`

ครอป ปรับขนาด และเรียงต่อรูปถ่ายลงบนแผ่นพิมพ์ตามต้องการ ใช้รูปภาพที่แคชไว้จาก Phase 1 (ไม่มีการรัน AI ซ้ำ)

การครอปทำงานเป็นงานในคิว หากเสร็จภายในช่วงรอแบบซิงโครนัส คุณจะได้ผลลัพธ์ด้านล่างพร้อม `200` ส่วนงานที่ช้ากว่านั้นจะตอบ `202` พร้อม `{"jobId":"...","async":true}` และผลลัพธ์จะมาทางสตรีมความคืบหน้าของงาน ให้ติดตามตามที่อธิบายไว้ใน [Progress Tracking](/th/api/rest#progress-tracking) งานสามารถยกเลิกได้ด้วย `POST /api/v1/jobs/{jobId}/cancel` ก่อนหน้าและรวมถึง 2.3.0 endpoint นี้จะรอและตอบ `200` เสมอ ดังนั้นสคริปต์ที่จัดการเฉพาะ `200` ควรจัดการ `202` ด้วย

#### พารามิเตอร์ (เนื้อหา JSON) {#parameters-json-body}

| พารามิเตอร์ | ชนิด | จำเป็น | ค่าเริ่มต้น | คำอธิบาย |
|-----------|------|----------|---------|-------------|
| jobId | string | ใช่ | - | ID งานจาก Phase 1 |
| filename | string | ใช่ | - | ชื่อไฟล์ต้นฉบับจาก Phase 1 |
| countryCode | string | ใช่ | - | รหัสประเทศสำหรับข้อกำหนดพาสปอร์ต (เช่น `US`, `GB`, `IN`) |
| documentType | string | ไม่ | `"passport"` | ประเภทเอกสาร (จากข้อกำหนดของประเทศ) |
| bgColor | string | ไม่ | `"#FFFFFF"` | สีพื้นหลังแบบ hex |
| printLayout | string | ไม่ | `"none"` | เลย์เอาต์กระดาษพิมพ์: `none`, `4x6`, `a4` |
| maxFileSizeKb | number | ไม่ | `0` | ขนาดไฟล์สูงสุดเป็น KB โดย 1 KB = 1000 ไบต์ (0 = ไม่จำกัด) |
| dpi | number | ไม่ | `300` | DPI เอาต์พุต (72-1200) |
| customWidthMm | number | ไม่ | - | ความกว้างรูปถ่ายที่กำหนดเองเป็นมม. (แทนที่ข้อกำหนดของประเทศ) |
| customHeightMm | number | ไม่ | - | ความสูงรูปถ่ายที่กำหนดเองเป็นมม. (แทนที่ข้อกำหนดของประเทศ) |
| zoom | number | ไม่ | `1` | ตัวคูณการซูม (0.5-3) ค่า > 1 จะครอปแน่นขึ้น |
| adjustX | number | ไม่ | `0` | การปรับตำแหน่งแนวนอน |
| adjustY | number | ไม่ | `0` | การปรับตำแหน่งแนวตั้ง |
| landmarks | object | ใช่ | - | ออบเจกต์จุดสังเกตจากการตอบกลับของ Phase 1 |
| imageWidth | number | ใช่ | - | ความกว้างรูปภาพจากการตอบกลับของ Phase 1 |
| imageHeight | number | ใช่ | - | ความสูงรูปภาพจากการตอบกลับของ Phase 1 |
| clientJobId | string | ไม่ | (generated) | ID งานของคุณเอง เพื่อให้เปิดสตรีมความคืบหน้าได้ก่อนที่คำตอบจะมาถึง |

#### ตัวอย่างคำขอ {#example-request-1}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/passport-photo/generate \
  -H "Content-Type: application/json" \
  -d '{
    "jobId": "a1b2c3d4-...",
    "filename": "headshot.jpg",
    "countryCode": "US",
    "documentType": "passport",
    "bgColor": "#FFFFFF",
    "printLayout": "4x6",
    "dpi": 300,
    "zoom": 1,
    "adjustX": 0,
    "adjustY": 0,
    "landmarks": { "leftEye": {"x":0.42,"y":0.35}, "rightEye": {"x":0.58,"y":0.35}, "eyeCenter": {"x":0.50,"y":0.35}, "chin": {"x":0.50,"y":0.65}, "forehead": {"x":0.50,"y":0.22}, "crown": {"x":0.50,"y":0.18}, "nose": {"x":0.50,"y":0.48}, "faceCenterX": 0.50 },
    "imageWidth": 2400,
    "imageHeight": 3200
  }'
```

#### การตอบกลับ (200 OK) {#response-200-ok-1}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/{jobId}/headshot_passport.jpg",
  "originalSize": 1843200,
  "processedSize": 48213,
  "dimensions": {
    "widthMm": 51,
    "heightMm": 51,
    "widthPx": 602,
    "heightPx": 602,
    "dpi": 300
  },
  "spec": {
    "country": "United States",
    "countryCode": "US",
    "documentType": "passport",
    "documentLabel": "Passport"
  },
  "printDownloadUrl": "/api/v1/download/{jobId}/headshot_passport_print_4x6.jpg"
}
```

#### ข้อผิดพลาด: การวิเคราะห์หมดอายุ (410) {#error-analysis-expired-410}

Generate ทำงานจากภาพที่ลบพื้นหลังแล้วซึ่ง analyze จัดเก็บไว้สำหรับ `jobId` เอาต์พุตที่จัดเก็บไว้จะถูกล้างออกไปตามเวลา หากเวลาผ่านไปนานเกินไประหว่างการเรียกสองครั้ง ภาพนั้นจะหายไป ให้เรียก analyze อีกครั้งด้วยรูปถ่ายเดิมและใช้ `jobId` ที่ได้กลับมา

```json
{
  "error": "This photo's analysis has expired. Analyze it again, then generate.",
  "code": "ANALYSIS_EXPIRED"
}
```

`jobId` หรือ `filename` ที่ระบุไฟล์ที่จัดเก็บไว้ไม่ได้ (มีเครื่องหมายคั่นพาธ, `..`, สตริงว่าง) จะตอบกลับ 400

---

### เส้นทางหลัก {#base-route}

`POST /api/v1/tools/image/passport-photo`

คืนค่าคำแนะนำให้ใช้ sub-endpoint ที่ถูกต้อง

```json
{
  "error": "Use /api/v1/tools/image/passport-photo/analyze or /generate"
}
```

## หมายเหตุ {#notes}

- ต้องติดตั้ง model bundle `background-removal` และ `face-detection`
- Phase 1 รัน AI (จุดสังเกตใบหน้า + ลบพื้นหลัง) และแคชผลลัพธ์ไว้ Phase 2 เป็นการจัดการรูปภาพด้วย Sharp ล้วน ๆ (เร็ว ไม่ต้องใช้ AI)
- จุดสังเกตจะถูกคืนค่าเป็นพิกัดแบบ normalized (ช่วง 0-1 สัมพันธ์กับมิติของรูปภาพ)
- ฟิลด์ `preview` ในการตอบกลับของ analyze เป็น PNG ที่เข้ารหัสแบบ base64 (กว้างสูงสุด 800px) เพื่อการแสดงผลที่รวดเร็ว
- ข้อกำหนดของประเทศรวมมิติเอกสาร อัตราส่วนความสูงของศีรษะ และตำแหน่งเส้นระดับสายตาตามข้อกำหนดรูปถ่ายพาสปอร์ตอย่างเป็นทางการ
- ตัวเลือก `printLayout` จะสร้างแผ่นที่เรียงต่อกันบนกระดาษ 4x6" หรือ A4 พร้อมช่องว่าง 2มม. ระหว่างรูปถ่าย
- เมื่อตั้งค่า `maxFileSizeKb` คุณภาพ JPEG ของเอาต์พุตจะถูกลดลงทีละขั้นจนกว่าจะพอดี ขนาดพิกเซลถูกกำหนดตายตัวโดยข้อกำหนดของประเทศ ดังนั้นหากรูปถ่ายยังไม่พอดีแม้ที่คุณภาพต่ำสุด `/generate` จะคืนค่า 422 พร้อมข้อความแจ้ง แทนที่จะคืนไฟล์ที่เกินขีดจำกัด
