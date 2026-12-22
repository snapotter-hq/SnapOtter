---
description: "Susun beberapa halaman PDF per lembar (2-up, 4-up, dll.)."
i18n_source_hash: 1035309b73d7
i18n_provenance: human
i18n_output_hash: 66eb0fee7582
i18n_hash_version: 2
---

# Halaman Per Lembar (N-up) {#n-up-pdf}

Susun beberapa halaman per lembar untuk menghemat kertas saat mencetak, seperti tata letak 2-up atau 4-up.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/pdf/nup-pdf`

Menerima data form multipart berisi file PDF dan sebuah field JSON `settings`.

## Parameter {#parameters}

| Parameter | Tipe | Wajib | Default | Deskripsi |
|-----------|------|----------|---------|-------------|
| perSheet | integer | Tidak | `2` | Halaman per lembar: `2`, `3`, `4`, `8`, `9`, `12`, atau `16` |
| border | boolean | Tidak | `true` | Menggambar batas di sekeliling setiap halaman. Atur ke `false` untuk mencetak tanpa garis di antara halaman |
| margin | number | Tidak | `0` | Jarak di sekeliling setiap halaman yang disusun, dalam poin (0-72). `0` mempertahankan tata letak default |

## Contoh Permintaan {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/nup-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@document.pdf" \
  -F 'settings={"perSheet": 4}'
```

## Contoh Respons {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/document.pdf",
  "originalSize": 2450000,
  "processedSize": 2300000
}
```

## Catatan {#notes}

- Halaman disusun dalam urutan baca (kiri ke kanan, atas ke bawah).
- Ukuran halaman output sama dengan aslinya; masing-masing halaman diperkecil agar pas dengan grid.
- Dokumen 20 halaman dengan `perSheet: 4` menghasilkan output 5 halaman.
- Atur `"border": false` untuk menghilangkan bingkai di sekitar setiap halaman yang disusun.
- `margin` menambahkan jarak di sekeliling setiap halaman pada lembar, dalam poin. Satu poin adalah 1/72 inci, jadi `18` menyisakan celah seperempat inci. Nilainya dibatasi maksimal 72 poin.
