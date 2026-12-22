---
description: "Pangkas tanda tangan sebatas tintanya, atur kotak piksel yang persis, dan jaga di bawah batas KB."
i18n_source_hash: 5fefbe282325
i18n_provenance: machine
i18n_output_hash: 32e47611af3f
i18n_hash_version: 2
---

# Tanda Tangan untuk Formulir {#signature-for-forms}

Ubah foto atau pindaian tanda tangan menjadi gambar yang bersih dan berukuran tepat untuk formulir online. Alat ini menerapkan ambang pada pindaian untuk memisahkan tinta dan kertas, memangkas margin kosong, menyesuaikan tinta ke dalam kotak yang Anda pilih, dan mengompres hasilnya di bawah batas ukuran.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/image/signature-for-forms`

Menerima multipart form data dengan file gambar dan field JSON `settings`.

## Parameter {#parameters}

| Parameter | Tipe | Wajib | Default | Deskripsi |
|-----------|------|----------|---------|-------------|
| width | integer | Tidak | `140` | Lebar kotak tanda tangan dalam piksel |
| height | integer | Tidak | `60` | Tinggi kotak tanda tangan dalam piksel |
| background | string | Tidak | `"white"` | `white` mempertahankan latar putih opak; `transparent` hanya mempertahankan tinta dan memaksa output PNG |
| format | string | Tidak | `"png"` | `png` atau `jpeg`. Latar transparan selalu menghasilkan PNG |
| maxSizeKb | number | Tidak | `10` | Ukuran file terbesar yang boleh dikembalikan alat ini, dalam KB (1 KB = 1000 byte), hingga 10240 |
| threshold | integer | Tidak | `180` | Titik potong dari 1 sampai 254. Piksel yang lebih gelap dari ini dianggap tinta |

### Apa yang Dilakukan Alat Ini {#what-the-tool-does}

- Meratakan transparansi ke putih, mengubah gambar menjadi skala abu-abu, dan menerapkan ambang pada `threshold`.
- Menemukan kotak tinta dan memangkas kertas di sekitarnya.
- Menyesuaikan tinta yang sudah dipangkas ke dalam kotak `width` x `height` tanpa meregangkannya, sehingga rasio aspek tetap terjaga. Sisa kotak tetap putih atau transparan.
- Mengompres hasil di bawah `maxSizeKb` tanpa memperkecil kotak.

## Contoh Permintaan {#example-request}

PNG transparan dalam kotak 140 x 60, di bawah 10 KB:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/signature-for-forms \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@signature-scan.jpg" \
  -F 'settings={"width": 140, "height": 60, "background": "transparent", "maxSizeKb": 10}'
```

## Contoh Respons {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/signature-scan_signature.png",
  "originalSize": 1840000,
  "processedSize": 6800,
  "width": 140,
  "height": 60,
  "background": "transparent",
  "format": "png",
  "formatChanged": false,
  "maxSizeKb": 10,
  "byteSize": 6800,
  "trimmedTo": { "width": 812, "height": 304 }
}
```

- `trimmedTo` melaporkan kotak tinta sebelum disesuaikan ke dalam output.
- `formatChanged` bernilai `true` ketika permintaan JPEG diubah menjadi PNG karena latar transparan.

## Catatan {#notes}

- Jika tidak ada piksel yang cukup gelap pada `threshold`, permintaan gagal dengan `NO_SIGNATURE_INK`. Naikkan ambang atau unggah pindaian yang lebih gelap.
- Jika kotak tidak bisa berada di bawah `maxSizeKb` tanpa diperkecil, permintaan gagal dengan `TARGET_SIZE_UNREACHABLE`. Naikkan `maxSizeKb` atau gunakan kotak yang lebih kecil.
- Permintaan `jpeg` dengan `background: "transparent"` mengembalikan PNG dan mengatur `formatChanged` menjadi `true`.
