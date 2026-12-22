---
description: "Hapus halaman tertentu dari PDF."
i18n_source_hash: 003e460a047c
i18n_provenance: human
i18n_output_hash: 380fc45dd7ec
---

# Hapus Halaman {#remove-pages}

Hapus halaman tertentu dari PDF, menjaga semua halaman lainnya tetap utuh.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/pdf/remove-pages`

Menerima data form multipart berisi file PDF dan sebuah field JSON `settings`.

## Parameter {#parameters}

| Parameter | Tipe | Wajib | Default | Deskripsi |
|-----------|------|----------|---------|-------------|
| pages | string | Ya | - | Rentang halaman yang akan dihapus dalam sintaks qpdf, mis. `"3,5-7"` |

## Contoh Permintaan {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/remove-pages \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@document.pdf" \
  -F 'settings={"pages": "3,5-7"}'
```

## Contoh Respons {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/document.pdf",
  "originalSize": 2450000,
  "processedSize": 1800000
}
```

## Catatan {#notes}

- Anda tidak dapat menghapus setiap halaman dari dokumen; setidaknya satu halaman harus tersisa.
- Rentang halaman menggunakan sintaks qpdf: `3` untuk satu halaman, `5-7` untuk rentang, dan koma untuk menggabungkan (mis. `1,3,5-7`).
