---
description: "Klien baris perintah untuk server SnapOtter yang di-host sendiri. Instalasi, konfigurasi, perintah, mode JSON, dan kode keluar."
i18n_source_hash: 1fd73e07cab0
i18n_provenance: machine
i18n_output_hash: 5f10197488c3
i18n_hash_version: 2
---

# SnapOtter CLI {#snapotter-cli}

Klien baris perintah untuk server SnapOtter yang di-host sendiri. Klien ini mengunggah file ke sebuah tool, mengikuti job (sinkron `200` atau antre `202`), lalu menyimpan hasilnya, sehingga skrip dan job CI tidak perlu menyusun permintaan multipart dengan curl.

CLI ini adalah klien tipis di atas API publik. CLI tidak menyertakan engine gambar, media, atau dokumen.

## Instalasi {#install}

Paket ini tidak dipublikasikan di npm. Jalankan dari checkout, atau tautkan setelah build.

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

Memerlukan Node 22.22 atau yang lebih baru.

## Konfigurasi {#configure}

Buat API key di SnapOtter melalui Settings > API Keys. Token sesi dari `POST /api/auth/login` juga bisa digunakan.

```bash
snapotter config set --url http://localhost:1349 --api-key si_...
snapotter config show
```

File ditulis ke `~/.config/snapotter/config.json` dengan izin `0600`. Di Windows, lokasinya mengikuti `XDG_CONFIG_HOME` atau `%USERPROFILE%\.config`. Ubah lokasi dengan `--config` atau `SNAPOTTER_CONFIG`.

Flag mengalahkan variabel lingkungan, dan variabel lingkungan mengalahkan file:

| Pengaturan | Flag | Variabel lingkungan |
|---|---|---|
| URL server | `--url` | `SNAPOTTER_URL` |
| API key | `--api-key` | `SNAPOTTER_API_KEY` |

Eksekusi CI dapat sepenuhnya melewati file konfigurasi:

```bash
SNAPOTTER_URL=https://snapotter.example.com \
SNAPOTTER_API_KEY=si_... \
  snapotter resize photo.jpg -s '{"width":800}'
```

## Penggunaan {#use}

```bash
snapotter resize photo.jpg -s '{"width":800}'
snapotter run compress photo.jpg -s '{"quality":80}' -o small.jpg
snapotter run compress photo.jpg -s @settings.json
snapotter tools --section image
```

ID tool juga bisa menjadi perintahnya, jadi `snapotter resize photo.jpg` sama dengan `snapotter run resize photo.jpg`.

Pengaturan berupa satu objek JSON, langsung atau sebagai `@file`. `snapotter tools` menampilkan ID yang dikenal build ini. Jika CLI lebih lama dari server, berikan path mentah dengan `--path image/new-tool`.

Tanpa `-o`, hasil disimpan di direktori saat ini dengan nama file yang dipilih server. File yang sudah ada tidak ditimpa kecuali `--force` diberikan.

Progres dikirim ke stderr. Jika berhasil, stdout hanya berisi path absolut file yang disimpan, sehingga `out=$(snapotter resize photo.jpg -s '{"width":100}')` berfungsi.

### Pipeline {#pipelines}

Endpoint pipeline API menerima unggahan yang sama, sehingga `run` dapat menjalankannya:

```bash
snapotter run --pipeline @pipeline.json photo.jpg
```

```json
{ "steps": [ { "toolId": "resize", "settings": { "width": 1200 } } ] }
```

### Job dalam antrean {#queued-jobs}

Tool yang berjalan lama, dan setiap tool yang jendela sinkronnya habis, menjawab `202`. CLI melakukan polling ke `GET /api/v1/jobs/:jobId` hingga job selesai. Gunakan `--timeout` untuk membatasi waktu tunggu itu (bawaan 300 detik) dan `--request-timeout` untuk setiap permintaan HTTP (bawaan 120 detik).

Saat waktu tunggu habis, job mungkin masih berjalan. Pesan galat menyertakan ID-nya:

```bash
snapotter job 6f1c8a52-... --wait -o result.png
snapotter job 6f1c8a52-... --json
```

### Mode JSON {#json-mode}

`--json` mencetak satu objek di stdout dan menyembunyikan progres. Galat juga dikembalikan sebagai JSON, dengan kode keluar di dalamnya.

```bash
snapotter run resize photo.jpg --json | jq -r .output
```

Bentuk saat berhasil:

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

Bentuk saat galat:

```json
{ "error": { "message": "Authentication required", "exitCode": 4, "status": 401 } }
```

## Kode keluar {#exit-codes}

| Kode | Arti |
|---|---|
| 0 | Berhasil |
| 1 | Galat tak terduga |
| 2 | Galat penggunaan (flag salah, file tidak ada, tool tidak dikenal) |
| 3 | Galat konfigurasi (tidak ada URL atau API key) |
| 4 | Autentikasi gagal |
| 5 | Galat server atau jaringan |
| 6 | Job gagal atau dibatalkan |
| 7 | Waktu habis saat mengikuti job |

## Batasan {#limits}

- Satu file per pemanggilan kecuali tool menerima lebih banyak; berikan semua file setelah ID tool dan CLI mengirimnya sebagai bagian `file` terpisah.
- Operasi batch (`/batch`) dan pustaka file belum didukung.
- Seluruh file dibaca ke memori sebelum diunggah, jadi untuk saat ini video yang sangat besar sebaiknya dikirim dengan `curl`.
