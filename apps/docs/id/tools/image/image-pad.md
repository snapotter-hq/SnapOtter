---
description: "Tambahkan padding pada gambar ke rasio aspek target dengan latar belakang warna solid, transparan, atau buram."
i18n_source_hash: ccb29920462f
i18n_provenance: human
i18n_output_hash: 6a23fdf727aa
i18n_hash_version: 2
---

# Padding Gambar {#image-pad}

Tambahkan padding pada gambar ke rasio aspek target dengan menambahkan latar belakang warna solid, transparan, atau buram di sekitarnya. Berguna untuk menyesuaikan gambar ke rasio aspek tetap untuk media sosial atau cetak tanpa pemotongan.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/image/image-pad`

Menerima multipart form data dengan file gambar dan sebuah field JSON `settings`.

## Parameter {#parameters}

| Parameter | Tipe | Wajib | Default | Deskripsi |
|-----------|------|----------|---------|-------------|
| target | string | Tidak | `"1:1"` | Rasio aspek target: `16:9`, `9:16`, `1:1`, `4:3`, `3:4`, atau `custom` |
| ratioW | integer | Tidak | `1` | Lebar rasio kustom (1-100, digunakan saat target adalah `custom`) |
| ratioH | integer | Tidak | `1` | Tinggi rasio kustom (1-100, digunakan saat target adalah `custom`) |
| background | string | Tidak | `"color"` | Mode latar belakang: `color`, `transparent`, atau `blur` |
| color | string | Tidak | `"#ffffff"` | Warna hex latar belakang (saat background adalah `color`) |
| padding | integer | Tidak | `0` | Padding tambahan sebagai persentase kanvas (0-50) |

## Contoh Permintaan {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/image-pad \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"target": "16:9", "background": "blur", "padding": 5}'
```

## Contoh Respons {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 3100000
}
```

## Catatan {#notes}

- Mode latar belakang `blur` membuat salinan buram dari gambar asli sebagai pengisi padding, menghasilkan hasil yang kohesif secara visual.
- Saat menggunakan latar belakang `transparent`, gambar diam dikonversi ke PNG dan input animasi (seperti GIF atau WebP animasi) dikonversi ke WebP animasi agar alfa 8-bit maupun frame animasi tetap terjaga (APNG dan TIFF multi-halaman mempertahankan format aslinya).
- Format output mengikuti format input kecuali bila transparansi terlibat. Input HEIC, RAW, PSD, dan SVG di-decode otomatis sebelum pemrosesan.
- Atur `target` ke `custom` dan sediakan `ratioW` serta `ratioH` untuk rasio aspek sembarang (mis., `ratioW: 3, ratioH: 2` untuk 3:2).
