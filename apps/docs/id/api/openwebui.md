---
description: "Hubungkan OpenWebUI atau server alat OpenAPI lain ke SnapOtter dan ketahui endpoint mana yang berfungsi dari klien obrolan."
i18n_source_hash: 95143044fc8d
i18n_provenance: machine
i18n_output_hash: c054e03eadeb
i18n_hash_version: 2
---

# OpenWebUI dan server alat OpenAPI {#openwebui-and-openapi-tool-servers}

SnapOtter menerbitkan dokumen OpenAPI 3.1 lengkap di dua URL publik:

| Format | URL |
|--------|-----|
| JSON | `/api/v1/openapi.json` |
| YAML | `/api/v1/openapi.yaml` |

Keduanya menjelaskan API yang sama. OpenWebUI dan sebagian besar server alat OpenAPI mengambil bentuk JSON.

## Menghubungkan OpenWebUI {#connect-openwebui}

1. Di SnapOtter, buka Pengaturan dan buat kunci API di Kunci API. Kunci dimulai dengan `si_` dan hanya ditampilkan sekali.
2. Di OpenWebUI, buka Pengaturan > Integrasi (bagian admin) lalu Alat. Klik tanda plus di samping Connectors (atau External Tool Servers) dan tambahkan konektor OpenAPI.
3. Atur URL dasar ke `http://<snapotter-host>:1349`. Di bagian Lanjutan, atur URL atau jalur openapi.json ke /api/v1/openapi.json.
4. Atur autentikasi ke Bearer dan tempel kunci `si_...`.
5. Simpan, verifikasi koneksi, aktifkan alat, dan mulai obrolan.

Jika SnapOtter berjalan di bawah `BASE_PATH` seperti `/snapotter`, letakkan prefiks di URL dasar (`http://host/snapotter`) dan biarkan jalur openapi.json di /api/v1/openapi.json. Entri `servers` pada spesifikasi mengikuti `BASE_PATH`, sehingga permintaan dari server alat tetap di bawah prefiks.

Saat OpenWebUI dan SnapOtter berjalan di kontainer terpisah, `localhost` mengarah ke kontainer OpenWebUI. Gunakan nama host yang dapat diselesaikan kedua kontainer, seperti nama layanan Compose (`http://snapotter:1349`) atau alamat LAN Anda. Jika API dapat diakses dari browser host tetapi tidak dari OpenWebUI, biasanya ini penyebabnya.

## Yang berfungsi dari klien obrolan {#what-works-from-a-chat-client}

Rute hanya-baca dan rute dengan input JSON berfungsi melalui OpenAPI, begitu juga endpoint admin dan metadata yang boleh dipanggil kunci API. Contohnya `GET /api/v1/config/auth`, `GET /api/v1/features`, `GET /api/v1/tools/popular`, dan `GET /api/v1/meme-templates/list`. Pengguna dan peran kunci menentukan mana yang berhasil.

## Yang tidak berfungsi melalui OpenAPI mentah {#what-does-not-work-over-raw-openapi}

Hampir setiap rute alat menerima `multipart/form-data` dengan bagian `file` biner. Pelaksana alat OpenAPI generik menyusun argumen JSON dari balasan model dan tidak dapat membuat unggahan file biner, jadi perintah seperti "resize this image" tidak punya apa pun untuk dikirim. Langkah batch dan pipeline yang membutuhkan file menghadapi batas yang sama, dan alat berjalan lama mengembalikan `202 Accepted` dengan pekerjaan yang selesai belakangan. Lihat [Progress Tracking](/id/api/rest#progress-tracking) untuk kontrak asinkron.

Mengunggah file ke pustaka lebih dulu tidak menghapus batas itu sendirian. Kolom formulir `fileId` memilih item pustaka yang ada untuk panggilan alat, tetapi rute alat tetap memerlukan permintaan multipart dengan bagian file.

Untuk alur kerja file, gunakan salah satu jalur ini:

- **Server MCP sendiri.** Server ini menerima jalur lokal, `fileId` pustaka, atau URL, dan menangani unggahan, penantian asinkron, serta unduhan di balik layar. Diminta di [#2710](https://github.com/snapotter-hq/SnapOtter/issues/2710).
- **Alat atau skrip sendiri.** Kirim permintaan multipart dengan kunci API, lalu ambil `downloadUrl` saat pekerjaan selesai. [REST API Reference](/id/api/rest#using-tools) menunjukkan bentuk permintaannya.

## Pemecahan masalah {#troubleshooting}

- `401` pada setiap panggilan berarti kunci hilang, kedaluwarsa, atau tidak memiliki izin untuk rute itu.
- `404` pada URL spesifikasi biasanya berarti host atau port salah, atau prefiks `BASE_PATH` hilang.
- Daftar alat kosong setelah pengambilan berhasil biasanya berarti server alat tidak menjangkau host API, bukan berarti spesifikasinya tidak lengkap. Spesifikasi mencantumkan setiap rute.

Referensi interaktif di `/api/docs` memakai dokumen sumber yang sama, jadi yang tidak ada di sana juga tidak ada di spesifikasi yang disajikan.
