---
description: "Instal SnapOtter dengan Docker hanya dengan satu perintah, masuk, lalu buka alat pertama Anda. Mencakup akselerasi GPU, mesin kecil, Docker Compose, dan build dari source."
i18n_source_hash: 83904ca2a31e
i18n_provenance: human
i18n_output_hash: f2d66d85632c
i18n_hash_version: 2
i18n_stale: true
---

# Memulai {#getting-started}

::: tip Coba sebelum menginstal
Jelajahi UI lengkap di [demo.snapotter.com](https://demo.snapotter.com), tanpa pendaftaran atau instalasi.
:::

## Mulai Cepat {#quick-start}

Jalankan satu perintah:


```bash
docker run -d --name SnapOtter -p 1349:1349 -v SnapOtter-data:/data snapotter/snapotter:latest
```

Lalu buka [http://localhost:1349](http://localhost:1349) dan masuk dengan `admin` / `admin`. Anda akan diminta mengganti password pada login pertama.

Sekarang buka sebuah alat. Pilih satu dari sidebar, atau langsung ke [Resize](http://localhost:1349/image/resize), letakkan gambar, lalu unduh hasilnya.

Hanya itu instalasinya. Satu container ini menjalankan semua yang dibutuhkan: tanpa [`DATABASE_URL`](/id/guide/configuration#env-database-url) yang diatur, container memulai PostgreSQL dan Redis sendiri pada antarmuka loopback (mode embedded) dan menyimpan semua data di volume `SnapOtter-data`. Ini adalah cara tercepat untuk mencoba SnapOtter atau self-host di homelab. Mode embedded berjalan sebagai root (default) dan mati per service begitu Anda mengatur `DATABASE_URL` atau `REDIS_URL`, sehingga PostgreSQL terkelola bisa berada di luar sementara Redis tetap di sini. Untuk produksi, gunakan [stack Docker Compose](#docker-compose), yang menjaga PostgreSQL dan Redis dalam container masing-masing.

Hasil job tidak disimpan di volume data, jadi hasilnya hilang saat container diganti (misalnya saat upgrade image) dan tautan unduhnya berhenti berfungsi. [Menyimpan output job](/id/guide/deployment#keeping-job-output) di panduan Deployment menjelaskan cara menyimpannya.

::: tip Menjalankan di RAM 4 GB atau kurang
Di Raspberry Pi, laptop lama, atau VPS kecil, jalankan satu job dalam satu waktu dan batasi thread pool gambar dengan menambahkan `-e CONCURRENT_JOBS=1 -e MAX_WORKER_THREADS=2` ke perintah di atas, lalu lewati bundle AI yang berat. [Setup Sumber Daya Rendah](/id/guide/low-resource#tuning-knobs) memuat batas lain yang layak diatur dan apa yang bisa diharapkan dari perangkat keras terbatas.
:::

::: tip Analitik Produk Anonim
SnapOtter menyertakan analitik produk anonim secara default. Untuk mematikannya, buka **Settings → System → Privacy** dan matikan **Anonymous Product Analytics**. Analitik berhenti seketika untuk seluruh instance.

Anda juga dapat mengatur variabel lingkungan `SNAPOTTER_TELEMETRY=0` (`false` dan `off` juga berfungsi) untuk menonaktifkan semua telemetri pada instance tanpa build ulang.

Pemantauan error didukung oleh [Sentry](https://sentry.io), yang mensponsori SnapOtter melalui program open-source mereka.

Untuk detail tentang apa yang dikumpulkan, lihat [Apa yang dikumpulkan SnapOtter](/id/guide/telemetry).
:::

## Akselerasi GPU {#gpu-acceleration}

GPU NVIDIA membuat alat AI yang berat jauh lebih cepat: upscaling (sekitar 47 kali), peningkatan wajah (sekitar 12 kali), transkripsi, dan penghapusan latar belakang (masing-masing sekitar 4 kali). OCR, deteksi wajah, dan pemulihan foto tetap bergantung pada CPU, jadi GPU tidak membantu alat-alat itu. Image yang sama berlaku untuk keduanya; tambahkan `--gpus all`:


```bash
docker run -d --name SnapOtter -p 1349:1349 --gpus all -v SnapOtter-data:/data snapotter/snapotter:latest
```

Ini memerlukan [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html) di host. Tanpa CUDA, SnapOtter beralih ke CPU dengan sendirinya. Akselerasi iGPU Intel/AMD melalui VA-API, Quick Sync, atau OpenCL saat ini belum didukung untuk inferensi AI.

- [Persyaratan Perangkat Keras](/id/guide/deployment#full-ai-tools-on-nvidia-cuda) memuat waktu proses GPU dan CPU secara lengkap, dan [benchmark Docker Image](/id/guide/docker-tags#benchmarks) memuat angka warm dan cold start.
- Jika alat AI masih berjalan di CPU, lihat [Verifikasi akselerasi GPU](/id/guide/deployment#verify-gpu-acceleration).
- Untuk Compose, gunakan [NVIDIA CUDA Quick Start](/id/guide/deployment#quick-start-nvidia-cuda) di panduan Deployment.

## Cara Instalasi Lainnya {#other-ways-to-install}

### Single Container dengan Compose {#single-container-compose}

Container mode embedded yang sama seperti di Mulai Cepat, ditulis sebagai file Compose agar lebih mudah dipantau dan diubah. Simpan sebagai `docker-compose.yml` lalu jalankan `docker compose up -d`:


```yaml
services:
  snapotter:
    image: snapotter/snapotter:latest
    container_name: SnapOtter
    ports:
      - "1349:1349"
    volumes:
      - SnapOtter-data:/data
      - SnapOtter-workspace:/tmp/workspace  # keeps job results across upgrades
    environment:
      - DEFAULT_USERNAME=admin
      - DEFAULT_PASSWORD=admin  # you're asked to change it on first login
    restart: unless-stopped
    # mem_limit: 4g
    # cpus: 2

volumes:
  SnapOtter-data:
  SnapOtter-workspace:
```

Seperti perintah `docker run`, ini ditujukan untuk mencoba SnapOtter dan instalasi kecil. Setiap pengaturan di [Konfigurasi](/id/guide/configuration) ditempatkan di bawah `environment`.

Di Podman dengan SELinux, lihat [Podman dan SELinux](/id/guide/deployment#podman-selinux).

### Docker Compose (produksi) {#docker-compose}

Gunakan file produksi yang dirawat dan diuji pada setiap rilis, jangan menyalin contoh Compose ringkas dari halaman ini:


```bash
install -d -m 700 snapotter && cd snapotter
curl --proto '=https' --tlsv1.2 -fsSLo docker-compose.yml \
  https://raw.githubusercontent.com/snapotter-hq/SnapOtter/v2.4.0/docker/docker-compose.yml

# Keep generated service credentials out of shell history and world-readable files.
umask 077
POSTGRES_PASSWORD="$(openssl rand -hex 32)"
REDIS_PASSWORD="$(openssl rand -hex 32)"
printf 'POSTGRES_PASSWORD=%s\nREDIS_PASSWORD=%s\n' \
  "$POSTGRES_PASSWORD" "$REDIS_PASSWORD" > .env

docker compose -f docker-compose.yml pull
docker compose -f docker-compose.yml up -d --no-build
```

Buka [http://localhost:1349](http://localhost:1349) dan masuk dengan `admin` / `admin`.

[`docker/docker-compose.yml`](https://github.com/snapotter-hq/SnapOtter/blob/v2.4.0/docker/docker-compose.yml) kanonis mencakup keempat volume runtime, health check, batas sumber daya, konfigurasi Redis yang tahan lama, image database/cache yang dipatok versinya, dan hardening container terkini. Ganti password admin default segera setelah login pertama. Untuk deployment yang dapat direproduksi, patok image aplikasi SnapOtter ke tag rilis atau digest yang telah Anda verifikasi, jangan mengikuti `latest`.

Lihat [Konfigurasi](/id/guide/configuration) untuk semua variabel lingkungan dan [Keamanan & Hardening](/id/guide/security) untuk secret, kebijakan jaringan, dan panduan backup.

### GitHub Container Registry {#ghcr}

Docker Hub dan GHCR sama-sama menerbitkan image yang sama pada setiap rilis. Untuk menarik dari GHCR, ganti nama image:


```bash
docker run -d --name SnapOtter -p 1349:1349 -v SnapOtter-data:/data ghcr.io/snapotter-hq/snapotter:latest
```

### Build dari Source {#build-from-source}

**Prasyarat:** Node.js 22.22+, pnpm 9+, Docker (untuk Postgres + Redis), Python 3.11+ (untuk fitur AI), Git.


```bash
git clone https://github.com/snapotter-hq/SnapOtter.git
cd SnapOtter
docker compose -f docker-compose.dev.yml up -d   # start Postgres + Redis
pnpm install
pnpm dev
```

- Frontend: [http://localhost:1351](http://localhost:1351)
- Backend: [http://localhost:13490](http://localhost:13490)

## Yang Dapat Anda Lakukan {#what-you-can-do}

### Pemrosesan File (200+ Alat) {#file-processing-200-tools}

| Modalitas | Jumlah | Contoh Alat |
|----------|-------|---------------|
| **Gambar** | 121 | Ekstrak foto, Resize, Crop, Compress, Convert, Remove Background, Upscale, OCR, Watermark, Collage, Colorize, GIF Tools, preset format, Anotasi Gambar |
| **Video** | 64 | Trim, Crop, Compress, Convert, Merge, Extract Audio, Auto Subtitles, Video to GIF, Resize, Stabilize, preset format |
| **Audio** | 58 | Trim, Merge, Convert, Normalize, Noise Reduction, Transcribe, Pitch Shift, Fade, Ringtone Maker, preset format |
| **PDF & Dokumen** | 41 | Merge, Split, Compress, OCR, Watermark, Redact, Rotate, Protect, Repair |
| **File lain** | 35 | CSV to JSON, JSON to XML, Merge CSVs, Split CSV, Create ZIP, Extract ZIP, Chart Maker, YAML/JSON, Convert Font, Proportion Calculator, Base64, CSV / Excel ke SQL, Word to PDF, Excel to PDF, preset format |

### Pipeline {#pipelines}

Rangkai alat menjadi alur kerja multi-langkah dan terapkan pada satu gambar atau satu batch penuh:

1. Buka **Pipelines** di sidebar.
2. Tambahkan langkah (alat apa pun, pengaturan apa pun).
3. Jalankan pada satu file, atau seluruh batch sekaligus.
4. Simpan pipeline untuk digunakan kembali nanti.

Pipeline mengizinkan 20 langkah secara default. Atur [`MAX_PIPELINE_STEPS=0`](/id/guide/configuration#env-max-pipeline-steps) untuk membuat batasnya tanpa batas.

### Pustaka File {#file-library}

Setiap file yang Anda proses dapat disimpan ke pustaka **Files** Anda. SnapOtter melacak riwayat versi lengkap sehingga Anda dapat menelusuri setiap langkah pemrosesan dari unggahan asli hingga hasil akhir.

Penyimpanan bersifat eksplisit: hasil yang Anda simpan ke pustaka dipertahankan sampai Anda menghapusnya, sedangkan hasil yang Anda proses dan biarkan tidak tersimpan dibersihkan otomatis setelah 72 jam (dapat dikonfigurasi melalui [`FILE_MAX_AGE_HOURS`](/id/guide/configuration#env-file-max-age-hours)).

### REST API & API Key {#rest-api-api-keys}

Setiap alat dapat diakses melalui HTTP:


```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_<your-api-key>" \
  -F "file=@photo.jpg" \
  -F 'settings={"width":800,"height":600,"fit":"cover"}'
```

Buat API key di bawah **Settings → API Keys**. Lihat [referensi REST API](/id/api/rest) untuk semua endpoint, atau kunjungi [http://localhost:1349/api/docs](http://localhost:1349/api/docs) untuk referensi interaktif.

### Multi-Pengguna & Tim {#multi-user-teams}

Aktifkan banyak pengguna dengan kontrol akses berbasis peran:

- **Admin**: akses penuh, kelola pengguna, tim, pengaturan, semua file/pipeline/API key
- **User**: gunakan alat, kelola file/pipeline/API key sendiri

Buat tim di bawah **Settings → Teams** untuk mengelompokkan pengguna.

Atur [`AUTH_ENABLED=true`](/id/guide/configuration#env-auth-enabled) (atau `false` untuk satu pengguna/penggunaan pribadi tanpa login).

### Bahasa {#languages}

Antarmuka tersedia dalam 21 bahasa, termasuk dukungan kanan ke kiri untuk bahasa Arab. Setiap pengguna memilih bahasa di Pengaturan, dari pemilih globe di footer, atau di halaman masuk. Admin menetapkan bahasa bawaan instans di Pengaturan → Sistem. Panduan terjemahan mencantumkan semua bahasa yang didukung.

### Platform {#platforms}

Image aplikasi berjalan native di x86-64 dan arm64: server Intel dan AMD, Mac Apple Silicon, serta host ARM 64-bit. ARM 32-bit (armv7) tidak didukung. Periksa persyaratan perangkat keras di panduan penerapan sebelum memilih mesin.

## Gunakan dari Ponsel Anda {#use-it-from-your-phone}

SnapOtter berfungsi di browser seluler, dan Anda dapat menginstalnya sebagai aplikasi. Buka instance Anda di ponsel, lalu:

- **iPhone / iPad (Safari):** ketuk Share, lalu **Add to Home Screen**.
- **Android (Chrome):** buka menu browser dan ketuk **Install app**.

Aplikasi yang terinstal terbuka di jendelanya sendiri, langsung ke instance Anda.

Satu kendala: browser hanya menawarkan prompt instalasi melalui HTTPS. Alamat HTTP biasa di LAN Anda tetap berfungsi baik di tab browser; untuk instalasi yang sebenarnya, letakkan instance di belakang reverse proxy dengan sertifikat (lihat [panduan deployment](/id/guide/deployment)).

Di ponsel dan tablet, alat gambar menampilkan tombol **Take photo** di samping tombol unggah. Foto struk atau papan tulis dan hasilnya langsung masuk ke alat.
