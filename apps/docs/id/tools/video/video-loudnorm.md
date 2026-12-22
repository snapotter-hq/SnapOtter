---
description: "Menormalkan volume audio video ke target streaming -16 LUFS."
i18n_source_hash: 29e0d52b3f79
i18n_provenance: human
i18n_output_hash: 625de0e7a968
---

# Normalisasi Audio Video {#normalize-audio}

Menormalkan volume audio video ke -16 LUFS, target untuk streaming dan podcast, dengan pengukuran loudness EBU R128.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/video/video-loudnorm`

Menerima multipart form data dengan file video. Alat ini tidak memiliki pengaturan yang dapat dikonfigurasi.

## Parameter {#parameters}

Alat ini tidak memiliki parameter. Ia menerapkan normalisasi loudness EBU R128 pada -16 LUFS ke trek audio.

## Contoh Permintaan {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/video-loudnorm \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4"
```

## Contoh Respons {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip.mp4",
  "originalSize": 12500000,
  "processedSize": 12500000
}
```

## Catatan {#notes}

- Menggunakan filter `loudnorm` FFmpeg yang menargetkan loudness terintegrasi -16 LUFS dengan true peak -1.5 dBTP dan rentang loudness 11 LU. EBU R128 adalah pengukuran loudness; -16 LUFS adalah target untuk streaming dan podcast.
- Sample rate audio sumber dipertahankan pada keluaran.
- Jika video tidak memiliki trek audio, permintaan akan mengembalikan galat 400.
