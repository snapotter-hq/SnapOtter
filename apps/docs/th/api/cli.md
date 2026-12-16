---
description: "ไคลเอนต์บรรทัดคำสั่งสำหรับเซิร์ฟเวอร์ SnapOtter ที่โฮสต์เอง การติดตั้ง การกำหนดค่า คำสั่ง โหมด JSON และรหัสออก"
i18n_source_hash: 1fd73e07cab0
i18n_provenance: machine
i18n_output_hash: 589da7bf607e
i18n_hash_version: 2
---

# SnapOtter CLI {#snapotter-cli}

ไคลเอนต์บรรทัดคำสั่งสำหรับเซิร์ฟเวอร์ SnapOtter ที่โฮสต์เอง โดยจะอัปโหลดไฟล์ไปยังเครื่องมือ ติดตามงาน (แบบซิงก์ `200` หรือเข้าคิว `202`) และบันทึกผลลัพธ์ สคริปต์และงาน CI จึงไม่ต้องประกอบคำขอ multipart ด้วย curl เอง

CLI นี้เป็นไคลเอนต์แบบบางที่ทำงานบน API สาธารณะ และไม่ได้รวมเอนจินสำหรับรูปภาพ สื่อ หรือเอกสาร

## การติดตั้ง {#install}

แพ็กเกจนี้ไม่ได้เผยแพร่บน npm ให้รันจาก checkout หรือลิงก์หลังจาก build

```bash
pnpm install

# Run from the checkout without building
pnpm cli --help

# Or build and link the binary
pnpm --filter @snapotter/cli build
cd packages/cli
pnpm link --global
snapotter --help
```

ต้องใช้ Node 22.22 ขึ้นไป

## การกำหนดค่า {#configure}

สร้างคีย์ API ใน SnapOtter ที่ Settings > API Keys โทเค็นเซสชันที่ได้จาก `POST /api/auth/login` ก็ใช้ได้เช่นกัน

```bash
snapotter config set --url http://localhost:1349 --api-key si_...
snapotter config show
```

ไฟล์จะถูกเขียนไปที่ `~/.config/snapotter/config.json` ด้วยสิทธิ์ `0600` บน Windows จะใช้ `XDG_CONFIG_HOME` หรือ `%USERPROFILE%\.config` เปลี่ยนตำแหน่งได้ด้วย `--config` หรือ `SNAPOTTER_CONFIG`

แฟล็กมีลำดับความสำคัญเหนือตัวแปรสภาพแวดล้อม และตัวแปรสภาพแวดล้อมมีลำดับความสำคัญเหนือไฟล์:

| การตั้งค่า | แฟล็ก | ตัวแปรสภาพแวดล้อม |
|---|---|---|
| URL ของเซิร์ฟเวอร์ | `--url` | `SNAPOTTER_URL` |
| คีย์ API | `--api-key` | `SNAPOTTER_API_KEY` |

การรันใน CI ข้ามไฟล์กำหนดค่าไปได้ทั้งหมด:

```bash
SNAPOTTER_URL=https://snapotter.example.com \
SNAPOTTER_API_KEY=si_... \
  snapotter resize photo.jpg -s '{"width":800}'
```

## การใช้งาน {#use}

```bash
snapotter resize photo.jpg -s '{"width":800}'
snapotter run compress photo.jpg -s '{"quality":80}' -o small.jpg
snapotter run compress photo.jpg -s @settings.json
snapotter tools --section image
```

id ของเครื่องมือใช้เป็นคำสั่งได้เช่นกัน ดังนั้น `snapotter resize photo.jpg` จึงเหมือนกับ `snapotter run resize photo.jpg`

การตั้งค่าเป็นออบเจกต์ JSON เดียว แบบอินไลน์หรือเป็น `@file` คำสั่ง `snapotter tools` จะแสดง id ที่ build นี้รู้จัก หาก CLI เก่ากว่าเซิร์ฟเวอร์ ให้ส่งพาธดิบด้วย `--path image/new-tool`

