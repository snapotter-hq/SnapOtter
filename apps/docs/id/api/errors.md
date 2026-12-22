---
title: "Kode error"
description: "Bentuk isi error, kode-kode yang stabil, dan apa yang perlu dilakukan untuk masing-masing kode."
i18n_source_hash: e2f577a43708
i18n_provenance: machine
i18n_output_hash: 2102f5c2949b
i18n_hash_version: 2
---

# Kode error {#error-codes}

Setiap respons error JSON memiliki bentuk yang sama:

```json
{
  "error": "Job not found",
  "code": "NOT_FOUND",
  "requestId": "req-42"
}
```

| Field | Selalu ada | Arti |
|-------|----------------|---------|
| `error` | Ya | Pesan yang mudah dibaca manusia. Aman ditampilkan kepada pengguna. Jangan di-parse. |
| `code` | Ya | Kode yang stabil dan dapat dibaca mesin. Gunakan ini untuk percabangan logika. |
| `requestId` | Ya | ID server untuk permintaan ini. Sertakan saat Anda melaporkan masalah; ID ini cocok dengan log server. |
| `details` | Kadang-kadang | Konteks tambahan untuk beberapa error 4xx, seperti pesan validasi. |

Pesan dapat berubah antar rilis. Kode tidak berubah, jadi tulis logika klien berdasarkan `code`.

## Kode dari status HTTP {#status-codes}

Jika sebuah rute tidak menetapkan kodenya sendiri, server menurunkan kode dari status:

| Status HTTP | `code` |
|-------------|--------|
| 400 | `BAD_REQUEST` |
| 401 | `AUTH_REQUIRED` |
| 403 | `FORBIDDEN` |
| 404 | `NOT_FOUND` |
| 409 | `CONFLICT` |
| 413 | `PAYLOAD_TOO_LARGE` |
| 415 | `UNSUPPORTED_MEDIA_TYPE` |
| 422 | `UNPROCESSABLE_ENTITY` |
| 429 | `RATE_LIMITED` |
| 500 | `INTERNAL_ERROR` |
| 501 | `NOT_IMPLEMENTED` |
| 503 | `SERVICE_UNAVAILABLE` |
| 507 | `INSUFFICIENT_STORAGE` |

Status 4xx lainnya menggunakan `BAD_REQUEST`, dan status 5xx lainnya menggunakan `INTERNAL_ERROR`.

Sebuah rute dapat menetapkan kode yang lebih spesifik, dan respons akan membawa kode tersebut. Misalnya, alat yang tidak dapat berjalan karena bundel AI-nya hilang akan mengembalikan kode khusus fitur. Kode-kode itu dijelaskan bersama fitur yang memunculkannya.

## Autentikasi dan akses {#auth-codes}

| `code` | Status | Yang perlu dilakukan |
|--------|--------|------------|
| `AUTH_REQUIRED` | 401 | Kirim `Authorization: Bearer <token>` dengan token sesi atau kunci API (`si_...`). |
| `FORBIDDEN` | 403 | Kredensial valid tetapi tidak memiliki izin. Minta izin tersebut kepada admin. |
| `MUST_CHANGE_PASSWORD` | 403 | Akun harus mengganti kata sandinya sebelum dapat memanggil endpoint lain. Panggil `POST /api/auth/change-password` dengan token sesi, lalu coba lagi. |
| `USER_DISABLED` | 403 | Akun dinonaktifkan. Admin harus mengaktifkannya kembali. |
| `LOGIN_THROTTLED` | 429 | Terlalu banyak percobaan masuk yang gagal. Tunggu sebelum mencoba lagi. |
| `VALIDATION_ERROR` | 400 | Isi atau parameter permintaan gagal validasi. `details` menyebutkan masalahnya. |

Akun admin pertama adalah `admin` dengan kata sandi `admin` kecuali `DEFAULT_USERNAME` atau `DEFAULT_PASSWORD` mengubahnya. Kecuali `SKIP_MUST_CHANGE_PASSWORD` diatur, akun tersebut mendapat `MUST_CHANGE_PASSWORD` pada setiap panggilan sampai kata sandi diganti.

## Job {#job-codes}

