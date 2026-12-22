---
description: "Menskalakan video ke resolusi baru atau ukuran preset."
i18n_source_hash: bb1f67871fea
i18n_provenance: human
i18n_output_hash: a76e54e2071c
---

# Ubah Ukuran Video {#resize-video}

Menskalakan video ke resolusi baru menggunakan dimensi piksel kustom atau preset standar.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/video/resize-video`

Menerima multipart form data dengan file video dan field JSON `settings`.

## Parameter {#parameters}

| Parameter | Tipe | Wajib | Default | Deskripsi |
|-----------|------|----------|---------|-------------|
| width | integer | Tidak | - | Lebar target dalam piksel (16-7680) |
| height | integer | Tidak | - | Tinggi target dalam piksel (16-4320) |
| preset | string | Tidak | `"custom"` | Preset resolusi: `custom`, `2160p`, `1440p`, `1080p`, `720p`, `480p`, `360p` |

Ketika `preset` adalah `"custom"`, setidaknya salah satu dari `width` atau `height` harus disediakan. Dimensi lainnya diskalakan secara proporsional.

## Contoh Permintaan {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/resize-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"preset": "720p"}'
```

Ubah ukuran ke dimensi kustom:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/resize-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"width": 1280, "height": 720}'
```

## Contoh Respons {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip.mp4",
  "originalSize": 25000000,
  "processedSize": 8500000
}
```

## Catatan {#notes}

- Nilai preset memetakan ke tinggi standar (mis. `720p` = 1280x720, `1080p` = 1920x1080). Lebar diskalakan secara proporsional dari rasio aspek sumber.
- Dimensi dibulatkan ke angka genap sebagaimana disyaratkan oleh sebagian besar codec video.
- Resolusi maksimum yang didukung adalah 7680x4320 (8K UHD).
