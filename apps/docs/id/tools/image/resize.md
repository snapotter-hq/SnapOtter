---
description: "Ubah ukuran gambar berdasarkan piksel, persentase, ukuran fisik pada DPI pilihan, atau dengan mode fit."
i18n_source_hash: e46d9f139a0b
i18n_provenance: human
i18n_output_hash: 7bcb93dccb08
i18n_hash_version: 2
---

# Ubah Ukuran Gambar {#resize}

Ubah ukuran gambar dengan menentukan dimensi piksel persis, ukuran fisik dalam sentimeter, milimeter, atau inci pada DPI pilihan, faktor skala persentase, atau mode fit yang mengontrol bagaimana gambar menyesuaikan dengan dimensi target.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/image/resize`

Menerima multipart form data dengan berkas gambar dan field JSON `settings`.

## Parameter {#parameters}

| Parameter | Tipe | Wajib | Default | Deskripsi |
|-----------|------|----------|---------|-------------|
| width | number | Tidak | - | Lebar target dalam piksel saat `unit` adalah `px` (maks 16383), atau ukuran fisik dalam unit yang dipilih |
| height | number | Tidak | - | Tinggi target dalam piksel saat `unit` adalah `px` (maks 16383), atau ukuran fisik dalam unit yang dipilih |
| unit | string | Tidak | `"px"` | Unit untuk `width` dan `height`: `px`, `cm`, `mm`, atau `in`. Unit fisik dikonversi ke piksel pada `dpi` dan tidak dapat digabungkan dengan `percentage` atau `preset` |
| dpi | integer | Tidak | `300` | Resolusi cetak yang digunakan untuk mengonversi unit fisik dan ditulis ke output, dari 1 hingga 2400 |
| fit | string | Tidak | `"contain"` | Bagaimana gambar disesuaikan dengan dimensi: `contain`, `cover`, `fill`, `inside`, `outside` |
| withoutEnlargement | boolean | Tidak | `false` | Cegah pembesaran jika gambar lebih kecil dari target |
| percentage | number | Tidak | - | Skalakan berdasarkan persentase (mis. 50 untuk setengah ukuran) |
| preset | string | Tidak | - | ID kanvas media sosial dari daftar di bawah. Menetapkan lebar dan tinggi, dan membuat `fit` default ke `cover`. |
| background | string | Tidak | - | Warna padding hex enam digit untuk `fit: "contain"` (mis. `"#ffffff"`). Tanpa ini, format beralfa tetap transparan dan JPEG diberi padding hitam. |

Setidaknya salah satu dari `width`, `height`, `percentage`, atau `preset` harus disediakan. Preset menetapkan ukuran, jadi tidak dapat dikirim bersama `width`, `height`, atau `percentage`.

### Mode Penyesuaian {#fit-modes}

- **contain** - Ubah ukuran agar pas di dalam dimensi, mempertahankan rasio aspek (mungkin menyisakan ruang kosong)
- **cover** - Ubah ukuran agar menutupi dimensi, mempertahankan rasio aspek (mungkin memotong)
- **fill** - Regangkan agar persis sesuai dimensi (mengabaikan rasio aspek)
- **inside** - Seperti `contain`, tetapi hanya memperkecil, tidak pernah memperbesar
- **outside** - Seperti `cover`, tetapi hanya memperkecil, tidak pernah memperbesar

### Preset Media Sosial {#social-media-presets}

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

### Ukuran Fisik {#physical-sizes}

Atur `unit` ke `cm`, `mm`, atau `in` untuk memberikan `width` dan `height` sebagai ukuran cetak, bukan kisi piksel. Setiap sisi dikonversi ke piksel pada `dpi` dengan `Math.round`, jadi 3,5 cm pada 300 DPI menjadi 413 px. Berikan satu dimensi dan dimensi lainnya mengikuti rasio aspek sumber, persis seperti pada mode piksel.

Mode fisik menerapkan batas sisi 16383 piksel dan batas total piksel pada ukuran yang dikonversi, bukan pada angka yang Anda kirim. Mode ini menulis DPI ke tag kepadatan output, sehingga file tercetak pada ukuran yang diminta. `dpi` defaultnya 300 dan menerima bilangan bulat dari 1 hingga 2400.

Ukuran fisik tidak dapat digabungkan dengan `percentage` atau `preset`. Ukuran ini juga ditolak untuk APNG animasi, TIFF multi-halaman, dan format output yang tidak dapat menyimpan tag kepadatan (WebP, GIF, AVIF, JXL). Konversi file ke PNG, JPEG, atau TIFF terlebih dahulu, atau ubah ukuran berdasarkan piksel.

## Contoh Permintaan {#example-request}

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

Ubah ukuran ke ukuran cetak:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"width": 3.5, "unit": "cm", "dpi": 300}'
```

## Contoh Respons {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 980000
}
```

## Catatan {#notes}

- Dimensi maksimum adalah 16383 piksel pada salah satu sumbu (batas Sharp/libvips).
- Format output mengikuti format input. Input HEIC, RAW, PSD, dan SVG didekode secara otomatis sebelum diproses.
- Orientasi EXIF diterapkan otomatis sebelum pengubahan ukuran.
- Flag `withoutEnlargement` berguna untuk pemrosesan batch di mana beberapa gambar mungkin sudah lebih kecil dari target.
