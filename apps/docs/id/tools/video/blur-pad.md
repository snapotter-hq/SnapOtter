---
description: "Isi bilah dengan salinan video yang diburamkan."
i18n_source_hash: e63392321f5e
i18n_provenance: machine
i18n_output_hash: 5ee9edf83541
i18n_hash_version: 2
---

# Padding Blur {#blur-pad}

Sesuaikan video ke rasio aspek target dengan mengisi area padding menggunakan salinan video yang diburamkan dan diskalakan alih-alih bilah berwarna solid.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/video/blur-pad`

Menerima data form multipart berisi file video dan sebuah field JSON `settings`.

## Parameter {#parameters}

| Parameter | Tipe | Wajib | Default | Deskripsi |
|-----------|------|----------|---------|-------------|
| target | string | Tidak | `"16:9"` | Rasio aspek target: `16:9`, `9:16`, `1:1`, `4:3`, `3:4` |
| blur | number | Tidak | `20` | Sigma blur Gaussian untuk latar belakang (2-50) |

## Contoh Permintaan {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/blur-pad \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"target": "16:9", "blur": 30}'
```

## Contoh Respons {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip.mp4",
  "originalSize": 12500000,
  "processedSize": 14100000
}
```

## Catatan {#notes}

- Nilai blur yang lebih tinggi menghasilkan latar belakang yang lebih lembut dan abstrak. Nilai yang lebih rendah mempertahankan lebih banyak detail yang terlihat.
- Jika sumber sudah cocok dengan rasio target, tidak ada bilah yang perlu diisi dan output mempertahankan dimensi sumber.
- Untuk padding berwarna solid, gunakan alat Aspect Pad.