Job yang gagal melaporkan alasannya pada job itu sendiri, bukan pada error HTTP. Baca `error.code` dan `error.message` dari `GET /api/v1/jobs/{jobId}`. Lihat [Pelacakan Progres](/id/api/rest#progress-tracking).

Job yang gagal menyimpan `error.code` dan `error.httpStatus` ketika worker menghasilkan kegagalan: error input alat (400), input yang hilang (`INPUT_MISSING`, 410), waktu proses habis (`PROCESSING_TIMEOUT`, 422), nama file tersimpan yang ditolak (`INVALID_STORED_NAME`, 400), atau kesalahan server (5xx). Rute yang menunggu job juga menjawab dengan status dan kode tersebut. Kegagalan lain hanya membawa pesan, dan rute menjawab `422 Processing failed`.

::: info Catatan peningkatan
Sebelum perubahan ini, worker yang gagal karena error 4xx hanya menyimpan pesan, sehingga `INPUT_MISSING`, `PROCESSING_TIMEOUT`, dan `INVALID_STORED_NAME` semuanya kembali sebagai `422 Processing failed` tanpa `code`. Bercabanglah pada `code`, bukan pada status: status yang ditetapkan kini diteruskan, bersama kodenya.
:::

| `code` | Arti | Yang perlu dilakukan |
|--------|---------|------------|
| `CANCELED` | Job dibatalkan oleh pengguna. Ini bukan status HTTP. Event progres membawa `phase: failed` dengan kode ini. | Perlakukan sebagai pembatalan oleh pengguna. Jangan coba ulang secara otomatis. |
| `INPUT_MISSING` | Input dihapus sebelum job berjalan. | Unggah file lagi. |
| `ENGINE_UNAVAILABLE` | Engine yang diperlukan tidak dapat dijalankan di server. | Coba lagi setelah administrator memperbaiki instalasi. |
| `JOB_STALLED` | Tidak dikembalikan ke klien; ini adalah label untuk laporan error server. Worker kehilangan kunci job lebih sering daripada yang diizinkan antrean, biasanya karena server dimulai ulang atau kehabisan memori atau CPU. Job gagal dengan pesan yang menyatakan job terganggu. | Coba lagi. Jika terus terjadi, beri server lebih banyak memori atau turunkan `CONCURRENT_JOBS`. |

## Autentikasi dan MFA {#mfa-codes}

| `code` | Status | Arti | Yang perlu dilakukan |
|--------|--------|---------|------------|
| `MFA_ENROLLMENT_REQUIRED` | 403 | Kebijakan MFA mewajibkan pendaftaran, dan instans ini tidak dapat mendaftarkan pengguna (tanpa lisensi enterprise). Instans berlisensi mengembalikan 200 dengan `requiresMfaEnrollment: true` dan memandu pengguna melalui proses pendaftaran. | Jangan coba lagi. Administrator harus mengubah kebijakan atau menggunakan CLI pemulihan offline. |
| `MFA_POLICY_UNAVAILABLE` | 503 | Server tidak dapat membaca kebijakan MFA saat masuk. | Coba masuk lagi sebentar lagi. |
| `INVALID_CODE` | 401 | Kode TOTP atau kode pemulihan salah. | Minta kode baru kepada pengguna lalu coba lagi. Kegagalan berulang berakhir dengan `MFA_ATTEMPTS_EXHAUSTED`. |
| `MFA_ATTEMPTS_EXHAUSTED` | 401 | Terlalu banyak kode yang salah. Tantangan dibuang. | Mulai proses masuk lagi untuk mendapatkan tantangan baru. |
| `MFA_EXPIRED` | 401 | Tantangan MFA atau pendaftaran sudah kedaluwarsa atau tidak cocok. | Mulai proses masuk lagi. |
| `MFA_NOT_CONFIGURED` | 401 | Akun tidak memiliki secret TOTP, sehingga kode tidak dapat diperiksa. | Daftarkan MFA sebelum masuk dengan kode. |
| `MFA_ALREADY_ENABLED` | 409 | MFA sudah aktif pada akun. | Jangan mendaftar lagi. |
| `NO_PHOTOS_FOUND` | 400 | Tidak ada foto terpisah yang terdeteksi di halaman. | Turunkan ambang latar atau ukuran foto minimum lalu coba lagi. |
| `NO_PENDING_ENROLLMENT` | 400 | Konfirmasi pendaftaran diterima tanpa pendaftaran yang tertunda. | Panggil endpoint pendaftaran terlebih dahulu. |
| `MFA_NOT_ENABLED` | 400 | Tindakan ini memerlukan MFA aktif, dan MFA nonaktif untuk pengguna ini. | Lewati tindakan tersebut, atau aktifkan MFA terlebih dahulu. |
| `MFA_DECRYPTION_FAILED` | 500 | Secret TOTP yang tersimpan tidak dapat didekripsi. | Tindakan operator. Ini biasanya berarti kunci enkripsi berubah. Periksa `DATA_ENCRYPTION_KEY` dan `DATA_ENCRYPTION_KEY_PREVIOUS`. |
| `DECRYPTION_FAILED` | 500 | Nilai yang tersimpan (pengaturan, header autentikasi webhook, atau secret TOTP) tidak dapat didekripsi. | Tindakan operator, seperti di atas. Jangan coba lagi. |
| `IDLE_TIMEOUT` | 401 | Sesi kedaluwarsa setelah tidak aktif selama beberapa waktu. | Masuk lagi. |
| `INVALID_PASSWORD` | 401 | Kata sandi saat ini salah pada penggantian kata sandi. | Minta kata sandi saat ini kepada pengguna. |
| `PASSWORD_CHANGED` | 409 | Kata sandi diganti di sesi lain, atau direset oleh administrator, saat permintaan ini berjalan. | Masuk lagi. |
| `OIDC_NO_PASSWORD` | 400 | Penggantian atau reset kata sandi diminta untuk akun yang dibuat melalui SSO. | Arahkan pengguna ke penyedia identitas. |

## OIDC {#oidc-codes}

Kegagalan OIDC saat masuk tidak mengembalikan isi JSON. Rute login mengalihkan ke halaman login dengan alasan umum, dan log audit mencatat kodenya. Rute logout tetap mengakhiri sesi lokal ketika penyedia identitas tidak dapat dijangkau.

| `code` | Status | Arti | Yang perlu dilakukan |
|--------|--------|---------|------------|
| `OIDC_ISSUER_SCHEME_MISMATCH` | Tidak ada (pengalihan) | URL issuer adalah `http`, tetapi `EXTERNAL_URL` adalah `https`, sehingga klien menolak discovery. | Administrator: sajikan issuer melalui `https`, atau jalankan instans melalui `http`. |
| `OIDC_DISCOVERY_TIMEOUT` | Tidak ada (pengalihan) | Discovery issuer melewati batas waktu. | Pastikan server dapat menjangkau issuer, lalu coba lagi. |
| `OIDC_DISCOVERY_FAILED` | Tidak ada (pengalihan) | Discovery gagal karena alasan lain. | Periksa URL issuer dan akses keluar server. |
| `OIDC_END_SESSION_INVALID` | Tidak ada (logout berlanjut) | `end_session_endpoint` milik penyedia identitas bukan URL yang valid. Sesi lokal tetap dihapus. | Administrator: perbaiki metadata penyedia. |
| `OIDC_END_SESSION_SCHEME` | Tidak ada (logout berlanjut) | `end_session_endpoint` menggunakan skema yang tidak diizinkan server. Sesi lokal tetap dihapus. | Administrator: perbaiki metadata penyedia. |

## SAML {#saml-codes}

Kegagalan SAML tidak menetapkan `code`. Assertion yang gagal dialihkan ke halaman login dengan `saml_auth_failed`, dan event audit `SAML_LOGIN_FAILED` mencatat alasannya.

## SCIM {#scim-codes}

Rute SCIM menjawab dengan amplop kesalahan RFC 7644 (`schemas`, `detail`, `status`, dan terkadang `scimType`). Sebagian besar kegagalan tidak menyetel `code`; penolakan lisensi menambahkan `ENTERPRISE_REQUIRED`. Bercabanglah pada status HTTP dan, bila ada, pada `code`.

## Tim, peran, dan pengguna {#team-role-codes}

Nama tim atau peran yang duplikat mengembalikan `CONFLICT` yang umum, dan tim atau peran yang tidak ditemukan mengembalikan `NOT_FOUND`.

| `code` | Status | Arti | Yang perlu dilakukan |
|--------|--------|---------|------------|
| `ESCALATION_DENIED` | 403 | Peran pemanggil tidak mengizinkan perubahan ini. Target berada di atas otoritas pemanggil, peran tersebut bawaan, atau permintaan memberikan izin yang tidak dimiliki pemanggil. | Jangan coba lagi. Minta pengguna dengan otoritas lebih tinggi. |
| `UNKNOWN_ROLE` | 400 | ID peran tidak cocok dengan peran yang ada. | Perbaiki ID peran. Daftar peran untuk menemukannya. |
| `UNKNOWN_TEAM` | 400 | ID tim tidak cocok dengan tim yang ada. | Perbaiki ID tim. |
| `SELF_DEMOTE` | 400 | Admin mencoba menghapus peran admin miliknya sendiri. | Minta admin lain melakukan perubahan ini. |
| `SELF_DELETE` | 400 | Admin mencoba menghapus akunnya sendiri. | Minta admin lain menghapusnya. |
| `LAST_ADMIN` | 400 pada rute pengguna, 409 pada rute purge GDPR | Perubahan ini akan menyisakan nol admin, atau membersihkan tim yang berisi semua admin. | Jadikan pengguna lain sebagai admin terlebih dahulu. |
| `USER_LIMIT_REACHED` | 403 | Instans telah mencapai batas `MAX_USERS`. | Hapus pengguna, atau naikkan `MAX_USERS`. |

## Pipeline terjadwal {#schedule-codes}

Rute `/api/v1/schedules` menggunakan kode berikut. Path folder bersifat relatif terhadap `WATCH_FOLDERS_ROOT` milik operator.

| `code` | Status | Arti | Yang perlu dilakukan |
|--------|--------|---------|------------|
| `WATCH_FOLDERS_DISABLED` | 409 | Server tidak memiliki `WATCH_FOLDERS_ROOT`, sehingga jadwal tidak dapat dibuat, diubah, atau dijalankan. Menampilkan daftar dan menjeda tetap berfungsi. | Minta administrator untuk mengatur `WATCH_FOLDERS_ROOT` lalu memulai ulang. |
| `INVALID_CRON` | 400 | Ekspresi cron tidak terdiri dari lima kolom yang valid, atau menyebut tanggal yang tidak pernah ada. | Gunakan `minute hour day-of-month month day-of-week`, misalnya `0 2 * * *`. |
| `INVALID_TIMEZONE` | 400 | Zona waktu bukan nama IANA. | Gunakan nama seperti `Europe/Berlin`, atau `UTC`. |
| `INVALID_WATCH_FOLDER` | 400 | Sebuah folder kosong, absolut, tersembunyi, mengandung `..`, atau bukan direktori. | Kirim path relatif biasa seperti `incoming`. |
| `WATCH_FOLDERS_OVERLAP` | 400 | Folder input dan output sama, atau salah satunya berada di dalam yang lain. | Pilih dua folder yang terpisah. |
| `WATCH_FOLDER_ESCAPE` | 400 | Sebuah folder mengarah ke luar `WATCH_FOLDERS_ROOT`. | Simpan folder di dalam root. |
| `WATCH_FOLDER_SYMLINK` | 400 | Sebuah folder, atau `.processed`, adalah symlink. | Gunakan direktori asli. |
| `WATCH_FOLDER_NOT_FOUND` | 400 | Sebuah folder tidak ada dan tidak dapat dibuat. | Periksa path dan izin pada root. |
| `WATCH_FOLDERS_UNAVAILABLE` | 503 | `WATCH_FOLDERS_ROOT` tidak dapat dibuat, tidak ada, atau bukan direktori. | Minta administrator memperbaiki path dan izin root. |
| `SCHEDULE_RUNNING` | 409 | Satu proses dari jadwal ini sedang berjalan. | Tunggu hingga selesai, lalu jalankan lagi. |
| `LIMIT_REACHED` | 400 | Pengguna sudah mencapai jumlah jadwal maksimum. | Hapus satu jadwal yang tidak lagi digunakan. |

## Fitur dan bundel AI {#feature-codes}

Alat, proses batch, dan pipeline yang memerlukan bundel AI opsional menggunakan kode-kode ini.

| `code` | Status | Arti | Yang perlu dilakukan |
|--------|--------|---------|------------|
| `FEATURE_NOT_INSTALLED` | 409, atau 400 dari mode wajah Smart Crop | Alat, atau satu langkah dari pipeline atau batch, memerlukan bundel yang belum terpasang. Isi respons menyertakan `feature` (ID bundel) dan `featureName`. | Pasang bundel di Pengaturan, lalu coba lagi. |
| `FEATURE_CPU_UNSUPPORTED` | 409 | Pemasangan atau impor offline ditolak karena pustaka x86-64 milik bundel memerlukan AVX dan CPU server ini tidak memilikinya. Tidak ada yang diunduh atau dipasang. Isi respons menyertakan `feature` (ID bundel) dan `reason` (`cpu-no-avx`). `GET /api/v1/features` melaporkan bundel yang sama dengan `compatibility: "incompatible"` dan `compatibilityReason: "cpu-no-avx"`. | Jalankan SnapOtter di CPU dengan AVX, atau di arm64. Bundel lain tetap dapat dipasang. |
| `FEATURE_INSTALL_BUSY` | 409 | Pembatalan ditolak karena penginstal sedang menulis ke lingkungan AI bersama, dan menghentikannya di tengah proses akan merusak semua alat AI yang terpasang. | Tunggu pemasangan selesai, lalu copot bundel jika Anda tidak menginginkannya. |
| `install-lock-perms` | 503 | File kunci pemasangan AI pada volume data dimiliki pengguna lain dan dapat diakses semua orang, jadi pemasang tidak mengambil kunci itu. | Administrator memperbaiki kepemilikan volume data agar `PUID` dan `PGID` cocok dengan pengguna aplikasi, atau menghapus `<data>/ai/install.flock`, lalu mencoba lagi. |
| `FEATURE_INCOMPATIBLE` | 501, atau 400 saat Fast OCR mendapat bahasa yang tidak dapat dibacanya | Fitur yang terpasang tidak dapat menangani kualitas atau bahasa yang diminta. | Ubah pengaturan, atau pasang bundel yang mendukungnya. |
| `ENGINE_UNAVAILABLE` | 503 | Engine yang diperlukan tidak dapat dijalankan, atau runtime OCR dihapus setelah permintaan divalidasi. | Coba lagi setelah administrator memperbaiki atau memasang ulang fitur. |
| `BROWSER_NOT_AVAILABLE` | 503 | Chromium belum terpasang, sehingga HTML ke gambar tidak dapat berjalan. | Minta administrator memasang browser tersebut. |
| `BROWSER_CRASHED` | 503 | Browser tangkapan layar mengalami crash saat merender. | Ulangi permintaan. |

## Alat {#tool-codes}

| `code` | Status | Arti | Yang perlu dilakukan |
|--------|--------|---------|------------|
| `INPUT_MISSING` | 410 | Input yang diunggah dihapus sebelum job berjalan. | Unggah file lagi lalu kirim job. |
| `ANALYSIS_EXPIRED` | 410 | Analisis foto paspor kedaluwarsa sebelum pembuatan. | Analisis foto lagi, lalu buat. |
| `BACKGROUND_REMOVAL_EXPIRED` | 410 | Hasil penghapusan latar belakang kedaluwarsa sebelum langkah lanjutan. | Hapus latar belakang lagi. |
| `NOT_ANIMATED` | 400 | Remove GIF Background menerima gambar diam. | Gunakan Remove Background untuk gambar diam. |
| `TOO_MANY_FRAMES` | 400 | Animasi memiliki lebih banyak frame daripada yang diizinkan server (`GIF_BG_MAX_FRAMES`). | Kirim animasi yang lebih pendek, atau minta administrator menaikkan batasnya. |
| `TOO_MANY_PIXELS` | 400 | Kanvas animasi dikalikan jumlah frame melebihi batas server: 268.402.689 piksel (16383 x 16383) untuk Remove GIF Background, atau batas beban kerja GIF untuk alat animasi lainnya. | Kirim lebih sedikit frame atau animasi yang lebih kecil. |
| `MULTI_FRAME_UNSUPPORTED` | 400 | Alat gambar AI menerima TIFF multi-halaman atau GIF atau WebP beranimasi, dan format keluaran akan mempertahankan setiap frame. Alat-alat ini menjalankan modelnya pada satu gambar dalam satu waktu. | Pisahkan file menjadi gambar-gambar terpisah. Jika alat memiliki pengaturan format keluaran, format diam seperti PNG hanya memproses frame pertama. |
| `IMAGE_TOO_LARGE` | 400 | Gambar memiliki lebih banyak piksel daripada yang diterima decoder. | Kirim gambar yang lebih kecil. |
| `SVG_TOO_COMPLEX` | 400 | SVG tidak selesai dirasterisasi dalam `JOB_TIMEOUT_FAST_S`. Filter pada bentuk yang diulang oleh `<use>` biasanya penyebabnya, karena setiap salinan menggambar ulang filter tersebut. | Sederhanakan filter atau bentuk yang diulang, atau minta administrator menaikkan batasnya. |
| `RESULT_TOO_LARGE` | 400 | Pengaturan tersebut akan menghasilkan gambar yang lebih besar daripada yang diizinkan batas encoder atau piksel. | Gunakan gambar yang lebih kecil atau pengaturan yang menghasilkan hasil lebih kecil. |
| `DPI_UNSUPPORTED_FORMAT` | 400 | Atur DPI Gambar menerima berkas WebP, GIF, AVIF, atau JXL, dan wadah tersebut tidak dapat menyimpan resolusi cetak. | Ubah gambar ke PNG, JPEG, atau TIFF terlebih dahulu, lalu atur DPI. |
| `PROCESSING_TIMEOUT` | 422 | Content-aware resize melewati batas waktu mesin untuk gambar ini. | Coba gambar yang lebih kecil atau ukuran target yang lebih besar. |
| `DOCUMENT_UNREADABLE` | 400 | LibreOffice atau pandoc tidak dapat membuka dokumen. Dokumen mungkin rusak, dilindungi kata sandi, atau bukan format yang disebutkan ekstensinya. | Pastikan file dapat dibuka di aplikasi office, lalu kirim lagi. |
| `PDF_DAMAGED` | 400 | Engine PDF menemukan struktur dokumen yang rusak. | Jalankan file melalui Repair PDF, lalu coba lagi. |
| `PDF_PASSWORD_PROTECTED` | 400 | PDF terenkripsi dan alat ini tidak dapat membukanya. | Buka kuncinya dengan Unlock PDF terlebih dahulu. |
| `PASSWORD_REQUIRED` | 400 | File Office terenkripsi dan tidak ada kata sandi yang diberikan. | Masukkan kata sandi yang dipakai untuk membuka file, lalu coba lagi. |
| `NOT_OFFICE_PACKAGE` | 400 | File ini bukan paket .xlsx, .docx, atau .pptx yang valid, atau entrinya rusak. | Pastikan file terbuka di aplikasi Office, pertahankan ekstensi aslinya, lalu unggah lagi. |
| `OFFICE_PACKAGE_TOO_LARGE` | 400 | Paket Office melebihi batas 512 MB tanpa kompresi. | Kirim file yang lebih kecil, atau hapus media tersemat lalu coba lagi. |
| `ENCRYPTION_UNSUPPORTED` | 400 | Skema enkripsi file Office ini tidak didukung. | Simpan ulang sebagai .xlsx, .docx, atau .pptx modern di aplikasi Office, lalu coba lagi. |
| `NO_AUDIO_TRACK` | 400 | File tidak memiliki aliran audio yang dapat digunakan alat audio. | Kirim file yang memiliki audio. |
| `MEDIA_UNDECODABLE` | 400 | ffmpeg tidak dapat membaca audio atau video: tidak menemukan paket, parameter codec, atom `moov`, atau data yang dapat diurai. | Pastikan file dapat diputar di pemutar media, atau ekspor ulang, lalu coba lagi. |
| `UPSCALE_VIDEO_GPU_REQUIRED` | 400 | Perbesar Video membutuhkan GPU, dan server ini tidak punya yang tersedia untuk sidecar AI. | Jalankan SnapOtter di host dengan GPU NVIDIA, atau gunakan alat Perbesar Gambar pada bingkai tunggal. |
| `UPSCALE_VIDEO_LIMIT` | 400 | Klip melebihi `VIDEO_UPSCALE_MAX_DURATION_S`, `VIDEO_UPSCALE_MAX_FRAMES` atau `VIDEO_UPSCALE_MAX_OUTPUT_PIXELS`. Pesan menyebutkan yang mana. | Pangkas klip, pilih 2x, atau minta administrator menaikkan batasnya. |
| `VIDEO_FRAMES_UNREADABLE` | 400 | Perbesar Video tidak bisa membaca laju bingkai video atau mendekode bingkai apa pun. | Ekspor ulang klip lalu coba lagi. |
| `SOURCE_FPS_UNKNOWN` | 400 | Laju bingkai sumber tidak bisa dibaca, jadi pengali tidak bisa dihitung. | Pilih laju target daripada pengali, atau ekspor ulang klip dengan laju bingkai yang terbaca. |
| `AUDIO_DURATION_UNKNOWN` | 400 | Durasi audio tidak dapat dibaca, jadi ukuran file target tidak dapat direncanakan. | Gunakan mode bitrate sebagai gantinya, atau ekspor ulang file lalu coba lagi. |
| `AUDIO_TARGET_FORMAT_UNSUPPORTED` | 400 | Ukuran target diminta untuk format keluaran yang ukuran filenya tidak mengikuti bitrate: Vorbis bersifat VBR di sini, dan FLAC serta WAV bersifat lossless. | Pilih keluaran MP3 atau M4A, atau beralih ke mode bitrate. |
| `AUDIO_TARGET_UNREACHABLE` | 400 | Target lebih kecil daripada yang dapat dicapai audio pada bitrate terendah yang didukung. | Pilih target yang lebih besar, atau pangkas klip terlebih dahulu. |
| `ENCODED_TEXT_INVALID` | 400 | Base64 Encode / Decode menerima input yang bukan Base64. Spasi kosong diabaikan dan alfabet standar maupun URL-safe diterima. | Periksa teks dari karakter nyasar atau ujung yang terpotong. |
| `DECODED_DATA_NOT_TEXT` | 400 | Base64 valid tetapi didekode menjadi data biner, bukan teks UTF-8. | Dekode dengan alat yang menyimpan file alih-alih menampilkan teks. |
| `PAGE_OUT_OF_RANGE` | 400 | Rentang halaman menyebut halaman yang tidak dimiliki PDF. | Periksa jumlah halaman dan kirim rentang di dalamnya. |
| `INVALID_PAGE_RANGE` | 400 | Rentang halaman bukan sintaks yang valid. | Gunakan nomor halaman seperti `1-3,5`. |
| `CANNOT_REMOVE_ALL_PAGES` | 400 | Remove Pages diminta menghapus semua halaman. | Sisakan setidaknya satu halaman. |
| `NESTING_TOO_DEEP` | 400 | JSON atau XML bersarang lebih dari 100 tingkat. | Ratakan dokumen, lalu konversi. |
| `IMAGE_UNDECODABLE` | 400 | Gambar tidak dapat didekode, atau dimensinya tidak dapat dibaca. File mungkin rusak atau menggunakan encoding yang tidak didukung decoder. | Ekspor ulang gambar dari aplikasi lain, atau konversi ke PNG atau JPEG terlebih dahulu. |
| `INVALID_SETTINGS` | 400 | Sebuah pengaturan di luar rentang atau tidak cocok dengan file ini: pemotongan di luar gambar, perubahan ukuran menjadi nol, frame GIF yang tidak ada pada animasi, spesifikasi paspor yang tidak ada. Teks `error` menyebutkan pengaturannya. | Perbaiki pengaturan yang disebutkan di `error`, lalu coba lagi. |
| `CHART_DATA_INVALID` | 400 | Chart Maker tidak dapat membaca data grafik dari file: CSV atau JSON tidak dapat di-parse, tidak memiliki kolom numerik, memiliki lebih banyak baris daripada batas titik data server, atau memiliki nilai negatif. Teks `error` menjelaskan yang mana. | Kirim CSV atau JSON dengan jumlah baris di bawah batas, masing-masing berisi label dan angka nol atau lebih. |
| `NO_FACE_DETECTED` | 400 | Passport Photo tidak menemukan wajah pada gambar. | Kirim foto yang jelas, menghadap ke depan, dengan pencahayaan yang baik. |
| `TARGET_SIZE_UNREACHABLE` | 400 | Kompresi, atau batas ukuran foto paspor, tidak dapat membuat file lebih kecil dari ukuran yang diminta, bahkan setelah diperkecil. | Minta ukuran target yang lebih besar, atau potong gambar terlebih dahulu. |
| `TOO_MANY_PAGES` | 400 | OCR diminta memproses lebih banyak halaman daripada yang diproses dalam satu job. | Pilih lebih sedikit halaman dengan rentang halaman. |
| `OCR_OUTPUT_TOO_LARGE` | 500 | OCR pada TIFF multi-halaman membaca lebih dari 1.000.000 byte teks di seluruh halamannya, melebihi yang dapat disimpan satu hasil. | Pisahkan TIFF menjadi file-file yang lebih kecil dan jalankan OCR pada masing-masing. |
| `OCR_QUEUE_FAILED` | 503 | Server tidak dapat menambahkan tugas OCR ke antreannya, biasanya karena Redis atau layanan antrean tidak dapat dijangkau. | Coba lagi sebentar lagi. Jika tetap terjadi, periksa apakah Redis berjalan dan dapat dijangkau. |
| `METADATA_DAMAGED` | 400 | Edit Metadata menemukan data EXIF gambar yang ada rusak, sehingga tidak dapat menulis ulang dengan aman. | Hapus metadata dengan Remove Image Metadata terlebih dahulu, lalu edit. |
| `REMOTE_RESOURCES_DISABLED` | 400 | HTML atau Markdown ke PDF menemukan referensi ke gambar, stylesheet, atau font di jaringan, yang tidak diambil oleh server. | Sematkan sumber daya tersebut di dalam file (misalnya sebagai URI `data:`), lalu coba lagi. |

## PDF Editor {#pdf-editor-codes}

Kode ini berasal dari rute edit-pdf di bawah `/api/v1/tools/pdf/edit-pdf`.

| `code` | Status | Arti | Yang perlu dilakukan |
|--------|--------|---------|------------|
| `SESSION_NOT_FOUND` | 404 | Sesi pengeditan tidak ada, sudah kedaluwarsa, atau milik pengguna lain. | Buka PDF lagi untuk memulai sesi baru. |
| `SESSION_LIMIT` | 429 | Anda sudah memiliki jumlah maksimum sesi editor yang terbuka. | Tutup sebuah sesi dengan `DELETE /session/:id`, lalu coba lagi. |
| `NO_SOURCE` | 400 | Penyimpanan tanpa sesi tidak membawa file PDF. | Kirim PDF sebagai bagian `file`, atau sertakan `sessionId`. |
| `INVALID_RANGE` | 400 | Rentang halaman `from` dan `to` pada permintaan inspect tidak valid. Kolom `details` menjelaskan alasannya. | Kirim rentang di dalam dokumen, paling banyak 20 halaman sekaligus. |
| `INVALID_OPS` | 400 | Dokumen edit tidak ada atau tidak sesuai dengan skema. Kolom `details` menyebutkan masalahnya. | Kirim dokumen edit yang mengikuti skema. |
| `OPS_TOO_LARGE` | 413 | Dokumen edit melebihi batas ukuran (`PDF_EDITOR_MAX_OPS_MB`). | Kirim lebih sedikit edit, atau minta administrator menaikkan batasnya. |
| `OPS_MISSING` | 400 | Dokumen edit yang tersimpan untuk penyimpanan ini dihapus sebelum job berjalan. | Lakukan edit lagi lalu simpan. |
| `TOO_MANY_OBJECTS` | 400 | Edit memuat lebih banyak objek daripada yang diizinkan server. | Bagi pekerjaan ke beberapa penyimpanan, atau minta administrator menaikkan batasnya. |
| `ASSET_KIND_REQUIRED` | 400 | Unggahan aset mengirim file-nya sebelum kolom `kind`. | Kirim `kind` sebelum bagian file. |
| `INVALID_ASSET_KIND` | 400 | `kind` bukan salah satu jenis aset yang diterima. | Gunakan jenis yang disebut dalam teks `error`. |
| `INVALID_ASSET` | 400 | Aset yang diunggah kosong, bukan gambar PNG atau JPEG yang valid, atau berupa sertifikat yang bukan file `.p12` atau `.pfx`. | Unggah file valid dengan jenis yang tepat. |
| `ASSET_TOO_LARGE` | 413 | File sertifikat melebihi 100 KB. | Unggah file `.p12` atau `.pfx` yang lebih kecil. |
| `TOO_MANY_ASSETS` | 413 | Sesi sudah menampung jumlah maksimum file yang diunggah. | Mulai sesi baru, atau hapus aset yang tidak lagi Anda perlukan. |
| `ASSET_MISSING` | 400 | Edit memakai file yang diunggah tetapi tidak ada di sesi ini, atau yang dihapus sebelum job berjalan. | Unggah file lagi, lalu simpan. |
| `ASSET_NOT_FOUND` | 404 | PDF sisipan yang ingin Anda inspeksi tidak ada di sesi ini. | Unggah lagi dengan `POST /session/:id/assets`, lalu coba lagi. |

## File {#file-codes}

| `code` | Status | Arti | Yang perlu dilakukan |
|--------|--------|---------|------------|
| `STORAGE_QUOTA_EXCEEDED` | 413 | Menyimpan ke Files atau memulihkan file yang dihapus akan melebihi kuota penyimpanan pengguna. | Hapus file, atau minta ruang tambahan kepada administrator. |
| `INVALID_STORED_NAME` | 400 | Server menolak nama file yang tersimpan. | Unggah file lagi. |

## Sumber jarak jauh {#remote-source-codes}

Rute `/api/v1/remote-sources` menjelajahi penyimpanan Nextcloud, WebDAV, atau S3 yang disiapkan administrator dan mengambil satu file darinya. File yang melebihi `MAX_UPLOAD_SIZE_MB` mengembalikan `PAYLOAD_TOO_LARGE` dengan status 413. Menjelajahi sumber S3 pada instance tanpa fitur lisensi `s3_storage` mengembalikan `ENTERPRISE_REQUIRED`.

| `code` | Status | Arti | Yang perlu dilakukan |
|--------|--------|---------|------------|
| `INVALID_REMOTE_PATH` | 400 | Jalur bukan jalur relatif biasa di bawah sumber, misalnya berisi `..`, garis miring terbalik, atau karakter kontrol, atau menyebut file di tempat yang seharusnya folder. Kursor paginasi juga bisa tidak valid. | Kirim jalur yang diambil dari respons penjelajahan, tanpa mengubahnya. |
| `REMOTE_NOT_FOUND` | 404 | Sumber tidak dikonfigurasi pada instance ini, atau folder atau file tidak ada di dalamnya. | Tampilkan daftar sumber lagi, lalu jelajahi kembali sampai ke file. |
| `REMOTE_UPSTREAM_ERROR` | 502 | Penyimpanan jarak jauh menolak permintaan, menolak kredensial yang dikonfigurasi, mengalihkan ke luar folder yang dikonfigurasi, atau mengirim daftar yang tidak bisa dibaca server. | Coba lagi. Jika terus gagal, administrator memeriksa URL sumber dan kredensial di lingkungan server. |
| `REMOTE_UPSTREAM_TIMEOUT` | 504 | Penyimpanan jarak jauh tidak menjawab tepat waktu. | Coba lagi setelah menunggu sebentar. |

## Penyimpanan {#storage-codes}

Rute alat atau unggahan menjawab 503 ketika server tidak dapat menyimpan unggahan atau hasil. `code` menunjukkan kondisi penyimpanan. Respons 503 juga dapat membawa `ENGINE_UNAVAILABLE`, yang tercantum di [Fitur dan bundel AI](#feature-codes).

| `code` | Status | Arti | Yang perlu dilakukan |
|--------|--------|---------|------------|
| `workspace-cap` | 503 | Unggahan dan hasil yang disimpan telah mencapai `MAX_WORKSPACE_SIZE_GB`. Keduanya dihitung terhadap batas hingga kedaluwarsa setelah `FILE_MAX_AGE_HOURS`, jadi menyelesaikan pekerjaan tidak mengembalikan ruangnya. | Hapus file yang tersimpan, atau minta administrator menaikkan `MAX_WORKSPACE_SIZE_GB`. Nilai `0` menghapus batas. |
| `disk-free-floor` | 503 | Disk server memiliki ruang kosong kurang dari batas bawahnya, jadi server menolak penulisan baru sebelum mencobanya. | Kosongkan ruang pada volume penyimpanan server, lalu coba lagi. |
| `storage-full` | 503 | Penulisan lokal gagal karena penyimpanan melaporkan penuh: `ENOSPC` atau `EDQUOT`. | Kosongkan ruang pada volume penyimpanan server, lalu coba lagi. |
| `storage-not-writable` | 503 | Penulisan lokal gagal karena penyimpanan hanya-baca atau server tidak diizinkan menulis di sana: `EROFS`, `EACCES`, atau `EPERM`. | Minta administrator memperbaiki mount atau izin volume, lalu coba lagi. |
| `storage-write-failed` | 503 | Penulisan lokal lain gagal, misalnya karena waktu tunggu habis atau kesalahan yang bukan salah satu kondisi di atas. | Coba lagi. Jika terus gagal, administrator memeriksa volume penyimpanan. |
| `storage-unavailable` | 503 | Layanan penyimpanan tidak dapat dijangkau. Sistem berkas lokal mengembalikan kesalahan I/O, atau endpoint S3 tidak menjawab. | Coba lagi setelah beberapa saat. Jika terus gagal, administrator memeriksa endpoint dan kredensial S3. |

## Pipeline dan batch {#pipeline-codes}

Permintaan pipeline dan batch mengembalikan kode fitur di atas untuk setiap langkah yang memerlukan bundel. ID job yang sudah digunakan mengembalikan `CONFLICT` dengan status 409. Kirim ID job yang baru.

Batch yang selesai tetapi tidak menemukan salah satu file yang diproses saat pengemasan membuat tugas finalisasi gagal, dan tidak ada ZIP yang dihasilkan.

| `code` | Status | Arti | Yang perlu dilakukan |
|--------|--------|---------|------------|
| `batch-output-missing` | 500 | File yang diproses hilang sebelum batch dikemas, biasanya karena dihapus saat batch masih berjalan. | Jalankan batch lagi. |

## Pengaturan {#settings-codes}

| `code` | Status | Arti | Yang perlu dilakukan |
|--------|--------|---------|------------|
| `UNKNOWN_SETTING` | 400 | Kunci bukan pengaturan yang dikenal. | Periksa nama kunci. |
| `READONLY_SETTING` | 400 | Pengaturan tidak dapat diubah melalui API. | Ubah melalui environment atau UI admin. |
| `DEPENDENCY_VALIDATION_FAILED` | 400 | Nilai baru bertentangan dengan pengaturan lain. Isi respons menyebutkan pengaturan di `setting` dan mencantumkan masalahnya di `validationErrors`. | Perbaiki pengaturan yang tercantum, lalu coba lagi. |
| `SETTING_DECRYPTION_FAILED` | 500 | Pengaturan yang tersimpan tidak dapat didekripsi. | Tindakan operator, seperti untuk `DECRYPTION_FAILED`. |

Untuk `VALIDATION_ERROR` pada sebuah pengaturan, `details` berisi masalah skema.

## Enterprise {#enterprise-codes}

| `code` | Status | Arti | Yang perlu dilakukan |
|--------|--------|---------|------------|
| `FEATURE_NOT_LICENSED` | 403 | Pengaturan atau kebijakan memerlukan lisensi enterprise, seperti penerapan SSO atau kebijakan MFA. | Gunakan instans berlisensi, atau biarkan pengaturan nonaktif. |
| `ENTERPRISE_REQUIRED` | 403 | Endpoint memerlukan fitur lisensi enterprise yang tidak dilisensikan untuk instans ini. Pesan `error` menyebutkan fiturnya. | Aktifkan fitur di instans berlisensi, atau gunakan endpoint yang tercakup lisensi Anda. |
| `IP_NOT_ALLOWED` | 403 | Alamat IP permintaan tidak ada dalam allowlist. | Hubungkan dari jaringan yang diizinkan. |
| `INVALID_CIDR` | 400 | Entri allowlist bukan CIDR yang valid. Pesan mencantumkan entri yang salah. | Perbaiki entri lalu simpan lagi. |
| `SELF_LOCKOUT` | 400 | Menyimpan allowlist akan memblokir IP pemanggil saat ini. | Tambahkan IP Anda saat ini ke daftar terlebih dahulu. |

Rute purge GDPR mengembalikan `CONFLICT` biasa dengan status 409 ketika pengguna atau tim berada di bawah legal hold.

## Aplikasi desktop {#desktop-codes}

Hanya runtime aplikasi desktop yang memunculkan kode ini. Runtime itu melayani jendelanya sendiri, jadi klien lain mendapat salah satunya untuk semua permintaan kecuali pemeriksaan kesehatan.

| `code` | Status | Arti | Yang perlu dilakukan |
|--------|--------|---------|------------|
| `DESKTOP_HOST_REJECTED` | 403 | Header `Host` bukan origin jendela itu sendiri, yaitu `127.0.0.1` atau `localhost` pada port aplikasi. Halaman DNS rebinding mendapat kode ini. | Gunakan jendela aplikasi. |
| `DESKTOP_TOKEN_REQUIRED` | 401 | Permintaan tidak memiliki cookie sesi untuk peluncuran ini. Setiap peluncuran memakai token baru, jadi cookie dari peluncuran sebelumnya juga gagal. | Gunakan jendela aplikasi, yang masuk kembali pada setiap peluncuran. |
| `DESKTOP_TOKEN_INVALID` | 403 | Tautan masuk jendela membawa token yang salah atau tidak ada. | Mulai ulang aplikasi. |

## Kode yang tidak diterima klien {#internal-codes}

Kode-kode ini ada di kode sumber server untuk log, telemetri, atau error milik Fastify sendiri. Klien tidak menerimanya di isi respons atau baris job, jadi jangan tulis logika klien berdasarkan kode-kode ini.

| `code` | Tujuannya |
|--------|---------------|
| `ALERT_DECRYPTION_FAILED` | Dilaporkan ke pelacakan error oleh evaluator alert. Header autentikasi webhook alert tidak dapat didekripsi. |
| `SIEM_DECRYPTION_FAILED` | Dilaporkan ke pelacakan error oleh penerusan SIEM. Header autentikasi SIEM tidak dapat didekripsi. |
| `WEBHOOK_DECRYPTION_FAILED` | Dilaporkan ke pelacakan error. Permintaan yang mengalami kegagalan yang sama dijawab dengan `DECRYPTION_FAILED`. |
| `STAGED_DISCARD_FAILED` | Dilaporkan ke pelacakan error ketika unggahan yang di-stage tidak dapat dihapus. |
| `RETENTION_DEADLINE_BACKFILLED` | Dilaporkan ke pelacakan error oleh penyapuan TTL penyimpanan ketika mengisi batas waktu retensi tim yang hilang pada job yang selesai. File job tersebut kemudian mengikuti retensi tim. |
| `USERNAME_RACE_EXHAUSTED` | Dimunculkan ketika pembuatan otomatis SSO kalah dalam perebutan username pada setiap percobaan ulang. Halaman login menampilkan error sebagai gantinya. |
| `ERR_OUT_OF_RANGE` | Dilempar oleh pembaca object storage untuk rentang byte yang tidak valid. |
| `ETIMEDOUT` | Ditetapkan pada error timeout untuk ekspor GDPR. Ekspor gagal, dan dapat diminta lagi. |
| `FST_REQ_FILE_TOO_LARGE` | Kode Fastify untuk unggahan yang melebihi batas. Klien mendapat 413 dengan `PAYLOAD_TOO_LARGE`, atau pesan 413 milik rute itu sendiri. |
| `TARGET_SIZE_EXCEEDED` | Dilempar ketika kompresi ukuran target tidak mencapai targetnya. Error ini tidak memiliki status atau kode, jadi klien mendapat kegagalan generik. |
| `OCR_CACHE_PERMISSIONS` | Dilaporkan ke pelacakan error sebagai kesalahan operasional ketika volume data AI membuat cache runtime OCR dapat ditulis oleh semua pengguna. Job instalasi gagal dengan pesan yang menyebutkan masalah penyimpanan. |
| `OCR_RUNTIME_UNREACHABLE` | Dilaporkan ke pelacakan error sebagai kesalahan operasional ketika server tidak pernah menjangkau huggingface.co untuk mengunduh runtime OCR. Job instalasi gagal dengan pesan tentang akses jaringan, `HTTPS_PROXY`, `HF_ENDPOINT`, dan impor offline. |
