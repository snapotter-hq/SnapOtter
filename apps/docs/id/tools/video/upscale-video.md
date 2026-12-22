---
description: "Memperbesar video 2x atau 4x dengan Real-ESRGAN, bingkai demi bingkai, dengan audio asli tetap dipertahankan."
i18n_source_hash: 0ffb265e39f3
i18n_provenance: machine
i18n_output_hash: c9ab64ba6742
i18n_hash_version: 2
---

# Perbesar Video {#upscale-video}

Memperbesar video menjadi 2x atau 4x ukurannya. Setiap bingkai melewati model Real-ESRGAN yang sama dengan alat gambar [Perbesar](/id/tools/image/upscale), lalu video dibangun ulang pada laju bingkai aslinya dengan audio asli disalin. Alat ini membutuhkan GPU.

## Persyaratan {#requirements}

- Fitur AI Upscale & Enhance, dipasang dari Settings > AI Features.
- GPU NVIDIA yang tersedia untuk sidecar AI. Di server tanpa GPU, alat ini menolak berjalan (HTTP 400) daripada memulai job yang memakan waktu berjam-jam per klip. Halaman web menyampaikannya sebelum Anda mengunggah. Alat Perbesar untuk gambar tetap bisa berjalan di CPU.
- Pembesaran video selalu berjalan di sidecar milik server itu sendiri, tidak pernah di [worker AI jarak jauh](/id/guide/configuration).

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/video/upscale-video`

Menerima data multipart dengan berkas video dan kolom JSON `settings`.

## Parameter {#parameters}

| Parameter | Jenis | Wajib | Bawaan | Deskripsi |
|-----------|------|----------|---------|-------------|
| scale | number | Tidak | `2` | Faktor pembesaran, `2` atau `4` |

## Contoh Permintaan {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/upscale-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"scale": 2}'
```

## Contoh Respons {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip_upscaled.mp4",
  "originalSize": 12500000,
  "processedSize": 48200000
}
```

## Batasan {#limits}

Setiap batas adalah variabel lingkungan, dan `0` menonaktifkan batas tersebut.

| Variabel | Bawaan | Membatasi |
|----------|---------|--------|
| `VIDEO_UPSCALE_MAX_DURATION_S` | `30` | Panjang klip dalam detik |
| `VIDEO_UPSCALE_MAX_FRAMES` | `900` | Total bingkai setelah dekode |
| `VIDEO_UPSCALE_MAX_OUTPUT_PIXELS` | `8847360` | Lebar kali tinggi setiap bingkai keluaran (sekitar 4K) |

Klip yang melewati batas dijawab 400 sebelum job apa pun dimulai. Selama job berjalan, bingkai disimpan di disk sebagai berkas PNG, jadi saat menaikkan batas ini perhatikan ruang disk kosong pada direktori scratch. `MAX_VIDEO_DURATION_S` dan tenggat job tetap berlaku di atasnya.

## Catatan {#notes}

- Hasil mempertahankan kontainer dan laju bingkai sumber. Setiap aliran audio disalin tanpa enkode ulang, jadi sinkronisasi tidak bergeser. Aliran subtitle dan data tidak ikut dibawa.
- Hasil berupa H.264 8-bit (atau codec bawaan kontainer). Sumber HDR dan 10-bit keluar sebagai SDR 8-bit.
- Progres dilaporkan per bingkai. Model dimuat sekali per klip, dan sidecar yang sudah hangat menjaganya tetap termuat untuk klip berikutnya.
- Sumber tanpa laju bingkai yang terbaca dijawab 400.
