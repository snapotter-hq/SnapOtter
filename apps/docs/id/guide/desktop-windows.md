---
i18n_source_hash: 6ff747a11a98
i18n_provenance: human
i18n_output_hash: c42beb0e9156
i18n_hash_version: 2
---
# SnapOtter untuk Windows {#snapotter-for-windows}

Aplikasi desktop SnapOtter menjalankan alat yang sama dengan image Docker di PC Anda sendiri, tanpa Docker. Aplikasi ini menjalankan SnapOtter di dalam WSL 2, Windows Subsystem for Linux yang disertakan dengan Windows, dan hanya jendela SnapOtter yang dapat berkomunikasi dengannya. Aplikasi ini dibuat untuk PC Intel dan AMD 64-bit dan diuji di Windows 10 22H2 (build 19045).

## Persyaratan {#requirements}

- Windows 11, atau Windows 10 versi 2004 (build 19041) atau lebih baru, pada PC x64. Windows on Arm belum didukung.
- WSL 2. Jika belum terpasang, SnapOtter menawarkan untuk memasangnya untuk Anda (lihat [Pertama kali dijalankan](#first-run)).
- Virtualisasi perangkat keras diaktifkan (Intel VT-x atau AMD-V). Sebagian besar PC sudah mengaktifkannya.
- Sekitar 16 GB ruang disk kosong untuk pengaturan pertama: unduhan 2,7 GB, 8,4 GB hasil ekstraksinya, dan 5 GB ruang kerja.
- RAM 8 GB atau lebih. Pengenalan teks (OCR) dan alat AI membutuhkan WSL dengan minimal 4,5 GB.

## Instal {#install}

1. Unduh installer dari [halaman unduhan](https://snapotter.com/download) (tautan langsung: `https://dl.snapotter.com/latest/SnapOtter-Setup.exe`) lalu buka. Installer ini hanya dipasang untuk pengguna Anda dan tidak meminta hak administrator.
2. Buka SnapOtter dari menu Start.

### SmartScreen {#smartscreen}

Installer ditandatangani dengan Azure Artifact Signing. Windows SmartScreen membangun reputasi per penerbit dan per file, sehingga selama rilis baru masih muda, mungkin masih muncul "Windows protected your PC" atau "unrecognized app". Jika itu terjadi, klik kanan installer, buka **Properties**, dan periksa di tab **Digital Signatures** bahwa tanda tangannya valid dan penandatangannya adalah CHOCOLATE WAFERS GENERAL TRADING PTE. LTD. Lalu pilih **More info** dan **Run anyway**. Agar yakin file ini adalah yang kami terbitkan, [verifikasi unduhan](#verify) terlebih dahulu.

### Verifikasi unduhan Anda {#verify}

Setiap rilis memiliki file `SHA256SUMS` di samping installer. Halaman unduhan menautkan installer berversi, yang namanya cocok dengan file checksum. Di PowerShell:

```powershell
(Get-FileHash .\SnapOtter-Setup-<version>.exe -Algorithm SHA256).Hash
```

Bandingkan hasilnya dengan baris untuk file itu di `SHA256SUMS`. File checksum juga ditandatangani dengan [minisign](https://jedisct1.github.io/minisign/) (`SHA256SUMS.minisig`); kunci publiknya adalah baris kedua dari nilai `current` yang didekodekan base64 di [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) dalam repositori.

## Pertama kali dijalankan {#first-run}

Peluncuran pertama memeriksa PC Anda, lalu mengunduh runtime SnapOtter (sekitar 2,7 GB), memeriksa tanda tangan dan checksum-nya, lalu mengekstraknya. Di laptop uji kami (Intel Core i7-8550U dengan RAM 16 GB), seluruh proses pertama kali ini memakan sekitar 4 menit pada jaringan lokal yang cepat. Kecepatan unduhan Anda menentukan sebagian besar waktunya.

Aplikasi memeriksa versi baru. Anda dapat mematikannya di menu SnapOtter (lihat [Pembaruan](#updates)).

Layar pengaturan memiliki kotak centang **Share anonymous usage and crash reports**. Opsi ini tidak mengirim nama file, isi file, atau data pribadi, dan Anda dapat mengubahnya nanti di Settings.

Jika WSL belum terpasang, SnapOtter menampilkan kartu **Install WSL**. Pemasangan meminta izin administrator lalu memerlukan restart. Pilih **Restart now**, atau **Later** untuk memulai ulang sendiri. Setelah Anda masuk lagi, SnapOtter terbuka kembali dan melanjutkan dari titik terakhir.

## Memulai dan menutup {#startup-and-shutdown}

Setelah pengaturan selesai, SnapOtter siap dalam sekitar 30 detik di laptop uji. Menutup jendela menghentikan semuanya dengan bersih dalam sekitar 5 detik.

## Membuka file {#open-files}

SnapOtter muncul di menu **Open With** Windows untuk jenis file yang diterima alatnya. Membuka file yang didukung dengan cara itu membawa jendela SnapOtter ke depan dan memuat file ke alat yang sesuai, termasuk saat SnapOtter sudah berjalan. Menyeret file ke jendela SnapOtter menaruhnya di area unggah alat yang terbuka.

## Memori dan alat AI {#memory-and-ai}

WSL memiliki satu batas memori, yang dipakai bersama oleh semua distribusi Linux Anda dan Docker Desktop. Batas ini diatur di `%USERPROFILE%\.wslconfig`, dan secara default setengah dari RAM Anda. Jika WSL memiliki kurang dari 4,5 GB, SnapOtter menampilkan kartu yang menyatakan OCR dan alat AI tidak akan berjalan. Anda dapat:

- **Membiarkan WSL memakai lebih banyak memori.** SnapOtter mengubah `.wslconfig` hanya jika Anda mencentang kotak yang menyatakan Anda paham bahwa WSL akan dimulai ulang. Restart itu menghentikan sebentar distribusi Linux lain dan Docker Desktop Anda. SnapOtter lebih dulu menyimpan cadangan file itu di sampingnya (`.wslconfig.snapotter-<time>.bak`).
- **Melanjutkan tanpa OCR dan AI.** Semua yang lain tetap berfungsi.

Untuk mengubahnya sendiri, atur `memory=` di bawah `[wsl2]` di `%USERPROFILE%\.wslconfig`, lalu jalankan `wsl --shutdown`:

```ini
[wsl2]
memory=6GB
```

OCR berfungsi di laptop uji 16 GB, tempat WSL dapat memakai 12 GB.

## Yang akan Anda lihat di Windows {#what-youll-see}

- Distribusi Linux bernama **SnapOtter** muncul di daftar profil Windows Terminal dan di bawah **Linux** di File Explorer. Distribusi ini menyimpan runtime SnapOtter dan file Anda. Biarkan di tempatnya: menghapusnya akan menghapus pustaka SnapOtter Anda.
- SnapOtter hanya menyentuh distribusinya sendiri. Ia tidak memulai, menghentikan, atau mengubah distribusi Anda yang lain, kecuali restart WSL yang Anda setujui pada kartu memori.
- Distribusi itu tidak dapat menjangkau drive C: Anda atau menjalankan program Windows. SnapOtter mematikan keduanya untuknya.

## Ruang disk {#disk-space}

Distribusi SnapOtter menyimpan semuanya di satu disk virtual, `%LOCALAPPDATA%\SnapOtter\wsl\ext4.vhdx`, yang membesar seiring Anda memakai SnapOtter. SnapOtter menandai disk itu sebagai sparse, sehingga Windows mendapatkan kembali ruangnya saat file di dalamnya dihapus. WSL hanya mengizinkan itu saat disk tidak sedang dipakai, jadi jika distribusi lain atau Docker Desktop membuat WSL tetap berjalan, hal itu terjadi saat pertama kali WSL menganggur. WSL menyebut disk sparse sebagai eksperimental.

## Pembaruan {#updates}

SnapOtter memeriksa `dl.snapotter.com` untuk versi baru satu menit setelah dimulai, lalu sekali sehari. Permintaan itu tidak membawa pengenal apa pun dan terpisah dari analitik: matikan dengan **Check for Updates Automatically** di menu SnapOtter, dan gunakan **Check for Updates…** kapan saja. Saat ada versi baru, SnapOtter bertanya sebelum mengunduh apa pun. SnapOtter memeriksa tanda tangan unduhan, menjalankan installer, dan SnapOtter dimulai lagi setelah selesai. Jika masih ada yang berjalan, seperti pekerjaan atau unggahan, SnapOtter bertanya lagi lebih dulu. Pustaka Anda tetap berada di distribusi SnapOtter.

## Ruang disk menipis {#low-disk}

SnapOtter memeriksa ruang kosong di drive tempat datanya disimpan. Di bawah 5 GB, SnapOtter menampilkan peringatan. Di bawah 2 GB, SnapOtter menghentikan runtime sebelum penulisan mulai gagal, lalu memulainya lagi setelah Anda mengosongkan ruang dan memilih **Try again**.

## Lokasi berbagai hal {#where-things-live}

| Apa | Di mana |
|---|---|
| Aplikasi, log, dan pengaturan | `%LOCALAPPDATA%\SnapOtter\` |
| Runtime dan file Anda | disk WSL di `%LOCALAPPDATA%\SnapOtter\wsl\` |
| File yang Anda unduh dari aplikasi | folder Downloads Anda |

## Apa yang dilindungi, dan apa yang tidak {#security-limits}

- Hanya jendela SnapOtter sendiri yang dapat menggunakan aplikasi. Aplikasi hanya mendengarkan di `127.0.0.1`, menolak permintaan dari halaman web di browser Anda, dan mendapat kunci sesi baru setiap kali diluncurkan.
- Akun pengguna Windows lain di PC tidak dapat menggunakannya tanpa kunci itu, dan distribusi WSL dimiliki oleh pengguna yang membuatnya.
- Ini tidak melindungi dari program lain yang Anda jalankan sebagai pengguna Anda sendiri. Program itu sudah dapat membaca file Anda, dan dapat membuka distribusi SnapOtter dengan `wsl -d SnapOtter`, yang memberi mereka runtime, pustaka Anda, kunci sesi aplikasi yang sedang berjalan, dan kata sandi database.

## Pemecahan masalah {#troubleshooting}

- **"Windows protected your PC"** saat membuka installer: lihat [SmartScreen](#smartscreen).
- **"Update Windows to run SnapOtter"**: SnapOtter membutuhkan Windows 10 versi 2004 (build 19041) atau lebih baru. Instal pembaruan Windows terbaru, lalu buka SnapOtter lagi.
- **"SnapOtter doesn't run on Windows on Arm yet"**: aplikasi membutuhkan PC x64. Anda tetap dapat menjalankan SnapOtter dengan [Docker](/id/guide/getting-started) di komputer lain.
- **"Turn on virtualization to run SnapOtter"**: mulai ulang ke pengaturan firmware PC Anda (sering F2, F10, Del, atau Esc tepat setelah dinyalakan), aktifkan Intel Virtualization Technology (VT-x), AMD-V, atau SVM Mode, lalu buka SnapOtter lagi. Jika sudah aktif, buka "Turn Windows features on or off" dan periksa Virtual Machine Platform.
- **"WSL still isn't ready"** setelah restart: buka PowerShell sebagai administrator, jalankan `wsl --install --no-distribution`, mulai ulang jika Windows memintanya, lalu buka SnapOtter lagi.
- **"WSL localhost forwarding is off"**: `%USERPROFILE%\.wslconfig` Anda berisi `localhostForwarding=false`, sehingga jendela tidak dapat menjangkau SnapOtter di dalam WSL. Ubah menjadi baris di bawah, jalankan `wsl --shutdown`, lalu pilih **Check again**.

  ```ini
  [wsl2]
  localhostForwarding=true
  ```

- **"WSL has less memory than OCR and AI tools need"**: lihat [Memori dan alat AI](#memory-and-ai).
- **"Port 1349 is in use"**: tutup program yang memakainya lalu klik **Try again**, atau klik **Use a different port**. Port baru mengatur ulang preferensi yang disimpan jendela, seperti tema, bahasa, tanda tangan tersimpan, dan simpan otomatis editor.
- **Hal lain**: kartu galat memiliki **Copy diagnostics**, yang tidak menyertakan nama pengguna dan folder home Anda, serta **Repair runtime**, yang mengunduh ulang runtime dan tetap menyimpan file Anda.

## Hapus instalasi {#uninstall}

Untuk menghapus runtime, file, dan pengaturan SnapOtter saat aplikasi masih terpasang, pilih **Hapus Data SnapOtter…** di menu SnapOtter. Menu itu meminta konfirmasi, menghentikan SnapOtter, menghapus distribusi SnapOtter dan disknya, lalu membuka kembali layar pengaturan. Distribusi Anda yang lain tidak disentuh.

Buka **Settings > Apps**, pilih **SnapOtter** lalu pilih **Uninstall**. Uninstaller menanyakan apakah data aplikasi ikut dihapus:

- Biarkan kotak tidak dicentang untuk mempertahankan pustaka Anda. Distribusi SnapOtter dan disknya tetap ada, dan memasang ulang SnapOtter akan memakainya lagi.
- Centang untuk menghapus semuanya, termasuk distribusi SnapOtter dan disknya. Distribusi Anda yang lain tidak disentuh.