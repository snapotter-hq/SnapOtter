---
description: "Kurangi ukuran file gambar berdasarkan level kualitas atau ke ukuran file target."
i18n_source_hash: 78419f49d52c
i18n_provenance: human
i18n_output_hash: e61fc70b1f2a
i18n_hash_version: 2
---

# Kompres Gambar {#compress}

Kurangi ukuran file gambar dengan menentukan level kualitas atau ukuran file target dalam kilobyte. Alat ini menggunakan pencarian biner iteratif untuk mencapai target ukuran secara akurat.

Ukuran target menghitung 1 KB sebagai 1000 byte, seperti yang dilakukan formulir unggah, sehingga target 20 KB tidak pernah mengembalikan lebih dari 20.000 byte. Untuk format yang memiliki pengaturan kualitas, alat ini menurunkan kualitas terlebih dahulu lalu memperkecil gambar secara bertahap, dengan melaporkan lebar dan tinggi akhir di `resizedTo`. PNG animasi (APNG) tidak memiliki pengaturan kualitas, sehingga mode ukuran target terlebih dahulu mempertahankan lebih sedikit frame (menggabungkan jeda frame yang dibuang ke frame yang dipertahankan agar durasi total tetap sama) dan baru setelah itu memperkecil frame; GIF juga tidak memiliki pengaturan kualitas dan langsung diperkecil. Jika langkah terkecil pun tidak dapat mencapai target, permintaan gagal dengan pesan yang menjelaskannya.

Mode ukuran minimum bekerja sebaliknya. Beberapa formulir unggah menolak file yang terlalu kecil. Atur `mode` ke `minSize` dan `minSizeKb` ke batas bawahnya: alat ini mempertahankan file yang sudah melewatinya, lalu menaikkan kualitas, kemudian memperbesar gambar dalam batas dimensi, dan terakhir menambahkan padding pada JPEG dengan segmen komentar. Respons melaporkan `minSizeAlreadyAbove` ketika input sudah cukup besar, `minSizeUpscaledTo` ketika gambar diperbesar, dan `minSizePadded` ketika diberi padding.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/image/compress`

Menerima data formulir multipart dengan file gambar dan field JSON `settings`.

## Parameter {#parameters}

| Parameter | Tipe | Wajib | Default | Deskripsi |
|-----------|------|----------|---------|-------------|
| mode | string | Tidak | `"quality"` | Mode kompresi: `quality`, `targetSize`, atau `minSize` |
| quality | number | Tidak | `80` | Level kualitas (1-100). Digunakan ketika mode adalah `quality`. |
| targetSizeKb | number | Tidak | - | Ukuran file target dalam kilobyte. Digunakan ketika mode adalah `targetSize`. |
| minSizeKb | number | Tidak | - | Ukuran file minimum dalam kilobyte (1 KB = 1000 byte). Wajib ketika mode adalah `minSize`. |

## Contoh Permintaan {#example-request}

Kompres ke kualitas 60:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/compress \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"mode": "quality", "quality": 60}'
```

Kompres ke ukuran target 200 KB:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/compress \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"mode": "targetSize", "targetSizeKb": 200}'
```

## Contoh Respons {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 204800
}
```

## Catatan {#notes}

- Dalam mode `quality`, nilai lebih rendah menghasilkan file lebih kecil dengan lebih banyak artefak kompresi. Nilai 80 adalah default yang baik untuk penggunaan web.
- Dalam mode `targetSize`, engine melakukan kompresi iteratif untuk mendekati target semaksimal mungkin tanpa melampauinya. Untuk PNG animasi (APNG) yang tidak memiliki pengaturan kualitas, engine terlebih dahulu mengurangi jumlah frame dengan durasi total tetap sama (menggabungkan jeda yang dibuang ke frame yang dipertahankan) dan baru setelah itu memperkecil frame; `resizedTo` hanya dilaporkan saat dimensi diperkecil.
- Dalam mode `minSize`, alat ini menaikkan file hingga setidaknya `minSizeKb`. File yang sudah mencapai atau melebihi batas bawah dikembalikan tanpa perubahan. Jika tidak ada pengaturan yang dapat mencapai batas bawah, permintaan gagal dengan `MIN_SIZE_UNREACHABLE`.
- Format output sesuai dengan format input. Kompresi diterapkan pada encoding native format tersebut (mis. kualitas JPEG untuk file JPEG, kualitas WebP untuk file WebP).
- Jika kualitas default (80) dapat diterima, Anda dapat menghilangkan parameter `quality` sepenuhnya.
