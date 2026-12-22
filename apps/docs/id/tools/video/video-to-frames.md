---
description: "Mengekstrak frame dari video sebagai ZIP berisi gambar."
i18n_source_hash: b06f038dafb3
i18n_provenance: human
i18n_output_hash: 9c215f505e55
---

# Video ke Frame {#video-to-frames}

Mengekstrak frame individual dari sebuah video dan mengunduhnya sebagai arsip ZIP berisi gambar PNG atau JPG.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/video/video-to-frames`

Menerima multipart form data dengan file video dan field JSON `settings`.

## Parameter {#parameters}

| Parameter | Tipe | Wajib | Default | Deskripsi |
|-----------|------|----------|---------|-------------|
| mode | string | Tidak | `"all"` | Mode ekstraksi: `all`, `nth`, `timestamps` |
| n | integer | Tidak | `10` | Ekstrak setiap frame ke-N (2-1000). Hanya digunakan ketika mode adalah `"nth"` |
| timestamps | string | Tidak | `""` | Stempel waktu dalam detik yang dipisahkan koma. Diperlukan ketika mode adalah `"timestamps"` |
| format | string | Tidak | `"png"` | Format gambar untuk frame yang diekstrak: `png`, `jpg` |

## Contoh Permintaan {#example-request}

Ekstrak setiap frame ke-30 sebagai JPG:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/video-to-frames \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"mode": "nth", "n": 30, "format": "jpg"}'
```

Ekstrak frame pada stempel waktu tertentu:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/video-to-frames \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"mode": "timestamps", "timestamps": "1.5,5,12.3"}'
```

## Contoh Respons {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip-frames.zip",
  "originalSize": 12500000,
  "processedSize": 45000000
}
```

## Catatan {#notes}

- Mode `all` mengekstrak setiap frame dan dapat menghasilkan file ZIP yang sangat besar untuk video panjang. Gunakan mode `nth` atau `timestamps` untuk ekstraksi selektif.
- PNG mempertahankan kualitas penuh tetapi menghasilkan file lebih besar. JPG lebih kecil tetapi lossy.
- Respons diunduh sebagai arsip ZIP yang berisi file gambar bernomor urut.
