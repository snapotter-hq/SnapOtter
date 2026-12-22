---
description: "Atur atau periksa resolusi cetak (DPI) sebuah gambar."
i18n_source_hash: 4c0dd13b499a
i18n_provenance: machine
i18n_output_hash: cb2fd427edb6
i18n_hash_version: 2
---

# Atur DPI Gambar {#image-dpi}

Atur resolusi cetak yang tersimpan di dalam gambar, atau resampel pikselnya agar ukuran fisiknya tetap sama pada resolusi baru. Respons juga melaporkan densitas yang dimiliki file sebelum perubahan.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/image/image-dpi`

Menerima multipart form data dengan file gambar dan field JSON `settings`.

## Parameter {#parameters}

| Parameter | Tipe | Wajib | Default | Deskripsi |
|-----------|------|----------|---------|-------------|
| dpi | integer | Tidak | `300` | Resolusi cetak dalam dot per inci (1-2400) |
| mode | string | Tidak | `"metadataOnly"` | `metadataOnly` hanya mengubah tag; `resample` menskalakan piksel agar ukuran cetak tetap sama |

### Mode {#modes}

- `metadataOnly` menulis tag densitas baru dan tidak menyentuh piksel apa pun. Ukuran cetak berubah, jumlah piksel tidak.
- `resample` menskalakan piksel untuk mempertahankan ukuran fisik pada resolusi baru. Jika input tidak memiliki densitas, tidak ada ukuran fisik untuk dipertahankan, sehingga alat ini menulis tag tanpa melakukan resampling.

JPEG 3000 x 2000 yang bertag 72 DPI tercetak dalam ukuran 41.7 x 27.8 inci. Meresampelnya ke 300 DPI membutuhkan 12,500 x 8,333 piksel, melebihi batas 67,108,864 piksel, jadi arah yang berguna adalah ke bawah. Meresampel file itu ke 36 DPI menghasilkan 1,500 x 1,000 piksel dan mempertahankan ukuran cetak yang sama.

PNG, JPEG, dan TIFF menyimpan densitas. WebP, GIF, AVIF, dan JXL membuang nilai ini tanpa pemberitahuan, jadi alat ini menolaknya dengan `DPI_UNSUPPORTED_FORMAT`.

TIFF multi-halaman mempertahankan setiap halaman dalam mode `metadataOnly`. `resample` ditolak untuk tumpukan halaman karena tag densitas bersifat global, dan permintaan gagal dengan `INVALID_SETTINGS`.

APNG beranimasi ditolak karena mengubah densitasnya akan meratakan animasi menjadi satu frame. Konversikan dulu ke PNG statis.

## Contoh Permintaan {#example-request}

Atur tag ke 300 DPI tanpa menyentuh piksel:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/image-dpi \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"dpi": 300, "mode": "metadataOnly"}'
```

## Contoh Respons {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 2460000,
  "inputDpi": 72,
  "dpi": 300,
  "resampled": false,
  "width": 3000,
  "height": 2000,
  "sourceWidth": 3000,
  "sourceHeight": 2000
}
```

- `inputDpi` bernilai `null` ketika input tidak membawa densitas.
- `resampled` bernilai `true` hanya ketika `mode` adalah `resample` dan piksel diskalakan.

## Catatan {#notes}

- `metadataOnly` adalah default yang aman: tidak pernah mengubah piksel dan tidak pernah mengompres ulang gambar.
- Resampling juga mematuhi batas 16,383 piksel per sisi dan batas piksel output, dan gagal dengan `RESULT_TOO_LARGE` ketika gambar hasil penskalaan akan melewati salah satunya.
- Densitas maksimum adalah 2400 DPI.
- Output mempertahankan format input.
