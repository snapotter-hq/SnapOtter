---
description: "ปรับขนาดรูปภาพตามพิกเซล เปอร์เซ็นต์ หรือด้วยโหมดการปรับพอดี"
i18n_source_hash: 156bd44896ea
i18n_provenance: human
i18n_output_hash: 5b6c42c112c2
i18n_hash_version: 2
---

# ปรับขนาดภาพ {#resize}

ปรับขนาดรูปภาพโดยระบุมิติพิกเซลที่แน่นอน ตัวคูณสเกลเป็นเปอร์เซ็นต์ หรือโหมดการปรับพอดีที่ควบคุมวิธีที่รูปภาพปรับตัวเข้ากับมิติเป้าหมาย

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/image/resize`

รับ multipart form data พร้อมไฟล์รูปภาพและฟิลด์ JSON `settings`

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| width | integer | No | - | ความกว้างเป้าหมายเป็นพิกเซล (สูงสุด 16383) |
| height | integer | No | - | ความสูงเป้าหมายเป็นพิกเซล (สูงสุด 16383) |
| fit | string | No | `"contain"` | วิธีที่รูปภาพปรับพอดีกับมิติ: `contain`, `cover`, `fill`, `inside`, `outside` |
| withoutEnlargement | boolean | No | `false` | ป้องกันการขยายขนาดหากรูปภาพเล็กกว่าเป้าหมาย |
| percentage | number | No | - | ปรับสเกลตามเปอร์เซ็นต์ (เช่น 50 สำหรับครึ่งขนาด) |
| preset | string | No | - | ID แคนวาสโซเชียลมีเดียจากรายการด้านล่าง กำหนดความกว้างและความสูง และตั้งค่าเริ่มต้นของ `fit` เป็น `cover` |
| background | string | No | - | สีเติมขอบแบบ hex หกหลักสำหรับ `fit: "contain"` (เช่น `"#ffffff"`) หากไม่ระบุ รูปแบบที่มีอัลฟ่าจะคงความโปร่งใส และ JPEG จะเติมด้วยสีดำ |

ต้องระบุ `width`, `height`, `percentage` หรือ `preset` อย่างน้อยหนึ่งอย่าง พรีเซ็ตเป็นตัวกำหนดขนาด จึงส่งร่วมกับ `width`, `height` หรือ `percentage` ไม่ได้

### Fit Modes {#fit-modes}

- **contain** - ปรับขนาดให้พอดีภายในมิติ โดยรักษาสัดส่วนภาพ (อาจเหลือพื้นที่ว่าง)
- **cover** - ปรับขนาดให้ครอบคลุมมิติ โดยรักษาสัดส่วนภาพ (อาจครอป)
- **fill** - ยืดให้ตรงกับมิติพอดี (ละเว้นสัดส่วนภาพ)
- **inside** - เหมือน `contain` แต่ลดขนาดเท่านั้น ไม่ขยาย
- **outside** - เหมือน `cover` แต่ลดขนาดเท่านั้น ไม่ขยาย

### Social Media Presets {#social-media-presets}

`preset` ระบุชื่อแคนวาสของแพลตฟอร์มและให้ความกว้างกับความสูงที่แน่นอน คุณจึงไม่ต้องคำนวณพิกเซลเอง พรีเซ็ตเดี่ยว ๆ จะเติมเต็มแคนวาสด้วยการครอป (`fit: "cover"`) ตั้งค่า `fit: "contain"` เพื่อใช้แบบเลตเตอร์บ็อกซ์แทน และตั้งค่า `background` เพื่อเลือกสีเติมขอบ API จะปฏิเสธ ID พรีเซ็ตที่ไม่รู้จัก

- Instagram: `instagram-post-square`, `instagram-story`, `instagram-profile`, `instagram-landscape-post`, `instagram-portrait-post`
- Twitter/X: `x-post-image`, `x-header`, `x-profile`
- Facebook: `facebook-post-image`, `facebook-cover`, `facebook-profile`, `facebook-event-cover`
- YouTube: `youtube-thumbnail`, `youtube-channel-banner`, `youtube-profile`
- LinkedIn: `linkedin-post-image`, `linkedin-banner`, `linkedin-profile`
- TikTok: `tiktok-video-cover`, `tiktok-profile`
- WhatsApp: `whatsapp-profile`
- Pinterest: `pinterest-pin`
- Threads: `threads-post-image`

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"width": 800, "height": 600, "fit": "contain"}'
```

ปรับขนาดตามเปอร์เซ็นต์:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"percentage": 50}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 980000
}
```

## Notes {#notes}

- มิติสูงสุดคือ 16383 พิกเซลในแต่ละแกน (ขีดจำกัดของ Sharp/libvips)
- รูปแบบเอาต์พุตจะตรงกับรูปแบบอินพุต อินพุต HEIC, RAW, PSD และ SVG จะถูกถอดรหัสโดยอัตโนมัติก่อนการประมวลผล
- การวางแนวตาม EXIF จะถูกใช้โดยอัตโนมัติก่อนการปรับขนาด
- แฟล็ก `withoutEnlargement` มีประโยชน์สำหรับการประมวลผลแบบกลุ่มที่รูปภาพบางส่วนอาจเล็กกว่าเป้าหมายอยู่แล้ว
