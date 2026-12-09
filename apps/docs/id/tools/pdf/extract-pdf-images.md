---
description: "Ekstrak gambar yang disematkan PDF pada resolusi aslinya."
i18n_source_hash: 693018f3567b
i18n_provenance: machine
i18n_output_hash: 4d96432d3d2a
i18n_hash_version: 2
---

# Ekstrak Gambar dari PDF {#extract-pdf-images}

Ambil objek gambar yang tersimpan di dalam PDF sebagai berkas gambar terpisah, pada resolusi tempat penerbit menyematkannya. Ini berbeda dari [PDF ke gambar](/id/tools/pdf/pdf-to-image): alat itu merasterkan seluruh halaman pada DPI yang Anda pilih, sedangkan alat ini mengembalikan gambar asli dan meninggalkan tata letak halaman.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/pdf/extract-pdf-images`

Menerima data formulir multipart dengan berkas PDF dan bidang JSON `settings` opsional.

## Parameter {#parameters}

| Parameter | Tipe | Wajib | Bawaan | Deskripsi |
|-----------|------|----------|---------|-------------|
| pages | string | Tidak | `"all"` | Halaman yang dibaca: `all` atau daftar seperti `1-3, 5, 8-10` |
| minSize | integer | Tidak | `0` | Lewati gambar yang lebih sempit atau lebih pendek dari jumlah piksel ini (0-16383). 0 mempertahankan semua ukuran |
| format | string | Tidak | `"original"` | `original` mempertahankan byte yang tersimpan di PDF. `png` atau `jpg` mengodekan ulang setiap gambar |

## Contoh permintaan {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/extract-pdf-images \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@report.pdf" \
  -F 'settings={"minSize": 64}'
```

## Contoh respons {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/report_images.zip",
  "originalSize": 2400000,
  "processedSize": 810000,
  "count": 3,
  "pages": 4,
  "format": "original",
  "images": [
    { "page": 1, "name": "page-1-img-1.jpg", "width": 1600, "height": 1200, "size": 420000, "ext": "jpg" }
  ],
  "skippedSmall": 2,
  "skippedLarge": 0,
  "duplicates": 1
}
```

## Catatan {#notes}

- Satu gambar di berkas sering berupa beberapa objek gambar, karena masker lembut (transparansi) adalah objek kedua. Masker digabungkan ke kanal alfa gambar, sehingga setiap gambar yang terlihat keluar satu kali.
- Gambar yang ditempatkan di lebih dari satu halaman diekstrak satu kali. `duplicates` menghitung pengulangan yang dilewati.
- `original` mempertahankan byte penerbit bila dapat dipakai sendiri. Aliran CMYK, warna terindeks, masker lembut, dan format aliran yang tidak dapat dibuka penampil didekodekan dan ditulis sebagai PNG.
- Keluarannya ZIP bila lebih dari satu gambar diekstrak. Satu gambar kembali sebagai berkas gambar itu.
- Setiap gambar dibatasi 100 megapiksel, dan satu eksekusi berhenti pada 1000 gambar atau 512 MB data gambar.
- Alat ini membutuhkan PyMuPDF di image server. Paket itu ada di image resmi, dan API menjawab `503 ENGINE_UNAVAILABLE` bila build khusus menghilangkannya.
