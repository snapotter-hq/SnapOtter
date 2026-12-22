---
description: "ปรับขนาดรูปภาพตามพิกเซล เปอร์เซ็นต์ ขนาดทางกายภาพที่ DPI ที่เลือก หรือด้วยโหมดการปรับพอดี"
i18n_source_hash: e46d9f139a0b
i18n_provenance: human
i18n_output_hash: 0e096cc1663b
i18n_hash_version: 2
---

# ปรับขนาดภาพ {#resize}

ปรับขนาดรูปภาพโดยระบุมิติพิกเซลที่แน่นอน ขนาดทางกายภาพเป็นเซนติเมตร มิลลิเมตร หรือนิ้วที่ DPI ที่เลือก ตัวคูณสเกลเป็นเปอร์เซ็นต์ หรือโหมดการปรับพอดีที่ควบคุมวิธีที่รูปภาพปรับตัวเข้ากับมิติเป้าหมาย

## เอนด์พอยต์ API {#api-endpoint}

`POST /api/v1/tools/image/resize`

รับ multipart form data พร้อมไฟล์รูปภาพและฟิลด์ JSON `settings`

## พารามิเตอร์ {#parameters}

| พารามิเตอร์ | ชนิด | จำเป็น | ค่าเริ่มต้น | คำอธิบาย |
|-----------|------|----------|---------|-------------|
| width | number | ไม่ | - | ความกว้างเป้าหมายเป็นพิกเซลเมื่อ `unit` เป็น `px` (สูงสุด 16383) หรือขนาดทางกายภาพในหน่วยที่เลือก |
| height | number | ไม่ | - | ความสูงเป้าหมายเป็นพิกเซลเมื่อ `unit` เป็น `px` (สูงสุด 16383) หรือขนาดทางกายภาพในหน่วยที่เลือก |
| unit | string | ไม่ | `"px"` | หน่วยสำหรับ `width` และ `height`: `px`, `cm`, `mm` หรือ `in` หน่วยทางกายภาพจะถูกแปลงเป็นพิกเซลที่ `dpi` และใช้ร่วมกับ `percentage` หรือ `preset` ไม่ได้ |
| dpi | integer | ไม่ | `300` | ความละเอียดการพิมพ์ที่ใช้แปลงหน่วยทางกายภาพและเขียนลงในเอาต์พุต ตั้งแต่ 1 ถึง 2400 |
| fit | string | ไม่ | `"contain"` | วิธีที่รูปภาพปรับพอดีกับมิติ: `contain`, `cover`, `fill`, `inside`, `outside` |
| withoutEnlargement | boolean | ไม่ | `false` | ป้องกันการขยายขนาดหากรูปภาพเล็กกว่าเป้าหมาย |
| percentage | number | ไม่ | - | ปรับสเกลตามเปอร์เซ็นต์ (เช่น 50 สำหรับครึ่งขนาด) |
| preset | string | ไม่ | - | ID แคนวาสโซเชียลมีเดียจากรายการด้านล่าง กำหนดความกว้างและความสูง และตั้งค่าเริ่มต้นของ `fit` เป็น `cover` |
| background | string | ไม่ | - | สีเติมขอบแบบ hex หกหลักสำหรับ `fit: "contain"` (เช่น `"#ffffff"`) หากไม่ระบุ รูปแบบที่มีอัลฟ่าจะคงความโปร่งใส และ JPEG จะเติมด้วยสีดำ |

ต้องระบุ `width`, `height`, `percentage` หรือ `preset` อย่างน้อยหนึ่งอย่าง พรีเซ็ตเป็นตัวกำหนดขนาด จึงส่งร่วมกับ `width`, `height` หรือ `percentage` ไม่ได้

### โหมดปรับให้พอดี {#fit-modes}

- **contain** - ปรับขนาดให้พอดีภายในมิติ โดยรักษาสัดส่วนภาพ (อาจเหลือพื้นที่ว่าง)
- **cover** - ปรับขนาดให้ครอบคลุมมิติ โดยรักษาสัดส่วนภาพ (อาจครอป)
- **fill** - ยืดให้ตรงกับมิติพอดี (ละเว้นสัดส่วนภาพ)
- **inside** - เหมือน `contain` แต่ลดขนาดเท่านั้น ไม่ขยาย
- **outside** - เหมือน `cover` แต่ลดขนาดเท่านั้น ไม่ขยาย

### พรีเซ็ตโซเชียลมีเดีย {#social-media-presets}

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

### ขนาดทางกายภาพ {#physical-sizes}

ตั้ง `unit` เป็น `cm`, `mm` หรือ `in` เพื่อระบุ `width` และ `height` เป็นขนาดสำหรับพิมพ์แทนตารางพิกเซล แต่ละด้านจะถูกแปลงเป็นพิกเซลที่ `dpi` ด้วย `Math.round` ดังนั้น 3.5 ซม. ที่ 300 DPI จะเป็น 413 px ระบุด้านเดียวและอีกด้านจะตามอัตราส่วนภาพของต้นฉบับเหมือนในโหมดพิกเซล

โหมดทางกายภาพใช้ขีดจำกัด 16383 พิกเซลต่อด้านและเพดานพิกเซลรวมกับขนาดที่แปลงแล้ว ไม่ใช่กับตัวเลขที่คุณส่งไป โดยจะเขียน DPI ลงในแท็กความหนาแน่นของเอาต์พุต เพื่อให้ไฟล์พิมพ์ออกมาที่ขนาดที่ต้องการ `dpi` มีค่าเริ่มต้นที่ 300 และรับจำนวนเต็มตั้งแต่ 1 ถึง 2400

ขนาดทางกายภาพใช้ร่วมกับ `percentage` หรือ `preset` ไม่ได้ และจะถูกปฏิเสธสำหรับ APNG แบบเคลื่อนไหว TIFF หลายหน้า และรูปแบบเอาต์พุตที่ไม่สามารถเก็บแท็กความหนาแน่นได้ (WebP, GIF, AVIF, JXL) ให้แปลงไฟล์เป็น PNG, JPEG หรือ TIFF ก่อน หรือปรับขนาดด้วยพิกเซล

## ตัวอย่างคำขอ {#example-request}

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

ปรับขนาดเป็นขนาดสำหรับพิมพ์:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"width": 3.5, "unit": "cm", "dpi": 300}'
```

## ตัวอย่างการตอบกลับ {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 980000
}
```

## หมายเหตุ {#notes}

- มิติสูงสุดคือ 16383 พิกเซลในแต่ละแกน (ขีดจำกัดของ Sharp/libvips)
- รูปแบบเอาต์พุตจะตรงกับรูปแบบอินพุต อินพุต HEIC, RAW, PSD และ SVG จะถูกถอดรหัสโดยอัตโนมัติก่อนการประมวลผล
- การวางแนวตาม EXIF จะถูกใช้โดยอัตโนมัติก่อนการปรับขนาด
- แฟล็ก `withoutEnlargement` มีประโยชน์สำหรับการประมวลผลแบบกลุ่มที่รูปภาพบางส่วนอาจเล็กกว่าเป้าหมายอยู่แล้ว
