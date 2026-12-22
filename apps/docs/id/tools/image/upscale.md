---
description: "Memperbesar gambar 2x hingga 4x dengan super-resolusi AI Real-ESRGAN sambil mempertahankan detail halus."
i18n_source_hash: 71606aceeb50
i18n_provenance: human
i18n_output_hash: fb1693c841e8
i18n_hash_version: 2
---

# Perbesar Gambar {#image-upscaling}

Peningkatan super-resolusi AI menggunakan Real-ESRGAN. Memperbesar gambar 2x-4x sambil mempertahankan detail.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/image/upscale`

**Processing:** Asinkron (mengembalikan 202, poll `/api/v1/jobs/{jobId}/progress` untuk status melalui SSE)

**Model bundle:** `upscale-enhance` (5-6 GB)

## Parameter {#parameters}

| Parameter | Tipe | Wajib | Default | Deskripsi |
|-----------|------|----------|---------|-------------|
| file | file | Ya | - | File gambar (multipart) |
| scale | number | Tidak | `2` | Faktor pembesaran (mis., 2, 3, 4) |
| model | string | Tidak | `"auto"` | Model yang digunakan (mis., `auto`, nama model tertentu) |
| faceEnhance | boolean | Tidak | `false` | Menerapkan peningkatan wajah selama pembesaran |
| denoise | number | Tidak | `0` | Kekuatan denoising (0 = nonaktif) |
| format | string | Tidak | `"auto"` | Format keluaran: `auto`, `png`, `jpg`, `webp`, `tiff`, `gif`, `avif`, `heic`, `heif`, `jxl` |
| quality | number | Tidak | `95` | Kualitas keluaran (1-100) |

## Contoh Permintaan {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/upscale \
  -F "file=@photo.jpg" \
  -F 'settings={"scale":4,"model":"auto","faceEnhance":true,"format":"png"}'
```

## Respons {#response}

### Respons Awal (202 Accepted) {#initial-response-202-accepted}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

### Progres (SSE di `/api/v1/jobs/{jobId}/progress`) {#progress-sse-at-api-v1-jobs-jobid-progress}

```
event: progress
data: {"phase":"processing","stage":"Upscaling...","percent":60}
```

### Hasil Akhir (via SSE) {#final-result-via-sse}

```json
{
  "phase": "complete",
  "percent": 100,
  "result": {
    "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "downloadUrl": "/api/v1/download/{jobId}/photo_4x.png",
    "previewUrl": "/api/v1/download/{jobId}/preview.webp",
    "originalSize": 120000,
    "processedSize": 2400000,
    "width": 4096,
    "height": 4096,
    "method": "realesrgan-x4plus"
  }
}
```

## Catatan {#notes}

- Memerlukan model bundle `upscale-enhance` untuk diinstal (5-6 GB).
- Menggunakan Real-ESRGAN jika tersedia; kembali ke interpolasi Lanczos jika model AI tidak tersedia.
- Pada host tanpa GPU, masukan yang lebih besar dari [`MAX_CPU_UPSCALE_MP`](/id/guide/configuration#env-max-cpu-upscale-mp) (4 MP secara bawaan) terlebih dahulu diperkecil dengan Lanczos ke ukuran terbesar yang diizinkan batas CPU, lalu di-upscale. Hasilnya kemudian menyertakan `inputResizedTo` (`{"width":...,"height":...}`). Jika hasil yang diperkecil tidak akan lebih besar dari aslinya, permintaan ditolak.
- Opsi `faceEnhance` menerapkan pemulihan wajah GFPGAN selama pembesaran untuk kualitas wajah yang lebih baik.
- Untuk format keluaran yang tidak dapat dipratinjau di browser (HEIC, JXL, TIFF), pratinjau WebP dihasilkan bersama keluaran utama.
- Mendukung format masukan HEIC/HEIF, RAW, TGA, PSD, EXR, dan HDR melalui pendekodean otomatis.
