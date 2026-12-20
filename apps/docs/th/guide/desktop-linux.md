---
i18n_source_hash: 7c9891aa3509
i18n_provenance: human
i18n_output_hash: 9647c2aadd3b
i18n_hash_version: 2
---
# SnapOtter สำหรับ Linux {#snapotter-for-linux}

แอปเดสก์ท็อปของ SnapOtter รันเครื่องมือชุดเดียวกับ Docker image บนคอมพิวเตอร์ของคุณเอง โดยไม่ต้องใช้ Docker สร้างมาสำหรับ Linux Intel และ AMD แบบ 64 บิต และทดสอบบน Ubuntu 24.04

## ติดตั้ง {#install}

มีวิธีติดตั้งสามแบบ และทั้งหมดได้แอปเดียวกัน `.deb` และ AppImage ดาวน์โหลดได้จาก[หน้าดาวน์โหลด](https://snapotter.com/download) ส่วนลิงก์ตรงคือ `https://dl.snapotter.com/latest/snapotter_amd64.deb` และ `https://dl.snapotter.com/latest/SnapOtter.AppImage` หมายเลขเวอร์ชันที่ปรากฏในตัวอย่างด้านล่างเป็นเพียงตัวอย่าง ให้ใช้ชื่อไฟล์ที่คุณบันทึกไว้

- **`.deb` (แนะนำ)** สำหรับ Ubuntu, Debian และดิสทริบิวชันใกล้เคียง:

  ```bash
  sudo apt install ./snapotter_<version>_amd64.deb
  ```

- **apt repository** หากต้องการให้ `apt upgrade` อัปเดต SnapOtter ให้เป็นเวอร์ชันล่าสุดอยู่เสมอ เป็นตัวเลือกเสริม: การติดตั้ง `.deb` จะไม่เพิ่ม repository นี้ให้ บน Ubuntu 24.04, Debian 12 และใหม่กว่า:

  ```bash
  sudo install -d -m 0755 /etc/apt/keyrings
  sudo curl -fsSL https://dl.snapotter.com/apt/snapotter.asc -o /etc/apt/keyrings/snapotter.asc
  sudo tee /etc/apt/sources.list.d/snapotter.sources >/dev/null <<'EOF'
  Types: deb
  URIs: https://dl.snapotter.com/apt
  Suites: stable
  Components: main
  Architectures: amd64
  Signed-By: /etc/apt/keyrings/snapotter.asc
  EOF
  sudo apt update
  sudo apt install snapotter
  ```

  คีย์นี้รับรองเฉพาะ repository นี้เท่านั้น เพราะ `Signed-By` ผูกคีย์ไว้กับแหล่งนี้แหล่งเดียว หากต้องการเลิกใช้ repository ให้ลบ `/etc/apt/sources.list.d/snapotter.sources` และ `/etc/apt/keyrings/snapotter.asc`

- **AppImage** สำหรับดิสทริบิวชันอื่น ทำให้ไฟล์เรียกใช้งานได้แล้วรัน:

  ```bash
  chmod +x SnapOtter-<version>.AppImage
  ./SnapOtter-<version>.AppImage
  ```

  หากขึ้นข้อความ `No suitable fusermount binary found` ให้ติดตั้ง FUSE 3 (`sudo apt install fuse3` บน Ubuntu) หรือรันด้วย `--appimage-extract-and-run` ซึ่งจะแตกไฟล์ประมาณ 270 MB ไปยัง `/tmp` ทุกครั้งที่เริ่มใช้งาน

## การรันครั้งแรก {#first-run}

การเปิดครั้งแรกจะดาวน์โหลดรันไทม์ของ SnapOtter (ประมาณ 2.5 GB) ตรวจสอบลายเซ็นและ checksum แล้วแตกไฟล์เป็นประมาณ 7.5 GB ควรมีพื้นที่ว่างประมาณ 15 GB การเปิดครั้งต่อไปใช้เวลาไม่กี่วินาทีและไม่ต้องใช้เครือข่าย

แอปจะตรวจหาเวอร์ชันใหม่ ปิดได้ที่เมนู SnapOtter (ดู[การอัปเดต](#updates))

หน้าจอตั้งค่ามีช่องกาเครื่องหมาย **Share anonymous usage and crash reports** ตัวเลือกนี้ไม่ส่งชื่อไฟล์ เนื้อหาไฟล์ หรือข้อมูลส่วนตัว และคุณเปลี่ยนภายหลังได้ใน Settings

### สิทธิ์ครั้งเดียว (AppImage บน Ubuntu 24.04 ขึ้นไป) {#sandbox-permission}

SnapOtter ประมวลผลไฟล์ของคุณภายใน sandbox (`bwrap` จากโปรเจกต์ bubblewrap) Ubuntu 24.04 ขึ้นไปจำกัด sandbox ประเภทที่ต้องใช้ จึงต้องมีบางอย่างให้สิทธิ์นี้

- `.deb` มาพร้อมสำเนา `bwrap` ของตัวเองที่ `/usr/lib/snapotter/bwrap` และโปรไฟล์ AppArmor ที่ `/usr/share/snapotter/snapotter-bwrap.apparmor` ในระบบที่จำกัด sandbox (Ubuntu 24.04 เป็นต้นไป) แพ็กเกจจะคัดลอกโปรไฟล์ไปที่ `/etc/apparmor.d/snapotter-bwrap` และโหลดให้
- AppImage ติดตั้งไฟล์ลงระบบทั้งเครื่องด้วยตัวเองไม่ได้ จึงขอสิทธิ์หนึ่งครั้ง คลิก **Add the permission** แล้วกรอกรหัสผ่านของคุณ จากเทอร์มินัลก็ทำแบบเดียวกันได้ด้วย:

  ```bash
  ./SnapOtter-<version>.AppImage --install-sandbox-helper
  ```

  คำสั่งนี้ใช้ `pkexec` วางสำเนา `bwrap` ไว้ที่ `/usr/local/lib/snapotter/bwrap` และเมื่อ AppArmor ของระบบยอมรับโปรไฟล์ จะติดตั้งไว้ที่ `/etc/apparmor.d/snapotter-bwrap-local` โปรไฟล์ระบุเฉพาะไฟล์นั้นไฟล์เดียว ดังนั้น `/usr/bin/bwrap` จึงยังถูกจำกัดเหมือนเดิม

บนดิสทริบิวชันที่ไม่จำกัด sandbox ไม่จำเป็นต้องทำทั้งสองขั้นตอน

## เปิดไฟล์ {#open-files}

SnapOtter ปรากฏในเมนู **Open With** ของตัวจัดการไฟล์สำหรับประเภทไฟล์ที่เครื่องมือรองรับ การเปิดไฟล์ที่รองรับด้วยวิธีนี้ หรือส่งไฟล์ผ่านบรรทัดคำสั่งด้วย `snapotter <file>` หรือ `./SnapOtter-<version>.AppImage <file>` จะนำหน้าต่างที่ทำงานอยู่ขึ้นมาและโหลดไฟล์ลงในเครื่องมือที่เหมาะสม การลากไฟล์ไปยังหน้าต่าง SnapOtter จะวางไฟล์ไว้ในพื้นที่อัปโหลดของเครื่องมือที่เปิดอยู่

## ตรวจสอบไฟล์ที่ดาวน์โหลด {#verify}

ทุกรุ่นที่ออกจะมีไฟล์ `SHA256SUMS` อยู่ข้างตัวติดตั้ง และ `.deb` กับ AppImage มีลายเซ็น minisign ให้ใช้ลิงก์ที่ระบุเวอร์ชันจาก[หน้าดาวน์โหลด](https://snapotter.com/download) เพราะไฟล์ checksum ระบุชื่อไฟล์ที่มีเวอร์ชัน (`snapotter_<version>_amd64.deb` ไม่ใช่นามแฝง `latest/`)

```bash
sha256sum -c --ignore-missing SHA256SUMS
```

หากต้องการตรวจไฟล์ checksum เอง ให้ติดตั้ง [minisign](https://jedisct1.github.io/minisign/) แล้วรัน:

```bash
minisign -Vm SHA256SUMS -x SHA256SUMS.minisig -P <public key>
```

คีย์สาธารณะคือบรรทัดที่สองของค่า `current` ที่ถอดรหัส base64 ใน [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) ในรีโพซิทอรี แอปใช้คีย์เดียวกันตรวจสอบรันไทม์และการอัปเดต คุณตรวจ `.deb` หรือ AppImage โดยตรงด้วยวิธีเดียวกันได้ โดยใช้ `<file>.minisig`

## การอัปเดต {#updates}

SnapOtter ตรวจหาเวอร์ชันใหม่จาก `dl.snapotter.com` หนึ่งนาทีหลังเริ่มทำงาน แล้วตรวจวันละครั้ง คำขอนี้ไม่มีตัวระบุใด ๆ และแยกจากการวิเคราะห์ข้อมูล: ปิดได้ด้วย **Check for Updates Automatically** ในเมนู SnapOtter และใช้ **Check for Updates…** ได้ทุกเมื่อ เมื่อมีเวอร์ชันใหม่ SnapOtter จะถามก่อนดาวน์โหลดอะไรก็ตาม AppImage อัปเดตตัวเองได้: SnapOtter ตรวจลายเซ็นของไฟล์ที่ดาวน์โหลด แทนที่ไฟล์ AppImage แล้วรีสตาร์ต และถามอีกครั้งก่อนหากยังมีงานทำอยู่ การติดตั้งแบบ `.deb` แทนที่ตัวเองโดยไม่มีสิทธิ์ root ไม่ได้ SnapOtter จึงแจ้งว่ามีเวอร์ชันใหม่และเปิดหน้าดาวน์โหลดให้แทน

## ไฟล์และข้อมูลอยู่ที่ไหน {#where-things-live}

| อะไร | ที่ไหน |
|---|---|
| รันไทม์ ไฟล์ของคุณ การตั้งค่า | `~/.local/share/snapotter/` (ไฟล์และฐานข้อมูลของคุณอยู่ในโฟลเดอร์ `data/` ภายใน) |
| ล็อก | `~/.local/share/snapotter/logs/` |
| ไฟล์ที่คุณดาวน์โหลดจากแอป | โฟลเดอร์ Downloads ของคุณ |

หากตั้งค่า `XDG_DATA_HOME` ไว้ โฟลเดอร์จะเป็น `$XDG_DATA_HOME/snapotter/` แทน

## พื้นที่ดิสก์เหลือน้อย {#low-disk}

SnapOtter คอยดูพื้นที่ว่างในที่ที่เก็บข้อมูลของคุณ ต่ำกว่า 5 GB จะแสดงคำเตือน ต่ำกว่า 2 GB จะหยุดรันไทม์ก่อนที่การเขียนข้อมูลจะเริ่มล้มเหลว และเริ่มใหม่อีกครั้งเมื่อคุณเพิ่มพื้นที่ว่างแล้วเลือก **Try again**

## GPU {#gpu}

การใช้ GPU เปิดอยู่โดยค่าเริ่มต้น เมื่อติดตั้งไดรเวอร์ NVIDIA แล้ว SnapOtter จะส่ง GPU ให้เครื่องมือ AI ใช้โดยอัตโนมัติ และหากไม่มีไดรเวอร์ก็จะรันบน CPU หากต้องการบังคับใช้ CPU ให้ปิด SnapOtter ตั้งค่า `"gpu": "off"` ใน `~/.local/share/snapotter/shell.json` แล้วเริ่มใหม่

## sandbox ปกป้องอะไร และไม่ปกป้องอะไร {#sandbox-limits}

- มีเพียงหน้าต่างของ SnapOtter เองเท่านั้นที่ใช้แอปได้ แอปรับการเชื่อมต่อที่ `127.0.0.1` เท่านั้น ปฏิเสธคำขอจากหน้าเว็บในเบราว์เซอร์ของคุณ และได้คีย์เซสชันใหม่ทุกครั้งที่เปิด
- รันไทม์เป็นแบบอ่านอย่างเดียวภายใน sandbox ไฟล์อันตรายจึงแก้ไขโปรแกรมที่เปิดไฟล์ถัดไปไม่ได้
- ไม่ได้ป้องกันโปรแกรมอื่นที่คุณรันด้วยผู้ใช้ของคุณเอง โปรแกรมเหล่านั้นอ่านไฟล์ของคุณได้อยู่แล้ว และยังอ่านคีย์เซสชันของแอปที่กำลังทำงาน (จาก `/proc/<pid>/environ`) และรหัสผ่านฐานข้อมูลใน `~/.local/share/snapotter/data/.embedded-db-secrets` ได้ด้วย
- โปรเซสใน sandbox คงการเป็นสมาชิกกลุ่มของผู้ใช้คุณไว้ ซึ่งมีผลเฉพาะกับมุมมองแบบอ่านอย่างเดียวของ `/sys` และ `resolv.conf` ที่ sandbox ใช้ร่วมกับเครื่องโฮสต์

## การแก้ปัญหา {#troubleshooting}

- **"The sandbox permission is missing"** (`.deb`): รัน `sudo install -m 0644 /usr/share/snapotter/snapotter-bwrap.apparmor /etc/apparmor.d/snapotter-bwrap && sudo apparmor_parser -r /etc/apparmor.d/snapotter-bwrap` หรือติดตั้งแพ็กเกจใหม่
- **"The permission couldn't be added"** (AppImage): ลองอีกครั้ง และตรวจสอบว่า polkit authentication agent กำลังทำงานอยู่ `pkexec` ขอรหัสผ่านจากคุณไม่ได้หากไม่มี
- **"Port 1349 is in use"**: ปิดโปรแกรมที่ใช้พอร์ตนั้นแล้วคลิก **Try again** หรือคลิก **Use a different port** การเปลี่ยนพอร์ตจะรีเซ็ตค่ากำหนดที่หน้าต่างจดจำไว้ เช่น ธีม ภาษา ลายเซ็นที่บันทึกไว้ และการบันทึกอัตโนมัติของตัวแก้ไข
- **กรณีอื่น**: การ์ดข้อผิดพลาดมี **Copy diagnostics** ซึ่งไม่รวมชื่อผู้ใช้และโฮมโฟลเดอร์ของคุณ และ **Repair runtime** ซึ่งดาวน์โหลดรันไทม์ใหม่โดยเก็บไฟล์ของคุณไว้

## ถอนการติดตั้ง {#uninstall}

หากต้องการลบรันไทม์ ไฟล์ และการตั้งค่าของคุณจากในแอป ให้เลือก **ลบข้อมูล SnapOtter…** จากเมนู SnapOtter ระบบจะขอการยืนยัน หยุด SnapOtter ลบข้อมูลและพื้นที่จัดเก็บของหน้าต่าง แล้วเปิดหน้าจอตั้งค่าอีกครั้ง

การถอนแอปด้วยวิธีใดวิธีหนึ่งด้านล่างจะยังคงไฟล์ของคุณไว้ใน `~/.local/share/snapotter/` หากไม่ต้องการก็ลบโฟลเดอร์นั้น

- **`.deb`:** แพ็กเกจชื่อ `snapotter` (ไฟล์ที่ดาวน์โหลดคือ `snapotter_<version>_amd64.deb`) รัน:

  ```bash
  sudo apt remove snapotter
  ```

  คำสั่งนี้ลบแอป สำเนา `bwrap` และโปรไฟล์ AppArmor ของแอป
- **AppImage:** รันหนึ่งครั้งด้วย `--remove-sandbox-helper` ระบบจะขอรหัสผ่านของคุณ แล้วลบ `/usr/local/lib/snapotter/bwrap` และ `/etc/apparmor.d/snapotter-bwrap-local` จากนั้นจึงลบไฟล์ AppImage หากลบไฟล์ก่อน สองรายการนั้นจะค้างอยู่ เพราะไม่มีสิ่งอื่นลบให้

  ```bash
  ./SnapOtter-<version>.AppImage --remove-sandbox-helper
  ```
