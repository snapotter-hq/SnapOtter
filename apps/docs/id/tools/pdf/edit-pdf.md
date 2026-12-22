---
description: "Edit PDF di browser atau lewat API: ubah teks, beri anotasi, isi formulir, tanda tangani, redaksi, dan susun ulang halaman."
i18n_source_hash: 0d4cfb7c3b69
i18n_provenance: machine
i18n_output_hash: fcdaf4a750f9
i18n_hash_version: 2
---

# PDF Editor {#edit-pdf}

Editor PDF lengkap. Di aplikasi web, editor ini terbuka di `/pdf-editor` dan mencakup pengeditan teks yang ada, penambahan teks dan gambar, anotasi dan komentar, pengisian dan pembuatan formulir, tanda tangan visual dan sertifikat, redaksi, pengelolaan halaman, bookmark, metadata, header, footer, nomor Bates, watermark, opsi ekspor, dan perbandingan dua PDF. Lihat [panduan PDF Editor](/id/guide/pdf-editor) untuk setiap fitur, pintasan keyboard, dan batasannya.

Setiap penyimpanan dibangun di server dari dokumen edit, sehingga PDF yang diunduh tidak pernah berasal dari browser.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/pdf/edit-pdf`

Menerima data form multipart. Ini rute kustom: edit dikirim dalam kolom JSON `ops`, bukan kolom `settings` standar.

## Parameter {#parameters}

| Parameter | Tipe | Wajib | Default | Deskripsi |
|-----------|------|----------|---------|-------------|
| ops | string JSON atau bagian file | Ya | - | Dokumen edit (versi 1). Kirim sebagai bagian file bila lebih dari 1 MB |
| sessionId | string | Salah satu dari `sessionId` atau `file` | - | Sesi editor yang dibuat dengan `POST /api/v1/tools/pdf/edit-pdf/session` |
| file | file | Salah satu dari `sessionId` atau `file` | - | PDF untuk sekali edit, tanpa sesi. Edit yang memerlukan gambar, PDF, atau sertifikat tambahan memerlukan sesi |
| password | string | Tidak | - | Password buka dari `file` yang terenkripsi |
| clientJobId | string | Tidak | - | ID opsional untuk pelacakan progres lewat SSE |
| fileId | string | Tidak | - | ID pustaka file opsional untuk menyimpan hasil edit |
| saveMode | string | Tidak | - | `new` atau `overwrite`, dipakai bersama `fileId` |

Rute sesi, skema lengkap dokumen edit, dan contohnya ada di [referensi REST API](/id/api/rest#pdf-editor).

## Contoh Permintaan {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/edit-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'ops={"version":1,"pages":[{"id":"p1","kind":"source","source":"base","index":0,"rotate":0}],"objects":[],"document":{},"export":{}}'
```

## Contoh Respons {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract.pdf",
  "originalSize": 245000,
  "processedSize": 251000,
  "warnings": [],
  "replaceSkipped": 0,
  "readOnlyFilled": []
}
```

Penyimpanan yang tidak dapat selesai dalam jendela tunggu sinkron mengembalikan `202` dengan `jobId` dan `progressUrl`. Hubungkan ke `/api/v1/jobs/<jobId>/progress` dan baca kolom yang sama dari hasil penyelesaian.

## Catatan {#notes}

- Format input yang diterima: `.pdf`.
- `warnings` mencantumkan hal-hal yang tidak dapat dilakukan penyimpanan secara tepat, seperti font fallback atau tanda tangan digital yang ada yang dibatalkan oleh edit. Masing-masing memiliki `code`, `objectId` yang bersangkutan, dan sebuah pesan.
- Batas (halaman, objek, ukuran dokumen edit, file tambahan, sesi terbuka) berasal dari variabel `PDF_EDITOR_*` di [Configuration](/id/guide/configuration#processing-limits).
