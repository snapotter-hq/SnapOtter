---
description: "Mengonversi gambar raster ke SVG dengan vektorisasi hitam-putih (potrace) dan multi-layer penuh warna."
i18n_source_hash: 223bec15e889
i18n_provenance: machine
i18n_output_hash: 99f62ec96ba2
i18n_hash_version: 2
---

# Gambar ke SVG {#image-to-svg}

Memvektorisasi gambar raster menjadi SVG menggunakan algoritma penelusuran. Mendukung penelusuran hitam-putih (potrace) dan vektorisasi multi-layer penuh warna.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/image/vectorize`

## Parameter {#parameters}

| Parameter | Tipe | Wajib | Default | Deskripsi |
|-----------|------|----------|---------|-------------|
| colorMode | string | Tidak | `"bw"` | Mode penelusuran: `bw` (hitam dan putih) atau `color` (layer multi-warna) |
| threshold | number | Tidak | 128 | Ambang kecerahan untuk mode B&W (0 hingga 255). Piksel di bawahnya menjadi hitam. |
| colorPrecision | number | Tidak | 6 | Presisi kuantisasi warna untuk mode warna (1 hingga 16). Nilai lebih tinggi menghasilkan lebih banyak layer warna yang berbeda. |
| layerDifference | number | Tidak | 6 | Perbedaan warna minimum antar layer dalam mode warna (1 hingga 128) |
| filterSpeckle | number | Tidak | 4 | Area minimum untuk bentuk yang ditelusuri dalam piksel (1 hingga 256). Menghapus noise/bintik. |
| pathMode | string | Tidak | `"spline"` | Penghalusan jalur: `none` (bergerigi), `polygon` (segmen lurus), `spline` (kurva halus) |
| cornerThreshold | number | Tidak | 60 | Ambang sudut untuk deteksi sudut dalam mode warna (0 hingga 180 derajat) |
| invert | boolean | Tidak | `false` | Membalik gambar sebelum penelusuran (menukar hitam/putih) |

## Contoh Permintaan {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/vectorize \
  -F "file=@logo.png" \
  -F 'settings={"colorMode":"bw","threshold":128,"filterSpeckle":4,"pathMode":"spline"}'
```

### Vektorisasi Warna {#color-vectorization}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/vectorize \
  -F "file=@illustration.png" \
  -F 'settings={"colorMode":"color","colorPrecision":8,"layerDifference":6,"filterSpeckle":4}'
```

## Contoh Respons {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/logo.svg",
  "originalSize": 45678,
  "processedSize": 12345
}
```

Hasil penelusuran warna yang besar atau detail bisa melewati jendela tunggu sinkron. Route kemudian menjawab `202` dengan `{"jobId":"...","async":true,"statusUrl":"...","progressUrl":"..."}`. Ikuti `progressUrl` lewat SSE (atau poll `statusUrl`) dan unduh SVG saat job selesai. Lihat [Progress Tracking](/id/api/rest#progress-tracking).

## Catatan {#notes}

- Keluaran selalu berupa file SVG terlepas dari format masukan.
- Mendukung format masukan HEIC, RAW, PSD, dan SVG (otomatis didekode ke raster sebelum penelusuran).
- Mode B&W menggunakan algoritma potrace. Gambar dikonversi ke grayscale terlebih dahulu, lalu diberi ambang menjadi hitam/putih murni sebelum penelusuran.
- Mode warna menggunakan pendekatan multi-layer: gambar dikuantisasi menjadi layer warna, masing-masing ditelusuri secara terpisah dan ditumpuk dalam keluaran SVG.
- Nilai `filterSpeckle` yang lebih rendah mempertahankan lebih banyak detail tetapi menghasilkan file SVG yang lebih besar dengan lebih banyak jalur.
- Pengaturan `pathMode` secara signifikan memengaruhi ukuran file: `none` menghasilkan jalur terbanyak, `spline` menghasilkan keluaran paling halus (dan biasanya paling kecil).
- Untuk hasil terbaik dengan logo dan ikon, gunakan mode B&W dengan masukan kontras-tinggi yang bersih. Untuk foto atau ilustrasi, gunakan mode warna dengan `colorPrecision` yang lebih tinggi.
