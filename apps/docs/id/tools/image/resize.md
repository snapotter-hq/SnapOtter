---
description: "Ubah ukuran gambar berdasarkan piksel, persentase, atau dengan mode fit."
i18n_source_hash: 156bd44896ea
i18n_provenance: human
i18n_output_hash: 1239aea9fc48
i18n_hash_version: 2
---

# Ubah Ukuran Gambar {#resize}

Ubah ukuran gambar dengan menentukan dimensi piksel persis, faktor skala persentase, atau mode fit yang mengontrol bagaimana gambar menyesuaikan dengan dimensi target.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/image/resize`

Menerima multipart form data dengan berkas gambar dan field JSON `settings`.

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| width | integer | No | - | Lebar target dalam piksel (maks 16383) |
| height | integer | No | - | Tinggi target dalam piksel (maks 16383) |
| fit | string | No | `"contain"` | Bagaimana gambar disesuaikan dengan dimensi: `contain`, `cover`, `fill`, `inside`, `outside` |
| withoutEnlargement | boolean | No | `false` | Cegah pembesaran jika gambar lebih kecil dari target |
| percentage | number | No | - | Skalakan berdasarkan persentase (mis. 50 untuk setengah ukuran) |
| preset | string | No | - | ID kanvas media sosial dari daftar di bawah. Menetapkan lebar dan tinggi, dan membuat `fit` default ke `cover`. |
| background | string | No | - | Warna padding hex enam digit untuk `fit: "contain"` (mis. `"#ffffff"`). Tanpa ini, format beralfa tetap transparan dan JPEG diberi padding hitam. |

Setidaknya salah satu dari `width`, `height`, `percentage`, atau `preset` harus disediakan. Preset menetapkan ukuran, jadi tidak dapat dikirim bersama `width`, `height`, atau `percentage`.

### Fit Modes {#fit-modes}

- **contain** - Ubah ukuran agar pas di dalam dimensi, mempertahankan rasio aspek (mungkin menyisakan ruang kosong)
- **cover** - Ubah ukuran agar menutupi dimensi, mempertahankan rasio aspek (mungkin memotong)
- **fill** - Regangkan agar persis sesuai dimensi (mengabaikan rasio aspek)
- **inside** - Seperti `contain`, tetapi hanya memperkecil, tidak pernah memperbesar
- **outside** - Seperti `cover`, tetapi hanya memperkecil, tidak pernah memperbesar

### Social Media Presets {#social-media-presets}

`preset` menamai kanvas sebuah platform dan menyediakan lebar serta tingginya yang persis, jadi Anda tidak perlu menghitung pikselnya sendiri. Preset saja mengisi kanvas dengan memotong (`fit: "cover"`). Atur `fit: "contain"` untuk letterbox, dan atur `background` untuk memilih warna padding. API menolak ID preset yang tidak dikenal.

- Instagram: `instagram-post-square`, `instagram-story`, `instagram-profile`, `instagram-landscape-post`, `instagram-portrait-post`
- Twitter/X: `x-post-image`, `x-header`, `x-profile`
- Facebook: `facebook-post-image`, `facebook-cover`, `facebook-profile`, `facebook-event-cover`
- YouTube: `youtube-thumbnail`, `youtube-channel-banner`, `youtube-profile`
- LinkedIn: `linkedin-post-image`, `linkedin-banner`, `linkedin-profile`
- TikTok: `tiktok-video-cover`, `tiktok-profile`
- WhatsApp: `whatsapp-profile`
- Pinterest: `pinterest-pin`
- Threads: `threads-post-image`

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"width": 800, "height": 600, "fit": "contain"}'
```

Ubah ukuran berdasarkan persentase:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"percentage": 50}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 980000
}
```

## Notes {#notes}

- Dimensi maksimum adalah 16383 piksel pada salah satu sumbu (batas Sharp/libvips).
- Format output mengikuti format input. Input HEIC, RAW, PSD, dan SVG didekode secara otomatis sebelum diproses.
- Orientasi EXIF diterapkan otomatis sebelum pengubahan ukuran.
- Flag `withoutEnlargement` berguna untuk pemrosesan batch di mana beberapa gambar mungkin sudah lebih kecil dari target.
