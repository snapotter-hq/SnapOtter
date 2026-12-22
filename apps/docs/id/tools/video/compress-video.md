---
description: "Perkecil ukuran file video dengan kontrol kualitas atau ke ukuran file target."
i18n_source_hash: 6716a522c29c
i18n_provenance: human
i18n_output_hash: 997c97db3221
i18n_hash_version: 2
---

# Kompres Video {#compress-video}

Perkecil ukuran file video menggunakan kekuatan kompresi yang dapat diatur dan penurunan resolusi opsional, atau kompres ke ukuran file target agar hasilnya muat dalam batas unggahan.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/video/compress-video`

Menerima multipart form data dengan file video dan field JSON `settings`. Ini adalah endpoint asinkron - ia langsung mengembalikan `202 Accepted` dan progres dialirkan melalui SSE di `GET /api/v1/jobs/{jobId}/progress`.

## Parameter {#parameters}

| Parameter | Tipe | Wajib | Default | Deskripsi |
|-----------|------|----------|---------|-------------|
| mode | string | Tidak | `"quality"` | Mode kompresi: `quality` atau `targetSize` |
| quality | string | Tidak | `"balanced"` | Kekuatan kompresi: `light`, `balanced`, `strong`. Dipakai saat mode `quality` |
| resolution | string | Tidak | `"original"` | Resolusi keluaran: `original`, `1080p`, `720p`, `480p` |
| targetSizeKb | number | Tidak | - | Ukuran file target dalam KB (1 KB = 1000 byte). Wajib saat mode `targetSize` |

## Contoh Permintaan {#example-request}

Kompres dengan level kualitas dan resolusi:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/compress-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"quality": "strong", "resolution": "720p"}'
```

Kompres ke target 10 MB:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/compress-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"mode": "targetSize", "targetSizeKb": 10000}'
```

## Contoh Respons {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

## Catatan {#notes}

- Preset `light` mempertahankan kualitas mendekati aslinya. Preset `strong` mengurangi ukuran file secara agresif dengan mengorbankan ketepatan visual.
- Menurunkan resolusi (mis. dari 4K ke 720p) berkombinasi dengan kompresi untuk pengurangan ukuran yang signifikan.
- Pembaruan progres tersedia melalui SSE di `GET /api/v1/jobs/{jobId}/progress` hingga job selesai.
- Dalam mode `targetSize`, alat menurunkan bitrate video dari target dan durasi video yang dipindai, mengurangi porsi trek audio, lalu mengenkode MP4 H.264. Alat mengukur hasilnya dan mencoba sekali lagi dengan bitrate lebih rendah jika file masih melebihi target; hasil job lalu menambahkan `targetKb` dan `targetMet: true`.
- Mode target selalu menulis MP4 H.264. `quality` diabaikan dan `resolution` tetap berlaku.
- Antarmuka web menawarkan preset Discord (10 MB), WhatsApp (16 MB), dan Email (25 MB), yang mengirim `targetSizeKb` sebesar 10000, 16000, dan 25000.
- Target yang terlalu kecil untuk gambar yang layak ditonton ditolak dengan `TARGET_SIZE_EXCEEDED` alih-alih mengembalikan tayangan slide. Video yang durasinya tidak dapat dipindai gagal dengan `MEDIA_UNDECODABLE`.
