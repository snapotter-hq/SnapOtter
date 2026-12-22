---
description: "Ubah dokumen Word menjadi Markdown, dengan gambar disimpan di folder media."
i18n_source_hash: 5914acfdd8cd
i18n_provenance: human
i18n_output_hash: 9ecfcade7025
i18n_hash_version: 2
---

# Word ke Markdown {#word-to-markdown}

Ubah dokumen Word (DOCX) menjadi Markdown yang bisa Anda simpan di wiki, situs dokumentasi, atau repositori Git.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/files/docx-to-markdown`

Menerima data formulir multipart dengan file `.docx`.

## Parameter {#parameters}

Alat ini tidak punya parameter yang bisa diatur. Unggah dokumen Word dan dapatkan Markdown.

## Contoh Permintaan {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/docx-to-markdown \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@report.docx"
```

## Contoh Respons {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/report.zip",
  "originalSize": 240000,
  "processedSize": 118000
}
```

## Yang Anda terima {#what-you-get-back}

Dokumen tanpa gambar kembali sebagai satu file `.md`. Dokumen dengan gambar kembali sebagai `.zip` berisi `<name>.md` dan folder `media/`. Tautan gambar di Markdown bersifat relatif, jadi simpan folder itu di samping filenya.

Judul, daftar, tebal, miring, tautan, blok kode, dan tabel ikut menjadi Markdown. Konversi berjalan di server dengan Pandoc.

## Catatan {#notes}

- Format masukan yang diterima: `.docx`.
- DOCX yang rusak atau tidak terbaca ditolak dengan `400` dan kode `DOCUMENT_UNREADABLE`, bukan mengembalikan file kosong.
- Untuk arah sebaliknya, [Markdown ke Word](./markdown-to-docx) membaca file `.md`.
- [PDF ke Markdown](../pdf/pdf-to-markdown) melakukan hal yang sama untuk PDF.