หากไม่ใช้ `-o` ผลลัพธ์จะถูกบันทึกในไดเรกทอรีปัจจุบันด้วยชื่อไฟล์ที่เซิร์ฟเวอร์เลือก ไฟล์ที่มีอยู่แล้วจะไม่ถูกเขียนทับ เว้นแต่จะส่ง `--force`

ความคืบหน้าจะแสดงทาง stderr เมื่อสำเร็จ stdout จะมีเพียงพาธแบบเต็มของไฟล์ที่บันทึก ดังนั้น `out=$(snapotter resize photo.jpg -s '{"width":100}')` จึงใช้งานได้

### ไปป์ไลน์ {#pipelines}

เอนด์พอยต์ไปป์ไลน์ของ API รับการอัปโหลดแบบเดียวกัน ดังนั้น `run` จึงสั่งงานได้:

```bash
snapotter run --pipeline @pipeline.json photo.jpg
```

```json
{ "steps": [ { "toolId": "resize", "settings": { "width": 1200 } } ] }
```

### งานที่เข้าคิว {#queued-jobs}

เครื่องมือที่ใช้เวลานาน และเครื่องมือใดก็ตามที่หมดช่วงเวลาแบบซิงก์ จะตอบกลับด้วย `202` CLI จะโพล `GET /api/v1/jobs/:jobId` จนกว่างานจะเสร็จ ใช้ `--timeout` เพื่อจำกัดเวลารอ (ค่าเริ่มต้น 300 วินาที) และ `--request-timeout` สำหรับคำขอ HTTP แต่ละครั้ง (ค่าเริ่มต้น 120 วินาที)

เมื่อการรอหมดเวลา งานอาจยังทำงานอยู่ ข้อผิดพลาดจะมี id ของงาน:

```bash
snapotter job 6f1c8a52-... --wait -o result.png
snapotter job 6f1c8a52-... --json
```

### โหมด JSON {#json-mode}

`--json` จะพิมพ์ออบเจกต์เดียวทาง stdout และซ่อนความคืบหน้า ข้อผิดพลาดก็จะส่งกลับเป็น JSON พร้อมรหัสออกด้วย

```bash
snapotter run resize photo.jpg --json | jq -r .output
```

รูปแบบเมื่อสำเร็จ:

```json
{
  "jobId": "6f1c8a52-...",
  "status": "completed",
  "output": "/abs/path/photo.png",
  "bytes": 48120,
  "downloadUrl": "/api/v1/download/6f1c8a52-.../photo.png",
  "warnings": null,
  "result": { "originalSize": 91234, "processedSize": 48120 }
}
```

รูปแบบเมื่อเกิดข้อผิดพลาด:

```json
{ "error": { "message": "Authentication required", "exitCode": 4, "status": 401 } }
```

## รหัสออก {#exit-codes}

| รหัส | ความหมาย |
|---|---|
| 0 | สำเร็จ |
| 1 | ข้อผิดพลาดที่ไม่คาดคิด |
| 2 | ข้อผิดพลาดการใช้งาน (แฟล็กไม่ถูกต้อง ไม่พบไฟล์ ไม่รู้จักเครื่องมือ) |
| 3 | ข้อผิดพลาดการกำหนดค่า (ไม่มี URL หรือคีย์ API) |
| 4 | การยืนยันตัวตนล้มเหลว |
| 5 | ข้อผิดพลาดของเซิร์ฟเวอร์หรือเครือข่าย |
| 6 | งานล้มเหลวหรือถูกยกเลิก |
| 7 | หมดเวลาระหว่างติดตามงาน |

## ข้อจำกัด {#limits}

- หนึ่งไฟล์ต่อการเรียกหนึ่งครั้ง เว้นแต่เครื่องมือจะรับได้มากกว่า ให้ส่งทุกไฟล์หลัง id ของเครื่องมือ แล้ว CLI จะส่งเป็นส่วน `file` แยกกัน
- ยังไม่รองรับการทำงานแบบแบตช์ (`/batch`) และการจัดการคลังไฟล์
- ไฟล์ทั้งไฟล์จะถูกอ่านเข้าหน่วยความจำก่อนอัปโหลด ดังนั้นตอนนี้วิดีโอขนาดใหญ่มากควรส่งด้วย `curl`
