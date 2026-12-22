---
description: "Tambahkan nomor halaman ke setiap halaman PDF."
i18n_source_hash: 58342d6ac8d2
i18n_provenance: human
i18n_output_hash: 59a32f421f09
---

# Nomor Halaman PDF {#pdf-page-numbers}

Tambahkan nomor halaman "Page N of M" ke setiap halaman PDF.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/pdf/pdf-page-numbers`

Menerima data form multipart berisi file PDF dan sebuah field JSON `settings`.

## Parameter {#parameters}

| Parameter | Tipe | Wajib | Default | Deskripsi |
|-----------|------|----------|---------|-------------|
| position | string | Tidak | `"bc"` | Penempatan nomor halaman: `bl`, `bc`, `br`, `tl`, `tc`, `tr` |
| fontSize | integer | Tidak | `10` | Ukuran font dalam poin (6-24) |

### Nilai Posisi {#position-values}

- `tl` kiri-atas, `tc` tengah-atas, `tr` kanan-atas
- `bl` kiri-bawah, `bc` tengah-bawah, `br` kanan-bawah

## Contoh Permintaan {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/pdf-page-numbers \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@document.pdf" \
  -F 'settings={"position": "bc", "fontSize": 12}'
```

## Contoh Respons {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/document.pdf",
  "originalSize": 2450000,
  "processedSize": 2470000
}
```

## Catatan {#notes}

- Nomor halaman dirender dalam format "Page 1 of 10".
- Nomor ditambahkan ke setiap halaman, termasuk halaman judul atau sampul yang ada.
- Posisi default `"bc"` menempatkan nomor di tengah bawah setiap halaman.
